import type { MappedProduct } from "../mapping/mappingEngine.js";

/**
 * Graph wire format (same as the C# FinancialProductsGraphSchema): the PUT /types body and the NDJSON documents.
 * The system fields are added here, not in mapping.json, because Graph needs them on every document.
 */

const EVERYONE_READ = "r:Everyone:Read";
const PUBLISHED = "Published";

export interface GraphTypes {
  readonly contentTypes: Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

/** config/graph-types.json with `languages` set from GRAPH_LANGUAGE. */
export function buildTypesBody(types: GraphTypes, language: string): string {
  return JSON.stringify({ ...types, languages: [language] });
}

/** The single content type declared in graph-types.json (its name is the GraphQL type and __typename). */
export function contentTypeName(types: GraphTypes): string {
  const names = Object.keys(types.contentTypes);
  const [name] = names;
  if (names.length !== 1 || name === undefined) {
    throw new Error(`config/graph-types.json must declare exactly one content type (found ${String(names.length)}).`);
  }
  return name;
}

/** One `index` action line and one document line per product, each ending in "\n". */
export function buildNdjson(products: readonly MappedProduct[], typeName: string, language: string): string {
  let body = "";
  for (const product of products) {
    body += JSON.stringify({ index: { _id: product.id, language_routing: language } }) + "\n";
    body += JSON.stringify({
      __typename: typeName,
      // Array form: as a string Graph stores the document but hides it from SingleKey queries (ADR-009).
      _rbac: [EVERYONE_READ],
      _metadata: { key: metadataKey(product.id), locale: language, status: PUBLISHED, types: [typeName] },
      "Status$$String": PUBLISHED,
      "ContentType$$String": [typeName],
      Language: { "Name$$String": language },
      ...product.document,
    }) + "\n";
  }
  return body;
}

/** The document id as a GUID without hyphens (.NET "N" format), as the C# writer sends it. */
function metadataKey(id: string): string {
  const key = id.replaceAll("-", "");
  if (!/^[0-9a-f]{32}$/.test(key)) throw new Error(`Document id ${id} is not a lower-case GUID.`);
  return key;
}
