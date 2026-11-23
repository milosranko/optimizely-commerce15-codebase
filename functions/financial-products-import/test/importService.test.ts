import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { FeedError, type FeedResult } from "../src/feed/feedClient.js";
import { GraphError, type GraphClient } from "../src/graph/graphClient.js";
import { ImportError, runImport, type ImportDeps } from "../src/importService.js";
import { MappingRuleError } from "../src/mapping/functions.js";
import type { ImportSettings } from "../src/settings.js";
import { loadRulesOnce } from "../src/timerHandler.js";
import { SAMPLE_FEED_PATH, fakeLogger } from "./helpers.js";

const settings: ImportSettings = {
  graph: { gatewayUrl: new URL("https://cg.optimizely.com"), appKey: "k", secret: "s", sourceId: "fin", language: "en" },
  feed: { url: new URL("https://feed.example.com/x"), apiKey: undefined, apiKeyHeader: "X-Api-Key", timeoutMs: 5000, maxBytes: 1_000_000, allowHttp: false },
  batchSize: 100,
  maxProducts: undefined,
};
const fixture = (name: string): URL => new URL(`./fixtures/${name}`, import.meta.url);
const sampleItems = async (): Promise<unknown[]> => JSON.parse(await readFile(SAMPLE_FEED_PATH, "utf8")) as unknown[];
const product = (id: string, name = `Product ${id.slice(0, 4)}`) => ({ productId: id, name, rateDetails: [] });
const GUIDS = Array.from({ length: 5 }, (_, i) => `${String(i + 1).repeat(8)}-1111-4111-8111-111111111111`);

type Call = { op: "sourceExists" | "deleteData" | "putTypes" | "postData"; body?: string; jobId?: string };

function fakeGraph(options: { exists?: boolean; failOn?: Call["op"]; onPost?: () => void } = {}) {
  const calls: Call[] = [];
  const step = (call: Call): void => {
    calls.push(call);
    if (options.failOn === call.op) throw new GraphError("Optimizely Graph failed (test, HTTP 500). Try again later.", 500, "corr-9");
  };
  const graph: GraphClient = {
    sourceExists: () => { step({ op: "sourceExists" }); return Promise.resolve(options.exists ?? true); },
    deleteData: () => { step({ op: "deleteData" }); return Promise.resolve(); },
    putTypes: (body) => { step({ op: "putTypes", body }); return Promise.resolve(); },
    postData: (body, jobId) => { step({ op: "postData", body, jobId }); options.onPost?.(); return Promise.resolve("journal-1"); },
  };
  return { graph, calls };
}

function deps(items: unknown[] | (() => Promise<FeedResult>), graph: GraphClient, overrides: Partial<ImportDeps> = {}) {
  const logger = fakeLogger();
  const fetchFeed = typeof items === "function" ? items : () => Promise.resolve({ items, totalSize: undefined, bytes: 0 });
  const d: ImportDeps = { logger, rules: loadRulesOnce(), graph: () => graph, fetchFeed: () => fetchFeed(), newRunId: () => "run000000001", ...overrides };
  return { logger, deps: d };
}

describe("runImport: happy path", () => {
  it("validates, maps, purges, saves types and indexes the sample feed in that order", async () => {
    const { graph, calls } = fakeGraph();
    const { deps: d } = deps(await sampleItems(), graph);
    const result = await runImport(settings, d);

    expect(calls.map((c) => c.op)).toEqual(["sourceExists", "deleteData", "putTypes", "postData"]);
    expect(result).toMatchObject({ runId: "run000000001", fetched: 4, invalid: 1, duplicates: 0, cleared: 1, indexed: 3, batches: 1, sourceCreated: false });
    expect(result.summary).toMatch(/^Imported 3 financial products to Graph source 'fin' in \d+\.\d s \(feed: 4, invalid: 1, duplicates: 0, invalid fields cleared: 1\)\. Run run000000001\.$/);
    // The posted NDJSON is the C# output for the sample; the run id is the og-job-id.
    expect(calls[3]?.body).toBe(await readFile(fixture("sample.expected.ndjson"), "utf8"));
    expect(calls[3]?.jobId).toBe("run000000001");
    expect(JSON.parse(calls[2]?.body ?? "")).toStrictEqual(JSON.parse(await readFile(fixture("graph-types.expected.json"), "utf8")));
  });

  it("skips the purge on the first run, when the source does not exist yet", async () => {
    const { graph, calls } = fakeGraph({ exists: false });
    const result = await runImport(settings, deps(await sampleItems(), graph).deps);
    expect(calls.map((c) => c.op)).toEqual(["sourceExists", "putTypes", "postData"]);
    expect(result.sourceCreated).toBe(true);
  });

  it("splits the products into BATCH_SIZE batches", async () => {
    const { graph, calls } = fakeGraph();
    const result = await runImport({ ...settings, batchSize: 2 }, deps(GUIDS.map((id) => product(id)), graph).deps);
    const posts = calls.filter((c) => c.op === "postData");
    expect(posts.map((c) => (c.body ?? "").split("\n").filter(Boolean).length / 2)).toEqual([2, 2, 1]);
    expect(result).toMatchObject({ indexed: 5, batches: 3 });
  });

  it("keeps the first of duplicate ids (case-insensitive) and logs the duplicate", async () => {
    const { graph, calls } = fakeGraph();
    const { deps: d, logger } = deps([product(GUIDS[0] ?? "", "First"), product((GUIDS[0] ?? "").toUpperCase(), "Second"), product(GUIDS[1] ?? "")], graph);
    const result = await runImport(settings, d);
    expect(result).toMatchObject({ indexed: 2, duplicates: 1 });
    expect(calls.find((c) => c.op === "postData")?.body).toContain('"Name$$String___searchable":"First"');
    expect(calls.find((c) => c.op === "postData")?.body).not.toContain("Second");
    expect(logger.entries).toContainEqual(expect.objectContaining({ level: "warn", message: "Skipping duplicate financial product" }));
  });

  it("indexes only the first MAX_PRODUCTS valid products, in feed order", async () => {
    const { graph, calls } = fakeGraph();
    const { deps: d, logger } = deps(GUIDS.map((id) => product(id)), graph);
    const result = await runImport({ ...settings, maxProducts: 2 }, d);
    expect(result.indexed).toBe(2);
    const ids = (calls.find((c) => c.op === "postData")?.body ?? "").split("\n").filter((_, i) => i % 2 === 0 && _ !== "")
      .map((l) => (JSON.parse(l) as { index: { _id: string } }).index._id);
    expect(ids).toEqual(GUIDS.slice(0, 2));
    expect(logger.entries.some((e) => e.level === "warn" && e.message.includes("MAX_PRODUCTS"))).toBe(true);
  });

  it("puts the run id on every log line, including the feed and Graph clients' lines", async () => {
    const { graph } = fakeGraph();
    const items = await sampleItems();
    const { deps: d, logger } = deps(items, graph, {
      // The real clients log through the logger they are given; these fakes do the same.
      fetchFeed: (clientLogger) => { clientLogger.info("Fetched financial products feed"); return Promise.resolve({ items, totalSize: undefined, bytes: 0 }); },
      graph: (clientLogger) => ({ ...graph, putTypes: (body) => { clientLogger.info("Graph request succeeded"); return graph.putTypes(body); } }),
    });
    await runImport(settings, d);
    expect(logger.entries.map((e) => e.message)).toEqual(expect.arrayContaining(["Fetched financial products feed", "Graph request succeeded"]));
    expect(logger.entries.length).toBeGreaterThan(3);
    expect(logger.entries.every((e) => e.props?.["runId"] === "run000000001")).toBe(true);
  });
});

