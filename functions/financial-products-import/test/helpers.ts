import type { Logger, LogProps } from "../src/logging.js";

export interface LogEntry {
  readonly level: "info" | "warn" | "error";
  readonly message: string;
  readonly props: LogProps | undefined;
  readonly error?: unknown;
}

export function fakeLogger(): Logger & { readonly entries: LogEntry[]; text(): string } {
  const entries: LogEntry[] = [];
  return {
    entries,
    info: (message, props) => entries.push({ level: "info", message, props }),
    warn: (message, props) => entries.push({ level: "warn", message, props }),
    error: (message, props, error) => entries.push({ level: "error", message, props, error }),
    /** Everything that would reach the log sink, for "never logged" assertions. */
    text: () => entries.map((e) => `${e.message} ${JSON.stringify(e.props ?? {})}`).join("\n"),
  };
}

export const SAMPLE_FEED_PATH = new URL("../../../docs/samples/financial-products.sample.json", import.meta.url);
