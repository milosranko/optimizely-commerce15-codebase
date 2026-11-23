/**
 * The only mapping rules written in code (ADR-010): value cleaning that JSONata cannot express safely.
 * Each one matches the C# FinancialProductMapper. A bad value becomes null and is reported through `cleared()`,
 * so the product is kept. A value of the wrong type means a broken rule in mapping.json (the feed schema already
 * checked types), so it throws a MappingRuleError and the run is aborted before Graph is touched.
 */

export class MappingRuleError extends Error {
  override readonly name = "MappingRuleError";
}

export type Cleared = () => null;
export type MappingFunction = (...args: unknown[]) => unknown;

const MAX_URL_LENGTH = 2048;
const MAX_CODE_LENGTH = 50;
const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,7}))?(Z|[+-]\d{2}:\d{2})?)?$/;

export function createMappingFunctions(cleared: Cleared): Readonly<Record<string, MappingFunction>> {
  return {
    /** Trimmed text cut to `max` UTF-16 units; blank → null (not counted). */
    text: (value, max) => text(value, positiveInt(max, "$text")),
    /** Trimmed, cut to 50, upper case (invariant: characters that grow when upper-cased, like ß, stay). */
    code: (value) => code(value),
    /** ISO-style code of three letters A-Z after code(); anything else is cleared. */
    currency: (value) => {
      const result = code(value);
      return result === null || /^[A-Z]{3}$/.test(result) ? result : cleared();
    },
    /** Absolute http(s) URL, normalised; anything else (javascript:, ftp:, relative, > 2048) is cleared. */
    httpUrl: (value) => {
      const trimmed = optionalString(value, "$httpUrl")?.trim();
      if (!trimmed) return null;
      if (trimmed.length > MAX_URL_LENGTH || !URL.canParse(trimmed)) return cleared();
      const url = new URL(trimmed);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : cleared();
    },
    /** Amount ≥ 0. */
    amount: (value) => inRange(value, "$amount", 0, Infinity, cleared),
    /** Rate as a fraction in [-1, 1] (0.05 = 5 %). */
    rate: (value) => inRange(value, "$rate", -1, 1, cleared),
    /** Period in whole units ≥ 0. */
    period: (value) => {
      const n = inRange(value, "$period", 0, Infinity, cleared);
      if (n !== null && !Number.isInteger(n)) throw new MappingRuleError("$period expects a whole number.");
      return n;
    },
    /** yyyy-MM-dd or yyyy-MM-ddTHH:mm:ss[.fffffff][Z|±hh:mm] (no zone = UTC) → UTC, .NET "FFFFFFF" style. */
    utcDate: (value) => {
      const trimmed = optionalString(value, "$utcDate")?.trim();
      if (!trimmed) return null;
      return utcDate(trimmed) ?? cleared();
    },
  };
}

function text(value: unknown, max: number): string | null {
  const trimmed = optionalString(value, "$text")?.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function code(value: unknown): string | null {
  const result = text(value, MAX_CODE_LENGTH);
  if (result === null) return null;
  return Array.from(result, (c) => {
    const upper = c.toUpperCase();
    return upper.length === c.length ? upper : c;
  }).join("");
}

function optionalString(value: unknown, fn: string): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "string") throw new MappingRuleError(`${fn} expects text.`);
  return value;
}

function inRange(value: unknown, fn: string, min: number, max: number, cleared: Cleared): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new MappingRuleError(`${fn} expects a number.`);
  return value >= min && value <= max ? value : cleared();
}

function positiveInt(value: unknown, fn: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new MappingRuleError(`${fn} expects a maximum length of 1 or more.`);
  }
  return value;
}

/** Exported for tests. Returns undefined for anything .NET's ParseExact would reject. */
export function utcDate(value: string): string | undefined {
  const m = DATE.exec(value);
  if (!m) return undefined;
  const [, y, mo, d, h = "00", mi = "00", s = "00", fraction = "", zone = "Z"] = m;
  const [year, month, day, hour, minute, second] = [y, mo, d, h, mi, s].map(Number) as [number, number, number, number, number, number];
  // .NET accepts 24:00:00 (with no fraction) as midnight at the end of the day; setUTCHours rolls it over the same way.
  const endOfDay = hour === 24 && minute === 0 && second === 0 && /^0*$/.test(fraction);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month) || (hour > 23 && !endOfDay) || minute > 59 || second > 59) {
    return undefined;
  }

  let offsetMinutes = 0;
  if (zone !== "Z") {
    const [oh, om] = zone.slice(1).split(":").map(Number) as [number, number];
    if (om > 59 || oh * 60 + om > 14 * 60) return undefined;
    offsetMinutes = (zone.startsWith("-") ? -1 : 1) * (oh * 60 + om);
  }

  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute - offsetMinutes, second, 0);
  const utcYear = date.getUTCFullYear();
  if (year < 1 || utcYear < 1 || utcYear > 9999) return undefined;

  // The offset is whole minutes, so the fraction of a second is unchanged; keep all 7 digits, trim zeros.
  const trimmedFraction = fraction.replace(/0+$/, "");
  const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
  return `${pad(utcYear, 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}${trimmedFraction ? `.${trimmedFraction}` : ""}Z`;
}

function daysInMonth(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}
