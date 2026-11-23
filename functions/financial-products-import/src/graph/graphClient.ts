import {
  MAX_ATTEMPTS, RETRYABLE_STATUS, RetryableError, USER_AGENT, abortError, attemptSignal, parseRetryAfter, withRetries, type Delay,
} from "../http/retry.js";
import type { Logger } from "../logging.js";
import type { GraphSettings } from "../settings.js";

/**
 * Optimizely Graph content-source REST API, Cloud routes (same as the C# GraphContentSourceClient, ADR-009/010).
 * Every call is idempotent (types replace, documents are keyed by _id), so transient failures are retried.
 */

/** A Graph failure with a message that is safe to show in run history. */
export class GraphError extends Error {
  override readonly name = "GraphError";
  constructor(message: string, readonly status?: number, readonly correlationId?: string, options?: ErrorOptions) {
    super(message, options);
  }
}

export interface GraphClient {
  /** GET types: false on 404 (the source is created by the first types PUT). */
  sourceExists(signal?: AbortSignal): Promise<boolean>;
  /** DELETE every document of the source in the configured language. */
  deleteData(signal?: AbortSignal): Promise<void>;
  putTypes(body: string, signal?: AbortSignal): Promise<void>;
  /** POST NDJSON; returns Graph's journal id when it sends one. */
  postData(ndjson: string, jobId: string, signal?: AbortSignal): Promise<string | undefined>;
}

