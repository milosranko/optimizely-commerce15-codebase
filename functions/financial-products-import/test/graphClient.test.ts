import { describe, expect, it, vi } from "vitest";
import { GraphError, createGraphClient } from "../src/graph/graphClient.js";
import { MAX_ATTEMPTS } from "../src/http/retry.js";
import type { GraphSettings } from "../src/settings.js";
import { fakeLogger } from "./helpers.js";

const settings: GraphSettings = {
  gatewayUrl: new URL("https://cg.optimizely.com"),
  appKey: "app-key-value",
  secret: "secret-value",
  sourceId: "fin",
  language: "en",
};
const href = (input: unknown): string => (input instanceof URL ? input.href : typeof input === "string" ? input : "");
const BASIC = `Basic ${Buffer.from("app-key-value:secret-value").toString("base64")}`;

function setup(...responses: (Response | Error)[]) {
  const fetchMock = vi.fn<typeof fetch>(() => {
    const next = responses.shift();
    if (next === undefined) throw new Error("unexpected extra fetch call");
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const delay = vi.fn<(ms: number, signal?: AbortSignal) => Promise<void>>(() => Promise.resolve());
  const logger = fakeLogger();
  const client = createGraphClient(settings, { logger, fetch: fetchMock, delay });
  const request = (n = 0) => {
    const [url, init] = fetchMock.mock.calls[n] ?? [];
    return { url: href(url), init: init ?? {}, headers: (init?.headers ?? {}) as Record<string, string> };
  };
  return { client, fetchMock, delay, logger, request };
}

const status = (code: number, body = "", headers?: Record<string, string>) => new Response(body, { status: code, ...(headers ? { headers } : {}) });
const errorBody = (correlationId: string) => JSON.stringify({ message: "bad", details: { correlationId } });

describe("Graph client: routes", () => {
  it("checks whether the source exists (200 → true)", async () => {
    const { client, request } = setup(status(200, "{}"));
    expect(await client.sourceExists()).toBe(true);
    const { url, init, headers } = request();
    expect(url).toBe("https://cg.optimizely.com/api/content/v3/types?id=fin");
    expect(init.method).toBe("GET");
    expect(init.body).toBeNull();
    expect(init.redirect).toBe("error");
    expect(headers["Authorization"]).toBe(BASIC);
    expect(headers["User-Agent"]).toMatch(/^financial-products-import\//);
  });

  it("treats 404 on the existence check as 'not created yet' (first run)", async () => {
    const { client, logger } = setup(status(404, JSON.stringify({ message: "Source 'fin' not found" })));
    expect(await client.sourceExists()).toBe(false);
    expect(logger.entries.some((e) => e.level === "error")).toBe(false);
  });

  it("purges the source's documents in the configured language", async () => {
    const { client, request } = setup(status(200));
    await client.deleteData();
    expect(request().url).toBe("https://cg.optimizely.com/api/content/v2/data?id=fin&languages=en");
    expect(request().init.method).toBe("DELETE");
  });

  it("saves the types as JSON", async () => {
    const { client, request } = setup(status(200));
    await client.putTypes('{"useTypedFieldNames":true}');
    expect(request().url).toBe("https://cg.optimizely.com/api/content/v3/types?id=fin");
    expect(request().init).toMatchObject({ method: "PUT", body: '{"useTypedFieldNames":true}' });
    expect(request().headers["Content-Type"]).toBe("application/json; charset=utf-8");
  });

  it("posts NDJSON as text/plain with the run id as og-job-id and returns the journal id", async () => {
    const { client, request } = setup(status(200, JSON.stringify({ journalId: "j-123" })));
    expect(await client.postData("{}\n{}\n", "run123")).toBe("j-123");
    expect(request().url).toBe("https://cg.optimizely.com/api/content/v2/data?id=fin");
    expect(request().init).toMatchObject({ method: "POST", body: "{}\n{}\n" });
    expect(request().headers).toMatchObject({ "Content-Type": "text/plain; charset=utf-8", "og-job-id": "run123" });
  });

  it("returns no journal id when Graph sends none", async () => {
    const { client } = setup(status(200, ""));
    expect(await client.postData("x\n", "run123")).toBeUndefined();
  });

  it("encodes the source id and language as query values", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(status(200)));
    const client = createGraphClient({ ...settings, sourceId: "f1", language: "en-gb" }, { logger: fakeLogger(), fetch: fetchMock });
    await client.deleteData();
    expect(href(fetchMock.mock.calls[0]?.[0])).toBe("https://cg.optimizely.com/api/content/v2/data?id=f1&languages=en-gb");
  });
});

describe("Graph client: errors", () => {
  it.each([
    [401, "Optimizely Graph rejected the AppKey/Secret. Check GRAPH_APP_KEY and GRAPH_SECRET."],
    [403, "Optimizely Graph rejected the AppKey/Secret. Check GRAPH_APP_KEY and GRAPH_SECRET."],
    [404, "Optimizely Graph does not support this request (purge). Check GRAPH_GATEWAY_URL."],
    [400, "Optimizely Graph rejected the data (purge). See the log for details."],
    [409, "Optimizely Graph failed (purge, HTTP 409). Try again later."],
  ])("HTTP %d → a friendly error with status and correlation id, no retry", async (code, message) => {
    const { client, fetchMock, logger } = setup(status(code, errorBody("corr-1")));
    const error = await client.deleteData().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GraphError);
    expect(error).toMatchObject({ message, status: code, correlationId: "corr-1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logger.entries.at(-1)).toMatchObject({ level: "error", props: { operation: "purge", status: code, correlationId: "corr-1" } });
  });

  it("reads a top-level correlationId too", async () => {
    const { client } = setup(status(400, JSON.stringify({ correlationId: "top-1" })));
    await expect(client.putTypes("{}")).rejects.toMatchObject({ correlationId: "top-1" });
  });

  it("retries 5xx with backoff and then succeeds", async () => {
    const { client, fetchMock, delay } = setup(status(503), status(502), status(200, "{}"));
    await client.putTypes("{}");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(delay.mock.calls.map(([ms]) => ms)).toEqual([1_000, 2_000]);
  });

  it("honours Retry-After on 429", async () => {
    const { client, delay } = setup(status(429, "", { "Retry-After": "7" }), status(200, "{}"));
    await client.postData("x\n", "run123");
    expect(delay).toHaveBeenCalledWith(7_000, undefined);
  });

  it(`gives up after ${String(MAX_ATTEMPTS)} attempts with the last status and correlation id`, async () => {
    const { client, fetchMock, logger } = setup(...Array.from({ length: MAX_ATTEMPTS }, (_, i) => status(500, errorBody(`c${String(i)}`))));
    await expect(client.postData("x\n", "run123")).rejects.toMatchObject({
      message: "Optimizely Graph failed (index, HTTP 500). Try again later.", status: 500, correlationId: "c2",
    });
    expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(logger.entries.filter((e) => e.level === "warn")).toHaveLength(MAX_ATTEMPTS - 1);
  });

  it("reports an unreachable Graph after retrying network errors", async () => {
    const { client, fetchMock } = setup(new TypeError("fetch failed"), new TypeError("fetch failed"), new TypeError("fetch failed"));
    await expect(client.sourceExists()).rejects.toThrow("Optimizely Graph could not be reached or timed out (check source). Try again later.");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("truncates a long error body in the log and never logs the credentials", async () => {
    const { client, logger } = setup(status(400, "x".repeat(2_000)));
    await client.putTypes("{}").catch(() => undefined);
    const body = logger.entries.at(-1)?.props?.["body"];
    expect(body).toBe(`${"x".repeat(500)}…`);
    const text = logger.text();
    for (const secret of ["app-key-value", "secret-value", BASIC]) expect(text).not.toContain(secret);
  });

  it("stops at once when the caller aborts", async () => {
    const controller = new AbortController();
    controller.abort();
    const { client, delay } = setup(new TypeError("fetch failed"));
    await expect(client.deleteData(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(delay).not.toHaveBeenCalled();
  });

  it("times out a hanging request and retries", async () => {
    const hanging = vi.fn<typeof fetch>((_url, init) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => { reject(new DOMException("aborted", "AbortError")); });
    }));
    const logger = fakeLogger();
    const client = createGraphClient(settings, { logger, fetch: hanging, delay: () => Promise.resolve(), timeoutMs: 20 });
    await expect(client.putTypes("{}")).rejects.toThrow(/could not be reached or timed out \(save types\)/);
    expect(hanging).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(logger.entries.find((e) => e.level === "warn")?.props?.["reason"]).toBe("timeout");
  });
});
