import { mkdtempSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { loadConfigJson } from "../src/config.js";
import { createFeedValidator, partitionItems, type ItemValidation } from "../src/validation/validator.js";
import { SAMPLE_FEED_PATH, fakeLogger } from "./helpers.js";

const ENVELOPE_FIXTURE = new URL("./fixtures/feed-envelope.json", import.meta.url);
const validator = createFeedValidator();

const readJson = async (url: URL): Promise<unknown> => JSON.parse(await readFile(url, "utf8")) as unknown;
const product = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  productId: "2156ef09-3916-40fd-a43f-1abd16d426b8",
  name: "1 Year Fixed Term Deposit",
  ...overrides,
});
const errorsOf = (result: ItemValidation): string[] => (result.valid ? [] : result.errors.map((e) => `${e.path} ${e.keyword}`));

describe("feed.schema.json: whole feed", () => {
  it("accepts the repo sample feed (array root)", async () => {
    expect(validator.validateFeed(await readJson(SAMPLE_FEED_PATH))).toEqual({ valid: true });
  });

  it("accepts the live-shaped envelope fixture { content, totalSize }", async () => {
    expect(validator.validateFeed(await readJson(ENVELOPE_FIXTURE))).toEqual({ valid: true });
  });

  it.each([
    ["items", { items: [] }],
    ["products", { products: [], totalSize: 0 }],
    ["data", { data: [] }],
  ])("accepts a { %s: [...] } envelope", (_name, root) => {
    expect(validator.validateFeed(root).valid).toBe(true);
  });

  it.each([
    ["a string", "products"],
    ["a number", 42],
    ["null", null],
    ["an object without a list", { results: [] }],
    ["a list property that is not an array", { content: "x" }],
    ["a negative totalSize", { content: [], totalSize: -1 }],
    ["a fractional totalSize", { content: [], totalSize: 1.5 }],
  ])("rejects %s", (_name, root) => {
    expect(validator.validateFeed(root).valid).toBe(false);
  });
});

