import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { FeedError, MAX_ATTEMPTS, fetchFeed, parseRetryAfter } from "../src/feed/feedClient.js";
import type { FeedSettings } from "../src/settings.js";
import { SAMPLE_FEED_PATH, fakeLogger } from "./helpers.js";

const settings: FeedSettings = {
  url: new URL("https://feed.example.com/client/abc"),
  apiKey: undefined,
  apiKeyHeader: "X-Api-Key",
  timeoutMs: 5_000,
  maxBytes: 64 * 1024,
  allowHttp: false,
};

const json = (body: unknown, init?: ResponseInit): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" }, ...init });

/** fetch that answers each call with the next queued response (or throws it, if it is an Error). */
function queuedFetch(...responses: (Response | Error | (() => Response))[]) {
  return vi.fn<typeof fetch>(() => {
    const next = responses.shift();
    if (next === undefined) throw new Error("unexpected extra fetch call");
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(typeof next === "function" ? next() : next);
  });
}

function setup(...responses: Parameters<typeof queuedFetch>) {
  const fetchMock = queuedFetch(...responses);
  const delay = vi.fn<(ms: number, signal?: AbortSignal) => Promise<void>>(() => Promise.resolve());
  const logger = fakeLogger();
  return { fetchMock, delay, logger, deps: { fetch: fetchMock, delay, logger } };
}

describe("fetchFeed: envelopes", () => {
  it("reads an array root (the repo sample feed)", async () => {
    const sample = await readFile(SAMPLE_FEED_PATH, "utf8");
    const { deps } = setup(new Response(sample));
    const result = await fetchFeed(settings, deps);
    expect(result.items).toHaveLength(4);
    expect(result.totalSize).toBeUndefined();
    expect(result.bytes).toBe(Buffer.byteLength(sample));
  });

  it("reads the live feed envelope { content, totalSize }", async () => {
    const { deps } = setup(json({ content: [{ productId: "a" }, { productId: "b" }], totalSize: 2 }));
    const result = await fetchFeed(settings, deps);
    expect(result.items).toEqual([{ productId: "a" }, { productId: "b" }]);
    expect(result.totalSize).toBe(2);
  });

  it.each(["items", "products", "data", "Items"])("reads a { %s: [...] } envelope", async (key) => {
    const { deps } = setup(json({ meta: { page: 1 }, [key]: [{ productId: "a" }] }));
    expect((await fetchFeed(settings, deps)).items).toEqual([{ productId: "a" }]);
  });

  it("strips a UTF-8 BOM", async () => {
    const { deps } = setup(new Response("﻿[]"));
    expect((await fetchFeed(settings, deps)).items).toEqual([]);
  });

  it("refuses a partial feed (totalSize above the items received) without retrying", async () => {
    const { deps, fetchMock, logger } = setup(json({ content: [{ productId: "a" }], totalSize: 82 }));
    await expect(fetchFeed(settings, deps)).rejects.toThrow(new FeedError(
      "The products feed returned only 1 of 82 products. The import was not run; try again later."));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logger.entries.some((e) => e.level === "error" && e.props?.["totalSize"] === 82)).toBe(true);
  });

  it("rejects an object without a known list property", async () => {
    const { deps } = setup(json({ results: [{ productId: "a" }] }));
    await expect(fetchFeed(settings, deps)).rejects.toThrow(/unexpected format/);
  });

  it("rejects invalid JSON", async () => {
    const { deps } = setup(new Response("<html>oops</html>"));
    await expect(fetchFeed(settings, deps)).rejects.toThrow("The products feed returned invalid JSON.");
  });
});

