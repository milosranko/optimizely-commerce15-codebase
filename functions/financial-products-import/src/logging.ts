import type { InvocationContext } from "@azure/functions";

/** Structured values only. Never pass secrets, feed bodies or item values. */
export type LogProps = Readonly<Record<string, string | number | boolean | null | undefined>>;

export interface Logger {
  info(message: string, props?: LogProps): void;
  warn(message: string, props?: LogProps): void;
  error(message: string, props?: LogProps, error?: unknown): void;
}

export function formatLog(message: string, props?: LogProps): string {
  if (!props) return message;
  const pairs = Object.entries(props)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${String(value)}`);
  return pairs.length === 0 ? message : `${message} | ${pairs.join(" ")}`;
}

/** Writes through the invocation context, so lines reach Application Insights with the invocation id. */
export function invocationLogger(context: InvocationContext, scope?: LogProps): Logger {
  const merge = (props?: LogProps): LogProps => ({ ...scope, ...props });
  return {
    info: (message, props) => { context.log(formatLog(message, merge(props))); },
    warn: (message, props) => { context.warn(formatLog(message, merge(props))); },
    error: (message, props, error) => {
      if (error === undefined) context.error(formatLog(message, merge(props)));
      else context.error(formatLog(message, merge(props)), error);
    },
  };
}
