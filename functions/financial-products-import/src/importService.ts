import { randomUUID } from "node:crypto";
import type { FeedResult } from "./feed/feedClient.js";
import type { GraphClient } from "./graph/graphClient.js";
import { buildNdjson, buildTypesBody, contentTypeName, type GraphTypes } from "./graph/payloads.js";
import { abortError } from "./http/retry.js";
import type { Logger, LogProps } from "./logging.js";
import { mapProducts, type MappedProduct, type MappingEngine } from "./mapping/mappingEngine.js";
import type { ImportSettings } from "./settings.js";
import { partitionItems, type FeedValidator, type SchemaCheck } from "./validation/validator.js";

/** Compiled rule files; built once per Functions host. */
export interface ImportRules {
  readonly validator: FeedValidator;
  readonly engine: MappingEngine;
  readonly checkDocument: SchemaCheck;
  readonly types: GraphTypes;
}

export interface ImportDeps {
  readonly logger: Logger;
  readonly rules: ImportRules;
  /** Client factories: they receive the run-scoped logger, so their log lines carry the run id too. */
  readonly graph: (logger: Logger) => GraphClient;
  readonly fetchFeed: (logger: Logger, signal?: AbortSignal) => Promise<FeedResult>;
  readonly newRunId?: () => string;
}

export interface ImportResult {
  readonly runId: string;
  readonly fetched: number;
  readonly invalid: number;
  readonly duplicates: number;
  readonly cleared: number;
  readonly indexed: number;
  readonly batches: number;
  readonly sourceCreated: boolean;
  readonly elapsedMs: number;
  readonly summary: string;
}

/** Ends a run with a message that is safe to show in run history. */
export class ImportError extends Error {
  override readonly name = "ImportError";
}

/**
 * One full refresh of the Graph source (SPEC §14). Order matters: everything that can reject the data
 * (feed, schema, mapping rules, document schema, 0 valid, payload building) runs before Graph is touched.
 */
export async function runImport(settings: ImportSettings, deps: ImportDeps, signal?: AbortSignal): Promise<ImportResult> {
  const runId = (deps.newRunId ?? defaultRunId)();
  const logger = scoped(deps.logger, { runId });
  const { rules } = deps;
  const graph = deps.graph(logger);
  const { sourceId, language } = settings.graph;
  const started = performance.now();
  let graphModified = false;
  let stage = "fetch feed";

  logger.info("Financial products import started", { sourceId, language, batchSize: settings.batchSize, maxProducts: settings.maxProducts });
  try {
    const feed = await deps.fetchFeed(logger, signal);

    stage = "validate feed";
    const { valid, invalid } = partitionItems(feed.items, rules.validator, logger);

    stage = "map products";
    const mapped = await mapProducts(valid, rules.engine, rules.checkDocument, logger);
    const { products, duplicates } = dedupe(mapped.products, logger);
    logger.info("Financial products mapped", { fetched: feed.items.length, invalid, duplicates, cleared: mapped.cleared, valid: products.length });

    if (products.length === 0) {
      logger.warn("Financial products import aborted: no valid products, Graph left unchanged");
      throw new ImportError("The products feed returned no valid products. Graph was left unchanged; check the feed and the log.");
    }

    let toIndex = products;
    if (settings.maxProducts !== undefined && products.length > settings.maxProducts) {
      logger.warn("Financial products import limited by MAX_PRODUCTS", { maxProducts: settings.maxProducts, valid: products.length });
      toIndex = products.slice(0, settings.maxProducts);
    }

    stage = "build payloads";
    const typeName = contentTypeName(rules.types);
    const typesBody = buildTypesBody(rules.types, language);
    const batches = chunk(toIndex, settings.batchSize).map((batch) => ({ count: batch.length, ndjson: buildNdjson(batch, typeName, language) }));

    stage = "purge";
    throwIfAborted(signal);
    const exists = await graph.sourceExists(signal);
    if (exists) {
      graphModified = true;
      await graph.deleteData(signal);
    } else {
      logger.info("Graph source does not exist yet; nothing to purge (the types PUT creates it)", { sourceId });
    }

    stage = "save types";
    graphModified = true;
    await graph.putTypes(typesBody, signal);

    stage = "index";
    let indexed = 0;
    for (const [i, batch] of batches.entries()) {
      // Stop between batches; a stopped run leaves a partially filled source until the next run.
      throwIfAborted(signal);
      const journalId = await graph.postData(batch.ndjson, runId, signal);
      indexed += batch.count;
      logger.info("Financial products batch indexed", { batch: i + 1, batches: batches.length, indexed, total: toIndex.length, journalId });
    }

    const elapsedMs = Math.round(performance.now() - started);
    const summary = `Imported ${String(indexed)} financial products to Graph source '${sourceId}' in ${(elapsedMs / 1000).toFixed(1)} s `
      + `(feed: ${String(feed.items.length)}, invalid: ${String(invalid)}, duplicates: ${String(duplicates)}, `
      + `invalid fields cleared: ${String(mapped.cleared)}). Run ${runId}.`;
    logger.info("Financial products import completed", { indexed, batches: batches.length, sourceCreated: !exists, elapsedMs });
    return { runId, fetched: feed.items.length, invalid, duplicates, cleared: mapped.cleared, indexed, batches: batches.length, sourceCreated: !exists, elapsedMs, summary };
  } catch (error) {
    const elapsedMs = Math.round(performance.now() - started);
    const cancelled = signal?.aborted === true;
    logger.error("Financial products import failed", { stage, graphModified, cancelled, elapsedMs }, error);
    if (graphModified) {
      logger.warn("Graph source may be empty or partially filled until the next successful run", { sourceId });
    }
    if (cancelled || (error instanceof Error && error.message !== "" && isSafeError(error))) throw error;
    throw new ImportError(`The import failed unexpectedly (${stage}). See the log for run ${runId}.`, { cause: error });
  }
}

/** First occurrence of an id wins, as in the C# mapper; later ones are counted and logged. */
function dedupe(products: readonly MappedProduct[], logger: Logger): { products: MappedProduct[]; duplicates: number } {
  const seen = new Set<string>();
  const unique: MappedProduct[] = [];
  for (const product of products) {
    if (seen.has(product.id)) {
      logger.warn("Skipping duplicate financial product", { productId: product.id });
      continue;
    }
    seen.add(product.id);
    unique.push(product);
  }
  return { products: unique, duplicates: products.length - unique.length };
}

/** Errors whose messages were written for run history (no feed values, no secrets). */
function isSafeError(error: Error): boolean {
  return ["FeedError", "GraphError", "MappingRuleError", "ImportError"].includes(error.name);
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError(signal);
}

function scoped(logger: Logger, scope: LogProps): Logger {
  return {
    info: (message, props) => { logger.info(message, { ...scope, ...props }); },
    warn: (message, props) => { logger.warn(message, { ...scope, ...props }); },
    error: (message, props, error) => { logger.error(message, { ...scope, ...props }, error); },
  };
}

function defaultRunId(): string {
  return randomUUID().replaceAll("-", "").slice(0, 12);
}
