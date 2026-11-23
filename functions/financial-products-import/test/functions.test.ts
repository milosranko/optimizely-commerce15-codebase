import { describe, expect, it, vi } from "vitest";
import { MappingRuleError, createMappingFunctions, utcDate } from "../src/mapping/functions.js";

function setup() {
  const cleared = vi.fn(() => null);
  return { cleared, fn: createMappingFunctions(cleared) };
}

const call = (name: string, ...args: unknown[]): { result: unknown; cleared: number } => {
  const { cleared, fn } = setup();
  const f = fn[name];
  if (!f) throw new Error(`no function ${name}`);
  return { result: f(...args), cleared: cleared.mock.calls.length };
};

describe("custom mapping functions (C# FinancialProductMapper rules)", () => {
  it.each([
    ["  Padded  ", 200, "Padded"],
    ["   ", 200, null],
    [null, 200, null],
    [undefined, 200, null],
    ["abcdef", 3, "abc"],
  ])("$text(%j, %d) = %j", (value, max, expected) => {
    expect(call("text", value, max)).toEqual({ result: expected, cleared: 0 });
  });

  it.each([
    [" term ", "TERM"],
    ["straße", "STRAßE"],
    ["x".repeat(60), "X".repeat(50)],
    ["", null],
  ])("$code(%j) = %j", (value, expected) => {
    expect(call("code", value)).toEqual({ result: expected, cleared: 0 });
  });

  it.each([
    ["gbp", "GBP", 0],
    [" usd ", "USD", 0],
    ["", null, 0],
    [null, null, 0],
    ["EURO", null, 1],
    ["G1P", null, 1],
    ["ÉUR", null, 1],
  ])("$currency(%j) = %j (cleared %d)", (value, expected, cleared) => {
    expect(call("currency", value)).toEqual({ result: expected, cleared });
  });

  it.each([
    [" HTTPS://Assets.Example.com/a b.png ", "https://assets.example.com/a%20b.png", 0],
    ["https://example.com", "https://example.com/", 0],
    ["http://example.com/x", "http://example.com/x", 0],
    ["", null, 0],
    ["javascript:alert(1)", null, 1],
    ["JavaScript:alert(1)", null, 1],
    ["data:image/png;base64,AAAA", null, 1],
    ["ftp://example.com/logo.png", null, 1],
    ["/relative/logo.png", null, 1],
    [`https://example.com/${"a".repeat(2029)}`, null, 1],
  ])("$httpUrl(%j) = %j (cleared %d)", (value, expected, cleared) => {
    expect(call("httpUrl", value)).toEqual({ result: expected, cleared });
  });

  it("keeps a URL of exactly 2048 characters", () => {
    const url = `https://example.com/${"a".repeat(2028)}`;
    expect(url).toHaveLength(2048);
    expect(call("httpUrl", url)).toEqual({ result: url, cleared: 0 });
  });

  it.each([
    ["amount", 0, 0, 0], ["amount", 1234.5, 1234.5, 0], ["amount", -0.01, null, 1], ["amount", null, null, 0],
    ["rate", 0.05, 0.05, 0], ["rate", -1, -1, 0], ["rate", 1, 1, 0], ["rate", 1.0001, null, 1], ["rate", -5, null, 1],
    ["period", 0, 0, 0], ["period", 90, 90, 0], ["period", -1, null, 1], ["period", undefined, null, 0],
  ])("$%s(%j) = %j (cleared %d)", (name, value, expected, cleared) => {
    expect(call(name, value)).toEqual({ result: expected, cleared });
  });

  it.each([
    ["2025-03-01", "2025-03-01T00:00:00Z"],
    ["2024-02-29", "2024-02-29T00:00:00Z"],
    ["2025-03-01T10:15:30", "2025-03-01T10:15:30Z"],
    ["2025-03-01T10:15:30Z", "2025-03-01T10:15:30Z"],
    ["2025-03-01T10:15:30+02:00", "2025-03-01T08:15:30Z"],
    ["2025-03-01T23:30:00-05:00", "2025-03-02T04:30:00Z"],
    ["2025-01-01T00:00:00.500Z", "2025-01-01T00:00:00.5Z"],
    ["2025-01-01T00:00:00.000Z", "2025-01-01T00:00:00Z"],
    ["2025-01-01T00:00:00.1234567Z", "2025-01-01T00:00:00.1234567Z"],
    ["2025-06-15T08:00:00.123+01:00", "2025-06-15T07:00:00.123Z"],
    ["2025-03-01T24:00:00", "2025-03-02T00:00:00Z"],
    ["2025-12-31T24:00:00Z", "2026-01-01T00:00:00Z"],
    ["0001-01-01", "0001-01-01T00:00:00Z"],
  ])("utcDate(%j) = %j", (value, expected) => {
    expect(utcDate(value)).toBe(expected);
  });

  it.each([
    "2023-02-29", "2025-13-01", "2025-00-10", "2025-04-31", "2025-03-01T24:00:01", "2025-03-01T24:00:00.5",
    "2025-03-01T10:60:00", "2025-03-01T10:00:60", "2025-03-01T10:00", "2025-03-01 10:00:00", "2025-03-01t10:00:00",
    "01/03/2025", "2025-03-01T10:00:00+15:00", "2025-03-01T10:00:00.12345678Z", "0000-01-01", "0001-01-01T00:00:00+01:00",
    "9999-12-31T23:00:00-02:00", "bad",
  ])("utcDate(%j) is invalid", (value) => {
    expect(utcDate(value)).toBeUndefined();
  });

  it("$utcDate clears an invalid date but not a blank one", () => {
    expect(call("utcDate", "2023-02-29")).toEqual({ result: null, cleared: 1 });
    expect(call("utcDate", " ")).toEqual({ result: null, cleared: 0 });
    expect(call("utcDate", " 2025-03-01 ")).toEqual({ result: "2025-03-01T00:00:00Z", cleared: 0 });
  });

  it.each([
    ["text", [5, 200]], ["text", ["x", 0]], ["text", ["x", "200"]], ["code", [5]], ["currency", [{}]], ["httpUrl", [1]],
    ["amount", ["5"]], ["rate", ["0.05"]], ["rate", [Number.NaN]], ["period", ["90"]], ["period", [12.5]], ["utcDate", [20250101]],
  ])("$%s(%j) is a rule error, not a cleared value", (name, args) => {
    const { cleared, fn } = setup();
    expect(() => fn[name]?.(...args)).toThrow(MappingRuleError);
    expect(cleared).not.toHaveBeenCalled();
  });
});
