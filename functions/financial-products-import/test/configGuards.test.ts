import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { loadConfigJson } from "../src/config.js";
import { createDocumentCheck, createMappingEngine } from "../src/mapping/mappingEngine.js";
import { compileSchema } from "../src/validation/validator.js";

/**
 * CI guards (ADR-010): a broken or inconsistent rule file fails `npm test`, so it never reaches production.
 * They read the real files in config/.
 */
type Fields = Record<string, string | { $object: string; fields: Fields } | { $each: string; item: Fields }>;
interface GraphProperty { type: string; searchable?: boolean; skip?: boolean }
interface GraphTypes {
  languages: string[];
  contentTypes: Record<string, { properties: Record<string, GraphProperty> }>;
  propertyTypes: Record<string, { properties: Record<string, GraphProperty> }>;
}
interface SchemaNode { properties?: Record<string, SchemaNode>; items?: SchemaNode; required?: string[]; $ref?: string }

const mapping = loadConfigJson("mapping.json") as { $id: string; fields: Fields };
const types = loadConfigJson("graph-types.json") as GraphTypes;
const documentSchema = loadConfigJson("document.schema.json") as SchemaNode;

/** Every Graph field the mapping writes, as "<path> -> <declared type key>", following graph-types.json. */
function mappedGraphFields(fields: Fields, typeName: string, parent: string, problems: string[]): string[] {
  const declared = (types.contentTypes[typeName] ?? types.propertyTypes[typeName])?.properties ?? {};
  const out: string[] = [];
  for (const [key, node] of Object.entries(fields)) {
    const path = parent ? `${parent}.${key}` : key;
    if (typeof node === "string") {
      const match = /^([A-Za-z][A-Za-z0-9_]*)\$\$([A-Za-z]+)(___searchable)?$/.exec(key);
      if (!match) { problems.push(`${path}: a value field needs a typed name such as Name$$String`); continue; }
      const [, name = "", type, searchable] = match;
      const property = declared[name];
      if (!property) problems.push(`${path}: ${typeName}.${name} is not declared in graph-types.json`);
      else if (property.type !== type) problems.push(`${path}: graph-types.json declares ${property.type}, mapping writes ${String(type)}`);
      else if (Boolean(property.searchable) !== Boolean(searchable)) problems.push(`${path}: searchable flag differs from graph-types.json`);
      out.push(`${typeName}.${name}`);
    } else {
      const property = declared[key];
      const isList = "$each" in node;
      const expected = property?.type.replace(/^\[(.*)\]$/, "$1");
      if (!property || !expected) { problems.push(`${path}: ${typeName}.${key} is not declared in graph-types.json`); continue; }
      if (isList !== property.type.startsWith("[")) problems.push(`${path}: list/object shape differs from graph-types.json (${property.type})`);
      out.push(`${typeName}.${key}`, ...mappedGraphFields(isList ? node.item : node.fields, expected, path, problems));
    }
  }
  return out;
}

function declaredGraphFields(): string[] {
  return [...Object.entries(types.contentTypes), ...Object.entries(types.propertyTypes)]
    .flatMap(([typeName, t]) => Object.keys(t.properties).map((p) => `${typeName}.${p}`));
}

/** Mapping keys and document.schema.json property names, as paths, in both directions. */
function mappingKeys(fields: Fields, parent = ""): string[] {
  return Object.entries(fields).flatMap(([key, node]) => {
    const path = parent ? `${parent}.${key}` : key;
    if (typeof node === "string") return [path];
    return [path, ...mappingKeys("$each" in node ? node.item : node.fields, "$each" in node ? `${path}[]` : path)];
  });
}

function schemaKeys(node: SchemaNode, parent = ""): string[] {
  return Object.entries(node.properties ?? {}).flatMap(([key, child]) => {
    const path = parent ? `${parent}.${key}` : key;
    const nested = child.items ? schemaKeys(child.items, `${path}[]`) : schemaKeys(child, path);
    return [path, ...nested];
  });
}

describe("rule files (CI guards)", () => {
  it("mapping.json matches its meta schema and every expression compiles", () => {
    expect(() => createMappingEngine()).not.toThrow();
  });

  it("document.schema.json and mapping.meta.schema.json are valid strict schemas", () => {
    expect(() => createDocumentCheck()).not.toThrow();
    expect(() => compileSchema(loadConfigJson("mapping.meta.schema.json"), "mapping.meta.schema.json")).not.toThrow();
  });

  it("every field the mapping writes is declared in graph-types.json with the same type", () => {
    const problems: string[] = [];
    mappedGraphFields(mapping.fields, "FinancialProduct", "", problems);
    expect(problems).toEqual([]);
  });

  it("every field declared in graph-types.json is written by the mapping", () => {
    const written = new Set(mappedGraphFields(mapping.fields, "FinancialProduct", "", []));
    expect(declaredGraphFields().filter((f) => !written.has(f))).toEqual([]);
  });

  it("document.schema.json covers exactly the mapping's fields and requires all of them", () => {
    expect(schemaKeys(documentSchema).sort()).toEqual(mappingKeys(mapping.fields).sort());
    expect([...(documentSchema.required ?? [])].sort()).toEqual(Object.keys(mapping.fields).sort());
  });

  it("graph-types.json equals the C# FinancialProductsGraphSchema.BuildTypesJson output", async () => {
    const csharp = JSON.parse(await readFile(new URL("./fixtures/graph-types.expected.json", import.meta.url), "utf8")) as unknown;
    expect(types).toStrictEqual(csharp);
  });

  it("the document schema rejects a renamed or extra field (it is the abort-before-purge guard)", () => {
    const check = createDocumentCheck();
    const base = {
      "ProductId$$String": "2156ef09-3916-40fd-a43f-1abd16d426b8", "Name$$String___searchable": "x", "ProductType$$String": null,
      "Currency$$String": null, "ProductStatus$$String": null, Bank: null, DepositRequirement: null, PeriodFeature: null,
      ProductAvailability: null, RateDetails: [],
    };
    expect(check(base)).toEqual({ valid: true });
    expect(check({ ...base, "Nmae$$String": "typo" }).valid).toBe(false);
    const missing: Record<string, unknown> = { ...base };
    Reflect.deleteProperty(missing, "Currency$$String");
    expect(check(missing).valid).toBe(false);
  });
});
