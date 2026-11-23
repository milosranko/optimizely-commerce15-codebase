import {
  MAX_ATTEMPTS, RETRYABLE_STATUS, RetryableError, USER_AGENT, abortError, attemptSignal, parseRetryAfter, withRetries, type Delay,
} from "../http/retry.js";
import type { Logger } from "../logging.js";
import type { FeedSettings } from "../settings.js";

/** A feed failure with a message that is safe to show in run history (no URLs with keys, no bodies). */
export class FeedError extends Error {
  override readonly name = "FeedError";
  constructor(message: string, readonly status?: number, options?: ErrorOptions) {
    super(message, options);
  }
}

export interface FeedResult {
  /** Raw items; each one is validated against the feed schema later. */
  readonly items: readonly unknown[];
  readonly totalSize: number | undefined;
  readonly bytes: number;
}

export interface FeedClientDeps {
  readonly logger: Logger;
  readonly fetch?: typeof fetch;
  readonly delay?: Delay;
}

export { MAX_ATTEMPTS, parseRetryAfter } from "../http/retry.js";

// "content" + "totalSize" is the live feed's envelope; the others cover common list envelopes (same as the C# client).
const WRAPPER_PROPERTIES = new Set(["content", "items", "products", "data"]);

export async function fetchFeed(settings: FeedSettings, deps: FeedClientDeps, signal?: AbortSignal): Promise<FeedResult> {
  const doFetch = deps.fetch ?? fetch;
  const { logger } = deps;
  const started = performance.now();
  const elapsed = (): number => Math.round(performance.now() - started);

  logger.info("Fetching financial products feed", { feedHost: settings.url.host });

  try {
    const { value: result, attempts } = await withRetries(async () => {
      const body = await attemptFetch(settings, doFetch, signal);
      return parse(body.text, body.bytes, logger);
    }, { logger, label: "Financial products feed", delay: deps.delay, signal });
    logger.info("Fetched financial products feed", {
      items: result.items.length, totalSize: result.totalSize, bytes: result.bytes, attempts, elapsedMs: elapsed(),
    });
    return result;
  } catch (error) {
    if (signal?.aborted) throw abortError(signal);
    if (error instanceof FeedError) throw error;
    if (error instanceof RetryableError) {
      logger.error("Financial products feed failed after retries", { attempts: MAX_ATTEMPTS, reason: error.reason, status: error.status, elapsedMs: elapsed() });
      throw new FeedError(
        error.status === undefined
          ? "The products feed could not be reached or timed out. Try again later."
          : `The products feed returned HTTP ${String(error.status)}. Check the feed URL and API key, or try again later.`,
        error.status,
        { cause: error },
      );
    }
    logger.error("Financial products feed request failed", { elapsedMs: elapsed() }, error);
    throw new FeedError("The products feed could not be read. Try again later.", undefined, { cause: error });
  }
}

async function attemptFetch(settings: FeedSettings, doFetch: typeof fetch, signal?: AbortSignal): Promise<{ text: string; bytes: number }> {
  const attempt = attemptSignal(settings.timeoutMs, signal);
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": USER_AGENT };
  if (settings.apiKey !== undefined) headers[settings.apiKeyHeader] = settings.apiKey;

  let response: Response;
  try {
    response = await doFetch(settings.url, { headers, signal: attempt.signal, redirect: "follow" });
  } catch {
    if (signal?.aborted) throw abortError(signal);
    throw new RetryableError(attempt.timedOut() ? "timeout" : "network error");
  }

  if (!settings.allowHttp && response.url !== "" && new URL(response.url).protocol !== "https:") {
    await response.body?.cancel();
    throw new FeedError("The products feed redirected to a non-https URL. The import was not run.");
  }

  if (!response.ok) {
    await response.body?.cancel();
    if (RETRYABLE_STATUS.has(response.status)) {
      throw new RetryableError(`HTTP ${String(response.status)}`, parseRetryAfter(response.headers.get("retry-after")), response.status);
    }
    throw new FeedError(`The products feed returned HTTP ${String(response.status)}. Check the feed URL and API key.`, response.status);
  }

  try {
    return await readCapped(response, settings.maxBytes);
  } catch (error) {
    if (error instanceof FeedError) throw error;
    if (signal?.aborted) throw abortError(signal);
    throw new RetryableError(attempt.timedOut() ? "timeout while reading" : "connection lost while reading");
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<{ text: string; bytes: number }> {
  const tooLarge = (): FeedError =>
    new FeedError(`The products feed response is larger than FEED_MAX_BYTES (${String(maxBytes)} bytes). The import was not run.`);

  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return { text: "", bytes: 0 };

  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  return { text: new TextDecoder("utf-8").decode(Buffer.concat(chunks)), bytes };
}

function parse(text: string, bytes: number, logger: Logger): FeedResult {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (error) {
    logger.error("Financial products feed returned invalid JSON", { bytes }, error);
    throw new FeedError("The products feed returned invalid JSON.", undefined, { cause: error });
  }

  const items = findItems(root);
  if (!items) {
    logger.error("Financial products feed has an unexpected format", { rootType: Array.isArray(root) ? "array" : typeof root, bytes });
    throw new FeedError("The products feed returned an unexpected format (expected a JSON array of products).");
  }

  // The import fully replaces the Graph source, so a partial list would delete live products.
  const totalSize = readTotalSize(root);
  if (totalSize !== undefined && totalSize > items.length) {
    logger.error("Financial products feed is partial; refusing the import", { items: items.length, totalSize });
    throw new FeedError(
      `The products feed returned only ${String(items.length)} of ${String(totalSize)} products. The import was not run; try again later.`,
    );
  }

  return { items, totalSize, bytes };
}

function findItems(root: unknown): readonly unknown[] | undefined {
  if (Array.isArray(root)) return root as unknown[];
  if (!isObject(root)) return undefined;
  for (const [key, value] of Object.entries(root)) {
    if (Array.isArray(value) && WRAPPER_PROPERTIES.has(key.toLowerCase())) return value as unknown[];
  }
  return undefined;
}

function readTotalSize(root: unknown): number | undefined {
  if (!isObject(root)) return undefined;
  const total = root["totalSize"];
  return typeof total === "number" && Number.isSafeInteger(total) ? total : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