describe("runImport: nothing in Graph changes when the data is rejected", () => {
  it.each([
    ["the feed fails", () => Promise.reject(new FeedError("The products feed returned HTTP 503. Check the feed URL and API key, or try again later.", 503)), FeedError],
    ["every item is invalid", () => Promise.resolve({ items: [{ productId: "nope", name: "x" }], totalSize: undefined, bytes: 0 }), ImportError],
    ["the feed is empty", () => Promise.resolve({ items: [], totalSize: undefined, bytes: 0 }), ImportError],
  ])("when %s", async (_name, fetchFeed, errorType) => {
    const { graph, calls } = fakeGraph();
    const { deps: d, logger } = deps(fetchFeed, graph);
    await expect(runImport(settings, d)).rejects.toBeInstanceOf(errorType);
    expect(calls).toEqual([]);
    expect(logger.entries.at(-1)).toMatchObject({ level: "error", props: { graphModified: false } });
  });

  it("when a mapping rule is broken (document schema fails)", async () => {
    const { graph, calls } = fakeGraph();
    const rules = loadRulesOnce();
    const broken = { ...rules, engine: { map: () => Promise.resolve({ id: GUIDS[0] ?? "", document: { wrong: true }, cleared: [] }) } };
    await expect(runImport(settings, deps(await sampleItems(), graph, { rules: broken }).deps)).rejects.toBeInstanceOf(MappingRuleError);
    expect(calls).toEqual([]);
  });

  it("reports 0 valid products with a message for run history", async () => {
    const { graph } = fakeGraph();
    await expect(runImport(settings, deps([], graph).deps))
      .rejects.toThrow("The products feed returned no valid products. Graph was left unchanged; check the feed and the log.");
  });
});

describe("runImport: Graph failures", () => {
  it.each([
    ["the existence check", "sourceExists", false, ["sourceExists"]],
    ["the purge", "deleteData", true, ["sourceExists", "deleteData"]],
    ["saving the types", "putTypes", true, ["sourceExists", "deleteData", "putTypes"]],
    ["indexing", "postData", true, ["sourceExists", "deleteData", "putTypes", "postData"]],
  ] as const)("a failure in %s is rethrown and says whether Graph was modified", async (_name, failOn, modified, ops) => {
    const { graph, calls } = fakeGraph({ failOn });
    const { deps: d, logger } = deps(await sampleItems(), graph);
    await expect(runImport(settings, d)).rejects.toMatchObject({ name: "GraphError", status: 500, correlationId: "corr-9" });
    expect(calls.map((c) => c.op)).toEqual(ops);
    expect(logger.entries.find((e) => e.level === "error")?.props).toMatchObject({ graphModified: modified });
    expect(logger.entries.some((e) => e.message.startsWith("Graph source may be empty"))).toBe(modified);
  });

  it("stops between batches when cancelled", async () => {
    const controller = new AbortController();
    const { graph, calls } = fakeGraph({ onPost: () => { controller.abort(); } });
    const { deps: d } = deps(GUIDS.map((id) => product(id)), graph);
    await expect(runImport({ ...settings, batchSize: 2 }, d, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(calls.filter((c) => c.op === "postData")).toHaveLength(1);
  });

  it("hides unexpected errors behind a generic message", async () => {
    const { graph } = fakeGraph();
    const { deps: d } = deps(() => Promise.reject(new TypeError("Cannot read properties of undefined (reading 'secret')")), graph);
    const error = await runImport(settings, d).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImportError);
    expect((error as Error).message).toBe("The import failed unexpectedly (fetch feed). See the log for run run000000001.");
  });
});
