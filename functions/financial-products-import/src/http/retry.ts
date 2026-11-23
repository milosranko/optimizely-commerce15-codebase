import { setTimeout as sleep } from "node:timers/promises";
import type { Logger } from "../logging.js";

/** Sent on every outbound call: cg.optimizely.com sits behind Cloudflare, which blocks some default agents (error 1010). */
export const USER_AGENT = "financial-products-import/0.1";
export const MAX_ATTEMPTS = 3;
export const RETRYABLE_STATUS: ReadonlySet<number> = new Set([408, 429, 500, 502, 503, 504]);

const BASE_BACKOFF_MS = 1_000;
const MAX_RETRY_AFTER_MS = 30_000;

export type Delay = (ms: number, signal?: AbortSignal) => Promise<void>;

/** Thrown by an attempt when the failure is worth another try; rethrown by withRetries once attempts run out. */
export class RetryableError extends Error {
  override readonly name = "RetryableError";
  constructor(readonly reason: string, readonly retryAfterMs?: number, readonly status?: number) {
    super(reason);
  }
}

export interface RetryOptions {
  readonly logger: Logger;
  /** Start of the WARN message, e.g. "Graph PUT /api/content/v3/types". */
  readonly label: string;
  readonly delay?: Delay | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Runs `attempt` up to MAX_ATTEMPTS times. Only RetryableError is retried (backoff 1 s, 2 s, or Retry-After);
 * any other error and caller cancellation end the loop at once.
 */
export async function withRetries<T>(attempt: () => Promise<T>, options: RetryOptions): Promise<{ value: T; attempts: number }> {
  const delay = options.delay ?? defaultDelay;
  for (let n = 1; ; n++) {
    try {
      return { value: await attempt(), attempts: n };
    } catch (error) {
      if (options.signal?.aborted) throw abortError(options.signal);
      if (!(error instanceof RetryableError) || n >= MAX_ATTEMPTS) throw error;
      const waitMs = error.retryAfterMs ?? BASE_BACKOFF_MS * 2 ** (n - 1);
      options.logger.warn(`${options.label} attempt failed; retrying`, { attempt: n, reason: error.reason, status: error.status, retryInMs: waitMs });
      await delay(waitMs, options.signal);
    }
  }
}

/** A per-attempt timeout combined with the caller's signal. */
export function attemptSignal(timeoutMs: number, signal?: AbortSignal): { signal: AbortSignal; timedOut: () => boolean } {
  const timeout = AbortSignal.timeout(timeoutMs);
  return { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, timedOut: () => timeout.aborted };
}

/** Retry-After as seconds or an HTTP date, capped; undefined when absent or unreadable. */
export function parseRetryAfter(header: string | null, now: number = Date.now()): number | undefined {
  if (header === null || header.trim() === "") return undefined;
  const raw = header.trim();
  const ms = /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - now;
  if (Number.isNaN(ms)) return undefined;
  return Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS);
}

export function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("The import was cancelled.", "AbortError");
}

const defaultDelay: Delay = (ms, signal) => sleep(ms, undefined, signal ? { signal } : undefined);