describe("feed.schema.json: one product", () => {
  it("keeps 3 of the 4 sample items and skips the invalid id (parity with the C# mapper)", async () => {
    const items = await readJson(SAMPLE_FEED_PATH) as unknown[];
    const logger = fakeLogger();
    const { valid, invalid } = partitionItems(items, validator, logger);
    expect(valid).toHaveLength(3);
    expect(invalid).toBe(1);
    // The withdrawn product with a javascript: logo is kept: the mapping clears the logo, not the schema.
    expect(valid.map((i) => (i as { productId: string }).productId)).toContain("c41e7f88-2d6b-4a09-b3f5-6a8e9d0c1b27");
    expect(logger.entries).toEqual([{
      level: "warn",
      message: "Skipping invalid financial product",
      props: { index: 3, productId: undefined, errors: "/productId (pattern)", moreErrors: undefined },
    }]);
  });

  it("keeps every product of the envelope fixture, including unknown fields and an upper-case GUID", async () => {
    const { content } = await readJson(ENVELOPE_FIXTURE) as { content: unknown[] };
    expect(partitionItems(content, validator, fakeLogger())).toEqual({ valid: content, invalid: 0 });
  });

  it.each([
    ["missing productId", { productId: undefined }, "/productId required"],
    ["numeric productId", { productId: 123 }, "/productId type"],
    ["GUID in braces", { productId: "{2156ef09-3916-40fd-a43f-1abd16d426b8}" }, "/productId pattern"],
    ["GUID without hyphens", { productId: "2156ef09391640fda43f1abd16d426b8" }, "/productId pattern"],
    ["missing name", { name: undefined }, "/name required"],
    ["blank name", { name: "   " }, "/name pattern"],
    ["numeric name", { name: 7 }, "/name type"],
    ["bank as text", { bank: "Castle Trust" }, "/bank type"],
    ["amount as text", { depositRequirement: { min: "1000" } }, "/depositRequirement/min type"],
    ["fractional notice period", { periodFeature: { noticePeriod: 12.5 } }, "/periodFeature/noticePeriod type"],
    ["rateDetails as an object", { rateDetails: { aerRate: 0.05 } }, "/rateDetails type"],
    ["rate as text", { rateDetails: [{ aerRate: "5%" }] }, "/rateDetails/0/aerRate type"],
    ["rate entry as a number", { rateDetails: [0.05] }, "/rateDetails/0 type"],
    ["date as a number", { productAvailability: { availableFrom: 20250101 } }, "/productAvailability/availableFrom type"],
  ])("skips an item with %s", (_name, overrides, expected) => {
    const item = JSON.parse(JSON.stringify(product(overrides))) as unknown;
    expect(errorsOf(validator.validateItem(item))).toContain(expected);
  });

  it.each([null, [], "product", 1])("skips a non-object item (%j)", (item) => {
    expect(errorsOf(validator.validateItem(item))).toEqual(["/ type"]);
  });

  it.each([
    ["lower-case currency", { currency: "gbp" }],
    ["a non-ISO currency", { currency: "EURO" }],
    ["a javascript: logo", { bank: { bankName: "X", logoUrl: "javascript:alert(1)" } }],
    ["a negative amount", { depositRequirement: { min: -5, max: null } }],
    ["a rate above 1", { rateDetails: [{ aerRate: 5, grossRate: 4.9 }] }],
    ["an unparseable date", { productAvailability: { availableFrom: "31/12/2025" } }],
    ["null nested objects", { bank: null, depositRequirement: null, periodFeature: null, productAvailability: null, rateDetails: null }],
    ["a null rate entry", { rateDetails: [null, { aerRate: 0.05 }] }],
    ["150 rates", { rateDetails: Array.from({ length: 150 }, () => ({ aerRate: 0.01 })) }],
    ["unknown fields", { exoticType: "NONE", productLiterature: { infoUrl: 1 }, extra: [1, 2] }],
  ])("keeps an item with %s (the mapping clears or trims the value)", (_name, overrides) => {
    expect(validator.validateItem(product(overrides))).toEqual({ valid: true });
  });

  it("never logs values from a skipped item", () => {
    const logger = fakeLogger();
    partitionItems([product({ productId: "{secret-id}", name: 99, currency: "Confidential Plc" })], validator, logger);
    const text = logger.text();
    expect(text).toContain("/productId (pattern)");
    expect(text).not.toContain("secret-id");
    expect(text).not.toContain("Confidential");
  });

  it("logs a well-formed productId in lower case and caps the listed errors", () => {
    const logger = fakeLogger();
    const broken = product({
      productId: "2156EF09-3916-40FD-A43F-1ABD16D426B8",
      name: 1, productType: 1, productStatus: 1, currency: 1, bank: 1, depositRequirement: 1, periodFeature: 1,
    });
    partitionItems([broken], validator, logger);
    expect(logger.entries[0]?.props).toMatchObject({ productId: "2156ef09-3916-40fd-a43f-1abd16d426b8", moreErrors: 2 });
  });
});

describe("createFeedValidator", () => {
  it("rejects a schema without $defs/product", () => {
    expect(() => createFeedValidator({ $id: "urn:test:no-product", type: "array" })).toThrow(/not a valid schema/);
  });

  it("rejects an unknown keyword (strict mode catches typos in the rule file)", () => {
    expect(() => createFeedValidator({ $id: "urn:test:typo", type: "array", $defs: { product: { type: "object", requird: ["x"] } } }))
      .toThrow(/not a valid schema/);
  });

  it("rejects a non-object schema", () => {
    expect(() => createFeedValidator([])).toThrow(/must contain a JSON Schema object/);
  });
});

describe("loadConfigJson", () => {
  const dir = mkdtempSync(join(tmpdir(), "fpi-config-"));
  const dirUrl = pathToFileURL(`${dir}/`);

  it("names a missing rule file", () => {
    expect(() => loadConfigJson("feed.schema.json", dirUrl)).toThrow("Rule file config/feed.schema.json could not be read; check the deployment package.");
  });

  it("names a rule file with broken JSON", () => {
    writeFileSync(join(dir, "feed.schema.json"), "{ not json");
    expect(() => loadConfigJson("feed.schema.json", dirUrl)).toThrow("Rule file config/feed.schema.json is not valid JSON.");
  });
});
