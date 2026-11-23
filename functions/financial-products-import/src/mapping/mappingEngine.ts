import jsonata from "jsonata";
import { loadConfigJson } from "../config.js";
import type { Logger } from "../logging.js";
import { compileSchema, describeErrors, type SchemaCheck } from "../validation/validator.js";
import { MappingRuleError, createMappingFunctions } from "./functions.js";

export { MappingRuleError } from "./functions.js";

type Fields = Readonly<Record<string, RuleNode>>;
type RuleNode = string | { readonly $object: string; readonly fields: Fields } | { readonly $each: string; readonly item: Fields };
interface MappingRules { readonly $id: string; readonly fields: Fields }

type Compiled =
  | { readonly kind: "value"; readonly key: string; readonly path: string; readonly expr: jsonata.Expression }
  | { readonly kind: "object"; readonly key: string; readonly path: string; readonly expr: jsonata.Expression; readonly fields: readonly Compiled[] }
  | { readonly kind: "list"; readonly key: string; readonly path: string; readonly expr: jsonata.Expression; readonly item: readonly Compiled[] };

export type GraphDocument = Record<string, unknown>;

export interface MappedProduct {
  readonly id: string;
  readonly document: GraphDocument;
  /** Output paths whose source value was invalid and was written as null. */
  readonly cleared: readonly string[];
}

export interface MappingEngine {
  map(item: unknown): Promise<MappedProduct>;
}

export interface MapProductsResult {
  readonly products: readonly MappedProduct[];
  readonly cleared: number;
}

/** Checks mapping.json against its meta schema and compiles every expression once (a broken rule fails here). */
export function createMappingEngine(
  rules: unknown = loadConfigJson("mapping.json"),
  metaSchema: unknown = loadConfigJson("mapping.meta.schema.json"),
): MappingEngine {
  const structure = compileSchema(metaSchema, "mapping.meta.schema.json")(rules);
  if (!structure.valid) {
    throw new MappingRuleError(`config/mapping.json does not match mapping.meta.schema.json: ${describeErrors(structure.errors)}`);
  }
  const typed = rules as MappingRules;
  const id = compile(typed.$id, "$id");
  const fields = compileFields(typed.fields, "");
  return { map: (item) => mapItem(item, id, fields) };
}

/**
 * Maps every (schema-valid) item and checks each result against document.schema.json.
 * A document that breaks it means mapping.json is wrong, so this throws and nothing is written to Graph.
 */
export async function mapProducts(
  items: readonly unknown[],
  engine: MappingEngine,
  checkDocument: SchemaCheck,
  logger: Logger,
): Promise<MapProductsResult> {
  const products: MappedProduct[] = [];
  let cleared = 0;
  for (const item of items) {
    const product = await engine.map(item);
    const check = checkDocument(product.document);
    if (!check.valid) {
      logger.error("Mapped document breaks document.schema.json; check config/mapping.json", {
        productId: product.id, errors: describeErrors(check.errors),
      });
      throw new MappingRuleError(
        `The mapped document for product ${product.id} does not match document.schema.json (${describeErrors(check.errors)}). Check config/mapping.json.`,
      );
    }
    if (product.cleared.length > 0) {
      cleared += product.cleared.length;
      logger.warn("Financial product: invalid field values set to null", {
        productId: product.id, count: product.cleared.length, fields: [...new Set(product.cleared)].sort().join(", "),
      });
    }
    products.push(product);
  }
  return { products, cleared };
}

export function createDocumentCheck(schema: unknown = loadConfigJson("document.schema.json")): SchemaCheck {
  return compileSchema(schema, "document.schema.json");
}

function compileFields(fields: Fields, parent: string): Compiled[] {
  return Object.entries(fields).map(([key, node]): Compiled => {
    const path = parent === "" ? key : `${parent}.${key}`;
    if (typeof node === "string") return { kind: "value", key, path, expr: compile(node, path) };
    if ("$object" in node) return { kind: "object", key, path, expr: compile(node.$object, path), fields: compileFields(node.fields, path) };
    return { kind: "list", key, path, expr: compile(node.$each, path), item: compileFields(node.item, `${path}[]`) };
  });
}

function compile(source: string, path: string): jsonata.Expression {
  try {
    return jsonata(source);
  } catch (error) {
    throw new MappingRuleError(`config/mapping.json: the expression for ${path} does not compile (${jsonataCode(error)}).`, { cause: error });
  }
}

async function mapItem(item: unknown, idExpr: jsonata.Expression, fields: readonly Compiled[]): Promise<MappedProduct> {
  const cleared: string[] = [];
  let currentPath = "";
  const bindings = createMappingFunctions(() => {
    cleared.push(currentPath);
    return null;
  });

  const evaluate = async (expr: jsonata.Expression, input: unknown, path: string): Promise<unknown> => {
    currentPath = path;
    try {
      return (await expr.evaluate(input, bindings)) as unknown;
    } catch (error) {
      if (error instanceof MappingRuleError) throw new MappingRuleError(`config/mapping.json, ${path}: ${error.message}`, { cause: error });
      // JSONata messages can quote feed values, so only the error code is reported.
      throw new MappingRuleError(`config/mapping.json, ${path}: evaluation failed (${jsonataCode(error)}).`, { cause: error });
    }
  };

  const build = async (nodes: readonly Compiled[], input: unknown): Promise<GraphDocument> => {
    const document: GraphDocument = {};
    for (const node of nodes) {
      const value = await evaluate(node.expr, input, node.path);
      if (node.kind === "value") {
        document[node.key] = scalar(value, node.path);
      } else if (node.kind === "object") {
        if (value === null || value === undefined) document[node.key] = null;
        else if (isPlainObject(value)) document[node.key] = await build(node.fields, value);
        else throw new MappingRuleError(`config/mapping.json, ${node.path}: $object must select an object.`);
      } else {
        const list: GraphDocument[] = [];
        for (const element of asList(value)) list.push(await build(node.item, element));
        document[node.key] = list;
      }
    }
    return document;
  };

  const id = await evaluate(idExpr, item, "$id");
  if (typeof id !== "string" || id === "") throw new MappingRuleError("config/mapping.json, $id: must produce non-empty text.");
  const document = await build(fields, item);
  return { id, document, cleared };
}

function scalar(value: unknown, path: string): string | number | boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  throw new MappingRuleError(`config/mapping.json, ${path}: must produce text, a number, true/false or nothing.`);
}

/** JSONata unwraps one-element results; a list field always gets an array. */
function asList(value: unknown): readonly unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonataCode(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? `JSONata ${code}` : "unknown error";
}