describe("fetchFeed: request", () => {
  it("sends Accept and User-Agent, and the API key header only when a key is set", async () => {
    const plain = setup(json([]));
    await fetchFeed(settings, plain.deps);
    const plainHeaders = plain.fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(Object.keys(plainHeaders)).toEqual(["Accept", "User-Agent"]);
    expect(plainHeaders["Accept"]).toBe("application/json");
    expect(plainHeaders["User-Agent"]).toMatch(/^financial-products-import\//);

    const keyed = setup(json([]));
    await fetchFeed({ ...settings, apiKey: "feed-key-value", apiKeyHeader: "Ocp-Apim-Subscription-Key" }, keyed.deps);
    const keyedHeaders = keyed.fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(keyedHeaders["Ocp-Apim-Subscription-Key"]).toBe("feed-key-value");
    expect(keyed.logger.text()).not.toContain("feed-key-value");
  });

  it("logs the feed host but never the path, key or item values", async () => {
    const { deps, logger } = setup(json({ content: [{ productId: "a", name: "Secret Saver Bond" }], totalSize: 1 }));
    await fetchFeed(settings, deps);
    const text = logger.text();
    expect(text).toContain("feed.example.com");
    expect(text).not.toContain("/client/abc");
    expect(text).not.toContain("Secret Saver Bond");
  });

  it("refuses a redirect to plain http", async () => {
    const redirected = json([]);
    Object.defineProperty(redirected, "url", { value: "http://feed.example.com/client/abc" });
    const { deps } = setup(redirected);
    await expect(fetchFeed(settings, deps)).rejects.toThrow(/redirected to a non-https URL/);
  });
});

describe("fetchFeed: retries", () => {
  it("retries 5xx with exponential backoff and then succeeds", async () => {
    const { deps, fetchMock, delay, logger } = setup(new Response("", { status: 503 }), new Response("", { status: 502 }), json([]));
    await fetchFeed(settings, deps);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(delay.mock.calls.map(([ms]) => ms)).toEqual([1_000, 2_000]);
    expect(logger.entries.filter((e) => e.level === "warn")).toHaveLength(2);
  });

  it("honours Retry-After on 429", async () => {
    const { deps, delay } = setup(new Response("", { status: 429, headers: { "Retry-After": "5" } }), json([]));
    await fetchFeed(settings, deps);
    expect(delay).toHaveBeenCalledWith(5_000, undefined);
  });

  it(`gives up after ${String(MAX_ATTEMPTS)} attempts with the last status`, async () => {
    const { deps, fetchMock } = setup(...Array.from({ length: MAX_ATTEMPTS }, () => new Response("", { status: 500 })));
    const error = await fetchFeed(settings, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FeedError);
    expect((error as FeedError).status).toBe(500);
    expect((error as FeedError).message).toMatch(/HTTP 500/);
    expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  });

  it("does not retry other 4xx", async () => {
    const { deps, fetchMock } = setup(new Response("", { status: 401 }));
    const error = await fetchFeed(settings, deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FeedError);
    expect((error as FeedError).status).toBe(401);
    expect((error as FeedError).message).toMatch(/HTTP 401.*API key/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries network errors and reports an unreachable feed", async () => {
    const { deps, fetchMock } = setup(new TypeError("fetch failed"), new TypeError("fetch failed"), new TypeError("fetch failed"));
    await expect(fetchFeed(settings, deps)).rejects.toThrow("The products feed could not be reached or timed out. Try again later.");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("times out a hanging attempt and retries", async () => {
    const hanging = vi.fn<typeof fetch>((_url, init) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => { reject(new DOMException("aborted", "AbortError")); });
    }));
    const logger = fakeLogger();
    await expect(fetchFeed({ ...settings, timeoutMs: 20 }, { fetch: hanging, delay: () => Promise.resolve(), logger }))
      .rejects.toThrow(/timed out/);
    expect(hanging).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(logger.entries.find((e) => e.level === "warn")?.props?.["reason"]).toBe("timeout");
  });

  it("stops at once when the caller aborts", async () => {
    const controller = new AbortController();
    controller.abort();
    const { deps, delay } = setup(new TypeError("fetch failed"));
    await expect(fetchFeed(settings, deps, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(delay).not.toHaveBeenCalled();
  });
});

describe("fetchFeed: size cap", () => {
  it("rejects a declared Content-Length above the cap without reading it", async () => {
    const { deps, fetchMock } = setup(new Response("[]", { headers: { "Content-Length": String(settings.maxBytes + 1) } }));
    await expect(fetchFeed(settings, deps)).rejects.toThrow(/larger than FEED_MAX_BYTES/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops reading a streamed body once it passes the cap", async () => {
    let pulls = 0;
    const chunk = new Uint8Array(16 * 1024).fill(0x20);
    const endless = new ReadableStream<Uint8Array>({ pull: (c) => { pulls++; c.enqueue(chunk); } });
    const { deps } = setup(new Response(endless));
    await expect(fetchFeed(settings, deps)).rejects.toThrow(/larger than FEED_MAX_BYTES/);
    expect(pulls).toBeLessThan(10);
  });
});

describe("parseRetryAfter", () => {
  it.each([
    [null, undefined],
    ["", undefined],
    ["soon", undefined],
    ["0", 0],
    ["3", 3_000],
    ["3600", 30_000],
  ])("%s -> %s", (header, expected) => {
    expect(parseRetryAfter(header)).toBe(expected);
  });

  it("reads an HTTP date relative to now", () => {
    const now = Date.parse("2026-11-20T10:00:00Z");
    expect(parseRetryAfter("Fri, 20 Nov 2026 10:00:04 GMT", now)).toBe(4_000);
    expect(parseRetryAfter("Fri, 20 Nov 2026 09:00:00 GMT", now)).toBe(0);
  });
});
