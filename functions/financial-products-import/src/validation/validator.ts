import { Ajv2020, type AnySchemaObject, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import { loadConfigJson } from "../config.js";
import type { Logger } from "../logging.js";

/** One schema violation. Paths and keywords only: never the offending value. */
export interface ItemError {
  readonly path: string;
  readonly keyword: string;
}

export type ItemValidation = { readonly valid: true } | { readonly valid: false; readonly errors: readonly ItemError[] };

export interface FeedValidator {
  /** The whole feed document (envelope or array). Item contents are checked separately by validateItem. */
  validateFeed(root: unknown): ItemValidation;
  validateItem(item: unknown): ItemValidation;
}

export interface PartitionResult {
  readonly valid: readonly unknown[];
  readonly invalid: number;
}

const MAX_LOGGED_ERRORS = 5;
const GUID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

export type SchemaCheck = (value: unknown) => ItemValidation;

/** Compiles config/feed.schema.json (or the given schema) once; reuse the result for every run on the host. */
export function createFeedValidator(schema: unknown = loadConfigJson("feed.schema.json")): FeedValidator {
  const schemaObject = asSchemaObject(schema, "feed.schema.json");
  const ajv = newAjv();
  let feed: ValidateFunction;
  let item: ValidateFunction;
  try {
    feed = ajv.compile(schemaObject);
    const id = schemaObject.$id;
    item = ajv.getSchema(`${typeof id === "string" ? id : ""}#/$defs/product`)
      ?? (() => { throw new Error("config/feed.schema.json has no $defs/product."); })();
  } catch (error) {
    throw new Error("config/feed.schema.json is not a valid schema.", { cause: error });
  }
  return { validateFeed: (root) => run(feed, root), validateItem: (value) => run(item, value) };
}

/** Compiles any rule-file schema (strict, all errors). `file` names the rule file in error messages. */
export function compileSchema(schema: unknown, file: string): SchemaCheck {
  const schemaObject = asSchemaObject(schema, file);
  let validate: ValidateFunction;
  try {
    validate = newAjv().compile(schemaObject);
  } catch (error) {
    throw new Error(`config/${file} is not a valid schema.`, { cause: error });
  }
  return (value) => run(validate, value);
}

/** "path (keyword), …" for messages and logs; never values. */
export function describeErrors(errors: readonly ItemError[], max = MAX_LOGGED_ERRORS): string {
  const unique = uniqueErrors(errors);
  const listed = unique.slice(0, max).map((e) => `${e.path} (${e.keyword})`).join(", ");
  return unique.length > max ? `${listed}, +${String(unique.length - max)} more` : listed;
}

function newAjv(): Ajv2020 {
  return new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
}

function asSchemaObject(schema: unknown, file: string): AnySchemaObject {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) {
    throw new Error(`config/${file} must contain a JSON Schema object.`);
  }
  return schema;
}

function run(validate: ValidateFunction, value: unknown): ItemValidation {
  if (validate(value)) return { valid: true };
  return { valid: false, errors: (validate.errors ?? []).map(toItemError) };
}

function toItemError(error: ErrorObject): ItemError {
  // For "required" the missing property is in params, not in the instance path.
  const missing = error.keyword === "required" ? (error.params as { missingProperty?: unknown }).missingProperty : undefined;
  const path = typeof missing === "string" ? `${error.instancePath}/${missing}` : error.instancePath;
  return { path: path === "" ? "/" : path, keyword: error.keyword };
}

/**
 * Keeps the items that match the product schema and logs one WARN per skipped item:
 * its productId only when it is a well-formed GUID (otherwise its index), plus the failing paths.
 */
export function partitionItems(items: readonly unknown[], validator: FeedValidator, logger: Logger): PartitionResult {
  const valid: unknown[] = [];
  let invalid = 0;
  items.forEach((item, index) => {
    const result = validator.validateItem(item);
    if (result.valid) {
      valid.push(item);
      return;
    }
    invalid++;
    const errors = uniqueErrors(result.errors);
    logger.warn("Skipping invalid financial product", {
      index,
      productId: safeProductId(item),
      errors: describeErrors(errors.slice(0, MAX_LOGGED_ERRORS)),
      moreErrors: errors.length > MAX_LOGGED_ERRORS ? errors.length - MAX_LOGGED_ERRORS : undefined,
    });
  });
  return { valid, invalid };
}

function uniqueErrors(errors: readonly ItemError[]): ItemError[] {
  const seen = new Set<string>();
  return errors.filter((e) => {
    const key = `${e.path}|${e.keyword}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function safeProductId(item: unknown): string | undefined {
  if (typeof item !== "object" || item === null) return undefined;
  const id = (item as Record<string, unknown>)["productId"];
  return typeof id === "string" && GUID.test(id) ? id.toLowerCase() : undefined;
}