export interface GraphClientDeps {
  readonly logger: Logger;
  readonly fetch?: typeof fetch;
  readonly delay?: Delay;
  readonly timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_LOGGED_BODY = 500;

interface Call {
  readonly operation: string;
  readonly method: "GET" | "PUT" | "POST" | "DELETE";
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly contentType?: string;
  readonly jobId?: string;
  readonly notFoundIsUndefined?: boolean;
}

/** A retryable HTTP status, carrying what the final error needs if the retries run out. */
class RetryableStatus extends RetryableError {
  constructor(status: number, retryAfterMs: number | undefined, readonly correlationId: string | undefined, readonly excerpt: string) {
    super(`HTTP ${String(status)}`, retryAfterMs, status);
  }
}

export function createGraphClient(settings: GraphSettings, deps: GraphClientDeps): GraphClient {
  const { logger } = deps;
  const doFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const authorization = `Basic ${Buffer.from(`${settings.appKey}:${settings.secret}`).toString("base64")}`;
  const source = { id: settings.sourceId };

  async function send(call: Call, signal?: AbortSignal): Promise<string | undefined> {
    const url = new URL(call.path, settings.gatewayUrl);
    for (const [key, value] of Object.entries(call.query)) url.searchParams.set(key, value);
    const where = { operation: call.operation, method: call.method, path: `/${call.path}`, sourceId: settings.sourceId };
    const started = performance.now();
    try {
      const { value, attempts } = await withRetries(() => attempt(call, url, signal), {
        logger, label: `Graph ${call.method} /${call.path}`, delay: deps.delay, signal,
      });
      logger.info("Graph request succeeded", { ...where, attempts, elapsedMs: Math.round(performance.now() - started) });
      return value;
    } catch (error) {
      if (signal?.aborted) throw abortError(signal);
      if (error instanceof GraphError) throw error;
      if (error instanceof RetryableStatus) throw failure(where, error.status, error.correlationId, error.excerpt, MAX_ATTEMPTS);
      if (error instanceof RetryableError) {
        logger.error("Graph request failed before a response", { ...where, attempts: MAX_ATTEMPTS, reason: error.reason });
        throw new GraphError(describe(undefined, call.operation), undefined, undefined, { cause: error });
      }
      logger.error("Graph request failed", where, error);
      throw new GraphError(`Optimizely Graph failed (${call.operation}). Try again later.`, undefined, undefined, { cause: error });
    }
  }

  async function attempt(call: Call, url: URL, signal?: AbortSignal): Promise<string | undefined> {
    const timer = attemptSignal(timeoutMs, signal);
    const headers: Record<string, string> = { Authorization: authorization, Accept: "application/json", "User-Agent": USER_AGENT };
    if (call.contentType !== undefined) headers["Content-Type"] = call.contentType;
    if (call.jobId !== undefined) headers["og-job-id"] = call.jobId;

    let response: Response;
    let text: string;
    try {
      // No redirects: a redirect means a wrong gateway URL, and the request carries credentials.
      response = await doFetch(url, { method: call.method, headers, body: call.body ?? null, signal: timer.signal, redirect: "error" });
      text = await response.text();
    } catch {
      if (signal?.aborted) throw abortError(signal);
      throw new RetryableError(timer.timedOut() ? "timeout" : "network error");
    }

    if (response.ok) return text;
    if (call.notFoundIsUndefined === true && response.status === 404) return undefined;

    const correlationId = readCorrelationId(text);
    const excerpt = text.length <= MAX_LOGGED_BODY ? text : `${text.slice(0, MAX_LOGGED_BODY)}…`;
    if (RETRYABLE_STATUS.has(response.status)) {
      throw new RetryableStatus(response.status, parseRetryAfter(response.headers.get("retry-after")), correlationId, excerpt);
    }
    throw failure({ operation: call.operation, method: call.method, path: `/${call.path}`, sourceId: settings.sourceId },
      response.status, correlationId, excerpt, 1);
  }

  function failure(where: Record<string, string>, status: number | undefined, correlationId: string | undefined, excerpt: string, attempts: number): GraphError {
    logger.error("Graph request failed", { ...where, status, correlationId, attempts, body: excerpt });
    return new GraphError(describe(status, where["operation"] ?? ""), status, correlationId);
  }

  return {
    sourceExists: async (signal) => (await send({
      operation: "check source", method: "GET", path: "api/content/v3/types", query: source, notFoundIsUndefined: true,
    }, signal)) !== undefined,
    deleteData: async (signal) => {
      await send({ operation: "purge", method: "DELETE", path: "api/content/v2/data", query: { ...source, languages: settings.language } }, signal);
    },
    putTypes: async (body, signal) => {
      await send({ operation: "save types", method: "PUT", path: "api/content/v3/types", query: source, body, contentType: "application/json; charset=utf-8" }, signal);
    },
    postData: async (ndjson, jobId, signal) => readJournalId(await send({
      operation: "index", method: "POST", path: "api/content/v2/data", query: source, body: ndjson, contentType: "text/plain; charset=utf-8", jobId,
    }, signal)),
  };
}

function describe(status: number | undefined, operation: string): string {
  if (status === undefined) return `Optimizely Graph could not be reached or timed out (${operation}). Try again later.`;
  if (status === 401 || status === 403) return "Optimizely Graph rejected the AppKey/Secret. Check GRAPH_APP_KEY and GRAPH_SECRET.";
  if (status === 404) return `Optimizely Graph does not support this request (${operation}). Check GRAPH_GATEWAY_URL.`;
  if (status === 400) return `Optimizely Graph rejected the data (${operation}). See the log for details.`;
  return `Optimizely Graph failed (${operation}, HTTP ${String(status)}). Try again later.`;
}

function readCorrelationId(body: string): string | undefined {
  const root = parseObject(body);
  const details = root?.["details"];
  const nested = typeof details === "object" && details !== null ? (details as Record<string, unknown>)["correlationId"] : undefined;
  const id = nested ?? root?.["correlationId"];
  return typeof id === "string" || typeof id === "number" ? String(id) : undefined;
}

function readJournalId(body: string | undefined): string | undefined {
  const id = body === undefined ? undefined : parseObject(body)?.["journalId"];
  return typeof id === "string" ? id : undefined;
}

function parseObject(body: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(body) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}
