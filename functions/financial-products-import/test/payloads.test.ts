import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { loadConfigJson } from "../src/config.js";
import { buildNdjson, buildTypesBody, contentTypeName, type GraphTypes } from "../src/graph/payloads.js";
import { createDocumentCheck, createMappingEngine, mapProducts } from "../src/mapping/mappingEngine.js";
import { createFeedValidator, partitionItems } from "../src/validation/validator.js";
import { SAMPLE_FEED_PATH, fakeLogger } from "./helpers.js";

const fixture = (name: string): URL => new URL(`./fixtures/${name}`, import.meta.url);
const types = loadConfigJson("graph-types.json") as GraphTypes;

async function mapFeed(feedUrl: URL) {
  const root = JSON.parse(await readFile(feedUrl, "utf8")) as unknown;
  const items = Array.isArray(root) ? root : (root as { content: unknown[] }).content;
  const logger = fakeLogger();
  const { valid } = partitionItems(items, createFeedValidator(), logger);
  return (await mapProducts(valid, createMappingEngine(), createDocumentCheck(), logger)).products;
}

describe("buildNdjson", () => {
  it.each([
    ["repo sample feed", SAMPLE_FEED_PATH, "sample.expected.ndjson"],
    ["live-shaped envelope fixture", fixture("feed-envelope.json"), "feed-envelope.expected.ndjson"],
    ["edge cases", fixture("edge-cases.json"), "edge-cases.expected.ndjson"],
  ] as const)("matches the C# BuildNdjson output line by line, same values and field order (%s)", async (_name, feed, expected) => {
    const ndjson = buildNdjson(await mapFeed(feed), contentTypeName(types), "en");
    // .NET's Utf8JsonWriter escapes non-ASCII and HTML-sensitive characters (ß as ß, & as &);
    // JSON.stringify does not. Same JSON value for Graph, so compare C# lines re-serialised without escapes.
    const lines = (text: string): string[] => text.split("\n").filter((l) => l !== "");
    const csharp = lines(await readFile(fixture(expected), "utf8"));
    expect(lines(ndjson)).toEqual(csharp.map((l) => JSON.stringify(JSON.parse(l))));
    expect(ndjson.endsWith("\n")).toBe(true);
  });

  it.each([
    ["repo sample feed", SAMPLE_FEED_PATH, "sample.expected.ndjson"],
    ["live-shaped envelope fixture", fixture("feed-envelope.json"), "feed-envelope.expected.ndjson"],
  ] as const)("is byte-identical to the C# output when no character needs escaping (%s)", async (_name, feed, expected) => {
    expect(buildNdjson(await mapFeed(feed), contentTypeName(types), "en")).toBe(await readFile(fixture(expected), "utf8"));
  });

  it("writes the language into the action line, _metadata and Language", async () => {
    const [first] = await mapFeed(SAMPLE_FEED_PATH);
    if (!first) throw new Error("sample has products");
    const [action, document] = buildNdjson([first], "FinancialProduct", "fr").trimEnd().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(action).toEqual({ index: { _id: first.id, language_routing: "fr" } });
    expect(document).toMatchObject({
      __typename: "FinancialProduct",
      _rbac: ["r:Everyone:Read"],
      _metadata: { key: first.id.replaceAll("-", ""), locale: "fr", status: "Published", types: ["FinancialProduct"] },
      Language: { "Name$$String": "fr" },
    });
  });

  it("writes nothing for no products", () => {
    expect(buildNdjson([], "FinancialProduct", "en")).toBe("");
  });

  it("refuses an id that is not a lower-case GUID", () => {
    expect(() => buildNdjson([{ id: "ABC", document: {}, cleared: [] }], "FinancialProduct", "en")).toThrow(/not a lower-case GUID/);
  });
});

describe("types body", () => {
  it("equals the C# BuildTypesJson output for 'en'", async () => {
    const csharp = JSON.parse(await readFile(fixture("graph-types.expected.json"), "utf8")) as unknown;
    expect(JSON.parse(buildTypesBody(types, "en"))).toStrictEqual(csharp);
  });

  it("takes the language from settings", () => {
    expect((JSON.parse(buildTypesBody(types, "en-gb")) as { languages: string[] }).languages).toEqual(["en-gb"]);
  });

  it("names the single content type", () => {
    expect(contentTypeName(types)).toBe("FinancialProduct");
    expect(() => contentTypeName({ contentTypes: {} })).toThrow(/exactly one content type \(found 0\)/);
    expect(() => contentTypeName({ contentTypes: { A: {}, B: {} } })).toThrow(/exactly one content type \(found 2\)/);
  });
});
