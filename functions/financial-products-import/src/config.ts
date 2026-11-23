import { readFileSync } from "node:fs";

/**
 * Rule files live in `config/` next to `src/` and `dist/`, and are deployed with the app (ADR-010).
 * This module sits at src/config.ts or dist/config.ts, so `../config/` resolves to the same folder in both.
 */
export const CONFIG_DIR = new URL("../config/", import.meta.url);

export type ConfigFile =
  | "feed.schema.json"
  | "mapping.json"
  | "mapping.meta.schema.json"
  | "document.schema.json"
  | "graph-types.json";

/** Reads one rule file. A missing or broken file is a deployment error, so it throws with the file name. */
export function loadConfigJson(file: ConfigFile, dir: URL = CONFIG_DIR): unknown {
  const url = new URL(file, dir);
  let text: string;
  try {
    text = readFileSync(url, "utf8");
  } catch (error) {
    throw new Error(`Rule file config/${file} could not be read; check the deployment package.`, { cause: error });
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`Rule file config/${file} is not valid JSON.`, { cause: error });
  }
}
