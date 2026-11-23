import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { createDocumentCheck, createMappingEngine, mapProducts } from "../src/mapping/mappingEngine.js";
import { createFeedValidator, partitionItems } from "../src/validation/validator.js";
import { SAMPLE_FEED_PATH, fakeLogger } from "./helpers.js";

/**
 * Parity with the C# implementation (local CMS job). The *.expected.ndjson fixtures were produced by the real
 * C# FinancialProductMapper + FinancialProductsGraphSchema.BuildNdjson (devlog Session 6, C3). If mapping.json
 * changes on purpose, change the C# mapper too and regenerate the fixtures (ADR-010).
 */
const fixture = (name: string): URL => new URL(`./fixtures/${name}`, import.meta.url);
// System fields are added by the NDJSON writer (C4), not by mapping.json.
const SYSTEM_FIELDS = ["__typename", "_rbac", "_metadata", "Status$$String", "ContentType$$String", "Language"];

async function expectedFromCSharp(name: string): Promise<{ id: string; document: Record<string, unknown> }[]> {
  const lines = (await readFile(fixture(name), "utf8")).split("\n").filter((l) => l !== "");
  const result: { id: string; document: Record<string, unknown> }[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const action = JSON.parse(lines[i] ?? "") as { index: { _id: string } };
    const document = JSON.parse(lines[i + 1] ?? "") as Record<string, unknown>;
    for (const field of SYSTEM_FIELDS) Reflect.deleteProperty(document, field);
    result.push({ id: action.index._id, document });
  }
  return result;
}

async function runPipeline(feedUrl: URL) {
  const root = JSON.parse(await readFile(feedUrl, "utf8")) as unknown;
  const items = Array.isArray(root) ? root : (root as { content: unknown[] }).content;
  const logger = fakeLogger();
  const { valid, invalid } = partitionItems(items, createFeedValidator(), logger);
  const mapped = await mapProducts(valid, createMappingEngine(), createDocumentCheck(), logger);
  return { invalid, mapped, logger };
}

describe("mapping parity with the C# mapper", () => {
  it.each([
    // [feed, C# expected output, C# skipped, C# fields cleared]
    ["repo sample feed", SAMPLE_FEED_PATH, "sample.expected.ndjson", 1, 1],
    ["live-shaped envelope fixture", fixture("feed-envelope.json"), "feed-envelope.expected.ndjson", 0, 0],
    ["edge cases (trim, case, URLs, time zones, ranges, limits)", fixture("edge-cases.json"), "edge-cases.expected.ndjson", 0, 10],
  ] as const)("%s", async (_name, feed, expectedFile, skipped, cleared) => {
    const expected = await expectedFromCSharp(expectedFile);
    const { invalid, mapped } = await runPipeline(feed);

    expect(invalid).toBe(skipped);
    expect(mapped.cleared).toBe(cleared);
    expect(mapped.products.map((p) => p.id)).toEqual(expected.map((e) => e.id));
    mapped.products.forEach((product, i) => {
      expect(product.document).toStrictEqual(expected[i]?.document);
      // Same field order as C#, so the NDJSON can match byte for byte in C4.
      expect(JSON.stringify(product.document)).toBe(JSON.stringify(expected[i]?.document));
    });
  });

  it("clears the javascript: logo of the sample's withdrawn product and logs the field, not the value", async () => {
    const { mapped, logger } = await runPipeline(SAMPLE_FEED_PATH);
    const withdrawn = mapped.products.find((p) => p.id === "c41e7f88-2d6b-4a09-b3f5-6a8e9d0c1b27");
    expect(withdrawn?.cleared).toEqual(["Bank.LogoUrl$$String"]);
    expect(logger.entries.find((e) => e.level === "warn" && e.props?.["productId"] === withdrawn?.id)?.props)
      .toMatchObject({ count: 1, fields: "Bank.LogoUrl$$String" });
    expect(logger.text()).not.toContain("javascript:");
  });

  it("reports each edge-case clear by output path (10, as the C# mapper counts)", async () => {
    const { mapped } = await runPipeline(fixture("edge-cases.json"));
    expect(mapped.products.map((p) => p.cleared)).toEqual([
      ["DepositRequirement.Min$$Float", "PeriodFeature.NoticePeriod$$Int", "ProductAvailability.AvailableUntil$$DateTime",
        "RateDetails[].AerRate$$Float", "RateDetails[].StartDate$$DateTime"],
      ["Currency$$String", "Bank.LogoUrl$$String", "ProductAvailability.AvailableUntil$$DateTime"],
      [],
      ["Bank.LogoUrl$$String"],
      ["Bank.LogoUrl$$String"],
    ]);
  });
});
