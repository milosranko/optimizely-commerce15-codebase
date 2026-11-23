import { describe, expect, it } from "vitest";
import { loadConfigJson } from "../src/config.js";
import { MappingRuleError, createDocumentCheck, createMappingEngine, mapProducts } from "../src/mapping/mappingEngine.js";
import { fakeLogger } from "./helpers.js";

const meta = loadConfigJson("mapping.meta.schema.json");
const engineFor = (fields: Record<string, unknown>, id = "productId") => createMappingEngine({ $id: id, fields }, meta);

describe("createMappingEngine", () => {
  it.each([
    ["a missing fields object", { $id: "productId" }],
    ["an unknown top-level key", { $id: "productId", fields: { "A$$String": "a" }, extra: 1 }],
    ["an empty expression", { $id: "productId", fields: { "A$$String": "" } }],
    ["a malformed field name", { $id: "productId", fields: { "Name$$": "name" } }],
    ["a node with both $object and $each", { $id: "productId", fields: { Bank: { $object: "bank", $each: "x", fields: { "A$$String": "a" } } } }],
  ])("rejects %s (meta schema)", (_name, rules) => {
    expect(() => createMappingEngine(rules, meta)).toThrow(/does not match mapping\.meta\.schema\.json/);
  });

  it("names the field whose expression does not compile", () => {
    expect(() => engineFor({ Bank: { $object: "bank", fields: { "BankName$$String": "$text(bankName, " } } }))
      .toThrow(/the expression for Bank\.BankName\$\$String does not compile \(JSONata S0\d+\)/);
  });
});

describe("mapping engine", () => {
  it("writes null for missing values and null nested objects, and [] for missing lists", async () => {
    const engine = engineFor({
      "A$$String": "missing",
      Bank: { $object: "bank", fields: { "Name$$String": "bankName" } },
      Rates: { $each: "rateDetails", item: { "R$$Float": "aerRate" } },
    });
    expect((await engine.map({ productId: "x", bank: null })).document).toStrictEqual({ "A$$String": null, Bank: null, Rates: [] });
  });

  it("keeps a one-element list as a list (JSONata unwraps single results)", async () => {
    const engine = engineFor({ Rates: { $each: "rateDetails[$ != null]", item: { "R$$Float": "aerRate" } } });
    const result = await engine.map({ productId: "x", rateDetails: [null, { aerRate: 0.05 }] });
    expect(result.document).toStrictEqual({ Rates: [{ "R$$Float": 0.05 }] });
  });

  it("caps lists with a range in the expression (mapping.json keeps at most 100 rates)", async () => {
    const rules = loadConfigJson("mapping.json");
    const rateDetails = Array.from({ length: 150 }, (_, i) => ({ aerRate: i / 1000 }));
    const result = await createMappingEngine(rules, meta).map({ productId: "2156ef09-3916-40fd-a43f-1abd16d426b8", name: "x", rateDetails });
    expect(result.document["RateDetails"]).toHaveLength(100);
  });

  it.each([
    ["an object", { "A$$String": "bank" }, /A\$\$String: must produce text, a number/],
    ["a list", { "A$$String": "tags" }, /A\$\$String: must produce text, a number/],
    ["a non-object for $object", { Tags: { $object: "tags", fields: { "A$$String": "a" } } }, /Tags: \$object must select an object/],
    ["a custom function used on the wrong type", { "A$$String": "$text(bank, 10)" }, /A\$\$String: \$text expects text/],
    ["a JSONata runtime error", { "A$$String": "$lowercase(tags)" }, /A\$\$String: evaluation failed \(JSONata T\d+\)/],
  ])("treats %s as a rule error", async (_name, fields, message) => {
    const item = { productId: "x", bank: { name: "Secret Bank" }, tags: ["Secret Tag", "b"] };
    const error = await engineFor(fields).map(item).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MappingRuleError);
    expect((error as Error).message).toMatch(message);
    expect((error as Error).message).not.toMatch(/Secret/);
  });

  it.each([["no value", "missing"], ["a number", "count"], ["empty text", "empty"]])("rejects an $id that is %s", async (_name, id) => {
    await expect(engineFor({ "A$$String": "productId" }, id).map({ productId: "x", count: 1, empty: "" }))
      .rejects.toThrow("config/mapping.json, $id: must produce non-empty text.");
  });

  it("records cleared values by output path, including list items", async () => {
    const engine = engineFor({
      "Currency$$String": "$currency(currency)",
      Rates: { $each: "rateDetails", item: { "R$$Float": "$rate(aerRate)" } },
    });
    const result = await engine.map({ productId: "x", currency: "EURO", rateDetails: [{ aerRate: 7 }, { aerRate: 0.1 }, { aerRate: -3 }] });
    expect(result.cleared).toEqual(["Currency$$String", "Rates[].R$$Float", "Rates[].R$$Float"]);
  });
});

describe("mapProducts", () => {
  it("aborts with a rule error when a mapped document breaks document.schema.json", async () => {
    // The real mapping with one broken rule that drops the name: every product would reach Graph without a name.
    const rules = structuredClone(loadConfigJson("mapping.json")) as { fields: Record<string, unknown> };
    rules.fields["Name$$String___searchable"] = "missingField";
    const engine = createMappingEngine(rules, meta);
    const logger = fakeLogger();
    const error = await mapProducts([{ productId: "2156EF09-3916-40FD-A43F-1ABD16D426B8" }], engine, createDocumentCheck(), logger)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MappingRuleError);
    expect((error as Error).message).toMatch(/product 2156ef09-3916-40fd-a43f-1abd16d426b8 does not match document\.schema\.json/);
    expect((error as Error).message).toMatch(/\/Name\$\$String___searchable \(type\)/);
    expect(logger.entries.at(-1)?.level).toBe("error");
  });
});
