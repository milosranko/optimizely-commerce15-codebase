import { describe, expect, it } from "vitest";
import { readSettings, type Env } from "../src/settings.js";

const valid: Env = {
  FEED_URL: "https://feed.example.com/client/abc",
  GRAPH_GATEWAY_URL: "https://cg.optimizely.com",
  GRAPH_APP_KEY: "app-key-value",
  GRAPH_SECRET: "secret-value",
};

function errorsOf(env: Env): readonly string[] {
  const result = readSettings(env);
  if (result.kind !== "invalid") throw new Error(`expected invalid, got ${result.kind}`);
  return result.errors;
}

describe("readSettings", () => {
  it("reports not configured with every missing required setting", () => {
    expect(readSettings({})).toEqual({
      kind: "notConfigured",
      missing: ["FEED_URL", "GRAPH_GATEWAY_URL", "GRAPH_APP_KEY", "GRAPH_SECRET"],
    });
  });

  it("treats whitespace-only values as missing", () => {
    expect(readSettings({ ...valid, GRAPH_SECRET: "   " })).toEqual({ kind: "notConfigured", missing: ["GRAPH_SECRET"] });
  });

  it("applies defaults for optional settings", () => {
    const result = readSettings(valid);
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    const { graph, feed, batchSize, maxProducts } = result.settings;
    expect(graph.gatewayUrl.href).toBe("https://cg.optimizely.com/");
    expect(graph.sourceId).toBe("fin");
    expect(graph.language).toBe("en");
    expect(feed.apiKey).toBeUndefined();
    expect(feed.apiKeyHeader).toBe("X-Api-Key");
    expect(feed.timeoutMs).toBe(30_000);
    expect(feed.maxBytes).toBe(10 * 1024 * 1024);
    expect(feed.allowHttp).toBe(false);
    expect(batchSize).toBe(100);
    expect(maxProducts).toBeUndefined();
  });

  it("reads explicit values", () => {
    const result = readSettings({
      ...valid, GRAPH_SOURCE_ID: "fx1", GRAPH_LANGUAGE: "en-gb", FEED_API_KEY: "k", FEED_API_KEY_HEADER: "Ocp-Apim-Subscription-Key",
      FEED_TIMEOUT_MS: "5000", FEED_MAX_BYTES: "2048", BATCH_SIZE: "250", MAX_PRODUCTS: "20",
    });
    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.settings).toMatchObject({
      graph: { sourceId: "fx1", language: "en-gb" },
      feed: { apiKey: "k", apiKeyHeader: "Ocp-Apim-Subscription-Key", timeoutMs: 5000, maxBytes: 2048 },
      batchSize: 250,
      maxProducts: 20,
    });
  });

  it("rejects the Graph portal URL (the Session 5 misconfiguration)", () => {
    expect(errorsOf({ ...valid, GRAPH_GATEWAY_URL: "https://cg.optimizely.com/portal/1234" }))
      .toEqual([expect.stringContaining("GRAPH_GATEWAY_URL must be the Graph API host only")]);
  });

  it("rejects a non-https Graph gateway", () => {
    expect(errorsOf({ ...valid, GRAPH_GATEWAY_URL: "http://127.0.0.1:8082" }))
      .toEqual([expect.stringContaining("GRAPH_GATEWAY_URL must be an absolute https URL")]);
  });

  it("lists every invalid setting at once", () => {
    const errors = errorsOf({
      ...valid, GRAPH_SOURCE_ID: "default", GRAPH_LANGUAGE: "EN", BATCH_SIZE: "0", MAX_PRODUCTS: "0",
      FEED_TIMEOUT_MS: "abc", FEED_MAX_BYTES: "1.5", FEED_ALLOW_HTTP: "yes",
    });
    expect(errors.map((e) => e.split(" ")[0])).toEqual([
      "FEED_ALLOW_HTTP", "GRAPH_SOURCE_ID", "GRAPH_LANGUAGE", "FEED_TIMEOUT_MS", "FEED_MAX_BYTES", "BATCH_SIZE", "MAX_PRODUCTS",
    ]);
  });

  it("allows an http feed only with FEED_ALLOW_HTTP=true", () => {
    const http = { ...valid, FEED_URL: "http://127.0.0.1:8090/financial-products.sample.json" };
    expect(errorsOf(http)).toEqual([expect.stringContaining("FEED_URL must use https")]);
    expect(readSettings({ ...http, FEED_ALLOW_HTTP: "true" }).kind).toBe("ok");
  });

  it("rejects non-http feed URLs and URLs with credentials", () => {
    expect(errorsOf({ ...valid, FEED_URL: "ftp://feed.example.com/x" })).toEqual([expect.stringContaining("FEED_URL must be an absolute")]);
    expect(errorsOf({ ...valid, FEED_URL: "not a url" })).toEqual([expect.stringContaining("FEED_URL must be an absolute")]);
    expect(errorsOf({ ...valid, FEED_URL: "https://user:pw@feed.example.com/x" })).toEqual([expect.stringContaining("must not contain credentials")]);
  });

  it("rejects an invalid API key header name only when a key is set", () => {
    expect(readSettings({ ...valid, FEED_API_KEY_HEADER: "bad header" }).kind).toBe("ok");
    expect(errorsOf({ ...valid, FEED_API_KEY: "k", FEED_API_KEY_HEADER: "bad header" }))
      .toEqual([expect.stringContaining("FEED_API_KEY_HEADER")]);
  });

  it("names unresolved Key Vault references without echoing them", () => {
    const reference = "@Microsoft.KeyVault(SecretUri=https://kv.vault.azure.net/secrets/graph-secret/)";
    const errors = errorsOf({ ...valid, GRAPH_SECRET: reference });
    expect(errors).toEqual([expect.stringContaining("GRAPH_SECRET is an unresolved Key Vault reference")]);
    expect(errors.join()).not.toContain("kv.vault.azure.net");
  });

  it("never puts secret values in error messages", () => {
    const errors = errorsOf({ ...valid, GRAPH_LANGUAGE: "??", FEED_API_KEY: "feed-key-value", FEED_API_KEY_HEADER: "bad header" });
    const text = errors.join("\n");
    for (const secret of ["app-key-value", "secret-value", "feed-key-value"]) expect(text).not.toContain(secret);
  });
});
