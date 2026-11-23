/**
 * App Settings for the import. Every problem is reported by setting name, all at once.
 * Secrets (GRAPH_APP_KEY, GRAPH_SECRET, FEED_API_KEY) come from App Settings / Key Vault references only.
 */

export interface GraphSettings {
  readonly gatewayUrl: URL;
  readonly appKey: string;
  readonly secret: string;
  readonly sourceId: string;
  readonly language: string;
}

export interface FeedSettings {
  readonly url: URL;
  readonly apiKey: string | undefined;
  readonly apiKeyHeader: string;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly allowHttp: boolean;
}

export interface ImportSettings {
  readonly graph: GraphSettings;
  readonly feed: FeedSettings;
  readonly batchSize: number;
  readonly maxProducts: number | undefined;
}

export type SettingsResult =
  | { readonly kind: "ok"; readonly settings: ImportSettings }
  | { readonly kind: "notConfigured"; readonly missing: readonly string[] }
  | { readonly kind: "invalid"; readonly errors: readonly string[] };

export type Env = Readonly<Record<string, string | undefined>>;

const REQUIRED = ["FEED_URL", "GRAPH_GATEWAY_URL", "GRAPH_APP_KEY", "GRAPH_SECRET"] as const;
const SECRETS = ["GRAPH_APP_KEY", "GRAPH_SECRET", "FEED_API_KEY"] as const;

export function readSettings(env: Env): SettingsResult {
  const value = (name: string): string => (env[name] ?? "").trim();

  const missing = REQUIRED.filter((name) => value(name) === "");
  if (missing.length > 0) return { kind: "notConfigured", missing };

  const errors: string[] = [];

  // An unresolved Key Vault reference arrives as the literal reference text.
  for (const name of SECRETS) {
    if (value(name).startsWith("@Microsoft.KeyVault(")) {
      errors.push(`${name} is an unresolved Key Vault reference; check the Function App's managed identity and Key Vault access.`);
    }
  }

  const int = (name: string, fallback: number, min: number, max: number): number => {
    const raw = value(name);
    if (raw === "") return fallback;
    const parsed = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      errors.push(`${name} must be a whole number between ${String(min)} and ${String(max)}.`);
      return fallback;
    }
    return parsed;
  };

  const bool = (name: string): boolean => {
    const raw = value(name).toLowerCase();
    if (raw === "" || raw === "false") return false;
    if (raw === "true") return true;
    errors.push(`${name} must be 'true' or 'false'.`);
    return false;
  };

  const allowHttp = bool("FEED_ALLOW_HTTP");

  const gatewayUrl = parseUrl(value("GRAPH_GATEWAY_URL"));
  if (!gatewayUrl || gatewayUrl.protocol !== "https:") {
    errors.push("GRAPH_GATEWAY_URL must be an absolute https URL such as https://cg.optimizely.com.");
  } else if (gatewayUrl.pathname !== "/" || gatewayUrl.search !== "" || gatewayUrl.hash !== "" || hasCredentials(gatewayUrl)) {
    errors.push("GRAPH_GATEWAY_URL must be the Graph API host only (e.g. https://cg.optimizely.com), not a portal or query URL.");
  }

  const sourceId = value("GRAPH_SOURCE_ID") || "fin";
  if (!/^[a-z0-9]{1,4}$/.test(sourceId) || sourceId === "default") {
    errors.push("GRAPH_SOURCE_ID must be 1-4 characters a-z/0-9 and not 'default'.");
  }

  const language = value("GRAPH_LANGUAGE") || "en";
  if (!/^[a-z]{2}(-[a-z]{2})?$/.test(language)) {
    errors.push("GRAPH_LANGUAGE must be a language code such as 'en'.");
  }

  const feedUrl = parseUrl(value("FEED_URL"));
  if (!feedUrl || (feedUrl.protocol !== "https:" && feedUrl.protocol !== "http:")) {
    errors.push("FEED_URL must be an absolute http(s) URL.");
  } else if (feedUrl.protocol === "http:" && !allowHttp) {
    errors.push("FEED_URL must use https (set FEED_ALLOW_HTTP=true only for local development).");
  } else if (hasCredentials(feedUrl)) {
    errors.push("FEED_URL must not contain credentials; use FEED_API_KEY instead.");
  }

  const apiKey = value("FEED_API_KEY") || undefined;
  const apiKeyHeader = value("FEED_API_KEY_HEADER") || "X-Api-Key";
  if (apiKey !== undefined && !/^[A-Za-z0-9-]{1,100}$/.test(apiKeyHeader)) {
    errors.push("FEED_API_KEY_HEADER must be a valid header name.");
  }

  const timeoutMs = int("FEED_TIMEOUT_MS", 30_000, 1_000, 300_000);
  const maxBytes = int("FEED_MAX_BYTES", 10 * 1024 * 1024, 1024, 100 * 1024 * 1024);
  const batchSize = int("BATCH_SIZE", 100, 1, 1000);
  const maxProducts = value("MAX_PRODUCTS") === "" ? undefined : int("MAX_PRODUCTS", 1, 1, 1_000_000);

  if (errors.length > 0 || !gatewayUrl || !feedUrl) return { kind: "invalid", errors };

  return {
    kind: "ok",
    settings: {
      graph: { gatewayUrl, appKey: value("GRAPH_APP_KEY"), secret: value("GRAPH_SECRET"), sourceId, language },
      feed: { url: feedUrl, apiKey, apiKeyHeader, timeoutMs, maxBytes, allowHttp },
      batchSize,
      maxProducts,
    },
  };
}

function parseUrl(raw: string): URL | undefined {
  return URL.canParse(raw) ? new URL(raw) : undefined;
}

function hasCredentials(url: URL): boolean {
  return url.username !== "" || url.password !== "";
}
