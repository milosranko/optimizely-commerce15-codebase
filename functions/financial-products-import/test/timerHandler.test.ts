import { InvocationContext, type Timer } from "@azure/functions";
import { describe, expect, it, vi } from "vitest";
import type { ImportDeps, ImportResult, ImportRules } from "../src/importService.js";
import type { ImportSettings } from "../src/settings.js";
import { createTimerHandler, loadRulesOnce } from "../src/timerHandler.js";
import { fakeLogger } from "./helpers.js";

const configured = {
  FEED_URL: "https://feed.example.com/x",
  GRAPH_GATEWAY_URL: "https://cg.optimizely.com",
  GRAPH_APP_KEY: "app-key-value",
  GRAPH_SECRET: "secret-value",
};
const timer = (isPastDue = false): Timer => ({ isPastDue, schedule: { adjustForDST: false }, scheduleStatus: { last: "", next: "", lastUpdated: "" } });
const context = new InvocationContext({ functionName: "financialProductsImport", invocationId: "test" });
const result: ImportResult = {
  runId: "r1", fetched: 3, invalid: 0, duplicates: 0, cleared: 0, indexed: 3, batches: 1, sourceCreated: false, elapsedMs: 10,
  summary: "Imported 3 financial products to Graph source 'fin' in 0.0 s (feed: 3, invalid: 0, duplicates: 0, invalid fields cleared: 0). Run r1.",
};

function setup(env: Record<string, string>, overrides: { loadRules?: () => ImportRules; run?: () => Promise<ImportResult> } = {}) {
  const logger = fakeLogger();
  const runImport = vi.fn<(s: ImportSettings, d: ImportDeps) => Promise<ImportResult>>(overrides.run ?? (() => Promise.resolve(result)));
  const handler = createTimerHandler({ env: () => env, logger: () => logger, runImport, loadRules: overrides.loadRules ?? loadRulesOnce });
  return { handler, logger, runImport };
}

describe("timer handler", () => {
  it("skips with a warning (and no failure) when not configured", async () => {
    const { handler, logger, runImport } = setup({});
    await handler(timer(), context);
    expect(runImport).not.toHaveBeenCalled();
    expect(logger.entries).toEqual([expect.objectContaining({
      level: "warn", message: "Financial products import skipped: not configured",
      props: { missing: "FEED_URL, GRAPH_GATEWAY_URL, GRAPH_APP_KEY, GRAPH_SECRET" },
    })]);
  });

  it("fails the invocation on invalid settings, listing every problem without secrets", async () => {
    const { handler, runImport, logger } = setup({ ...configured, GRAPH_SOURCE_ID: "default", BATCH_SIZE: "0" });
    const error = await handler(timer(), context).catch((e: unknown) => e);
    expect((error as Error).message).toMatch(/GRAPH_SOURCE_ID must be .* BATCH_SIZE must be/);
    expect(runImport).not.toHaveBeenCalled();
    expect(logger.text()).not.toContain("secret-value");
  });

  it("fails the invocation when the rule files cannot be loaded", async () => {
    const { handler, runImport } = setup(configured, { loadRules: () => { throw new Error("Rule file config/mapping.json is not valid JSON."); } });
    await expect(handler(timer(), context)).rejects.toThrow("Rule file config/mapping.json is not valid JSON.");
    expect(runImport).not.toHaveBeenCalled();
  });

  it("runs the import with the settings and logs the summary", async () => {
    const { handler, runImport, logger } = setup({ ...configured, BATCH_SIZE: "50" });
    await handler(timer(), context);
    expect(runImport).toHaveBeenCalledTimes(1);
    const [settings, deps] = runImport.mock.calls[0] ?? [];
    expect(settings).toMatchObject({ batchSize: 50, graph: { sourceId: "fin" } });
    expect(deps?.rules).toBe(loadRulesOnce());
    expect(logger.entries.at(-1)).toMatchObject({ level: "info", message: result.summary });
  });

  it("rethrows a failed import so the invocation shows as failed", async () => {
    const { handler } = setup(configured, { run: () => Promise.reject(new Error("The products feed returned invalid JSON.")) });
    await expect(handler(timer(), context)).rejects.toThrow("The products feed returned invalid JSON.");
  });

  it("warns when the timer is past due and still runs", async () => {
    const { handler, logger, runImport } = setup(configured);
    await handler(timer(true), context);
    expect(logger.entries[0]).toMatchObject({ level: "warn", message: "Financial products import timer is past due; running now" });
    expect(runImport).toHaveBeenCalledTimes(1);
  });

  it("compiles the rule files once per host", () => {
    expect(loadRulesOnce()).toBe(loadRulesOnce());
  });
});
