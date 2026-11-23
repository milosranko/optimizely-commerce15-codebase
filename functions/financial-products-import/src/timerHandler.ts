import type { InvocationContext, Timer } from "@azure/functions";
import { loadConfigJson } from "./config.js";
import { fetchFeed } from "./feed/feedClient.js";
import { createGraphClient } from "./graph/graphClient.js";
import type { GraphTypes } from "./graph/payloads.js";
import { runImport, type ImportDeps, type ImportResult, type ImportRules } from "./importService.js";
import { invocationLogger, type Logger } from "./logging.js";
import { createDocumentCheck, createMappingEngine } from "./mapping/mappingEngine.js";
import { readSettings, type Env, type ImportSettings } from "./settings.js";
import { createFeedValidator } from "./validation/validator.js";

export interface TimerHandlerDeps {
  readonly env: () => Env;
  readonly loadRules: () => ImportRules;
  readonly runImport: (settings: ImportSettings, deps: ImportDeps) => Promise<ImportResult>;
  readonly logger: (context: InvocationContext) => Logger;
}

/** Rule files compiled once per host; a broken file fails every invocation until it is fixed and redeployed. */
let cachedRules: ImportRules | undefined;
export function loadRulesOnce(): ImportRules {
  cachedRules ??= {
    validator: createFeedValidator(),
    engine: createMappingEngine(),
    checkDocument: createDocumentCheck(),
    types: loadConfigJson("graph-types.json") as GraphTypes,
  };
  return cachedRules;
}

const defaults: TimerHandlerDeps = {
  env: () => process.env,
  loadRules: loadRulesOnce,
  runImport,
  logger: (context) => invocationLogger(context),
};

/**
 * Timer entry point. Not configured → WARN and return (like the CMS job's "Skipped"), so a fresh Function App
 * does not alert. Invalid settings, broken rule files and failed imports throw, so the invocation shows as failed.
 */
export function createTimerHandler(overrides: Partial<TimerHandlerDeps> = {}) {
  const deps = { ...defaults, ...overrides };
  return async (timer: Timer, context: InvocationContext): Promise<void> => {
    const logger = deps.logger(context);
    if (timer.isPastDue) logger.warn("Financial products import timer is past due; running now");

    const settings = readSettings(deps.env());
    if (settings.kind === "notConfigured") {
      logger.warn("Financial products import skipped: not configured", { missing: settings.missing.join(", ") });
      return;
    }
    if (settings.kind === "invalid") {
      logger.error("Financial products import settings are invalid", { errors: settings.errors.join(" ") });
      throw new Error(`Invalid financial products import settings: ${settings.errors.join(" ")}`);
    }

    let rules: ImportRules;
    try {
      rules = deps.loadRules();
    } catch (error) {
      logger.error("Financial products import rule files could not be loaded", {}, error);
      throw error;
    }

    const { feed, graph } = settings.settings;
    const result = await deps.runImport(settings.settings, {
      logger,
      rules,
      graph: (runLogger) => createGraphClient(graph, { logger: runLogger }),
      fetchFeed: (runLogger, signal) => fetchFeed(feed, { logger: runLogger }, signal),
    });
    logger.info(result.summary);
  };
}
