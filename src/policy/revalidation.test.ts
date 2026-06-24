import { describe, expect, it } from "vitest";
import type { HumanGateConfig } from "./human-gate-config";
import { computeDrift, isStale, revalidationBand } from "./revalidation";

const cfg: HumanGateConfig = {
  mode: "live-only",
  ttlSeconds: 3600,
  bandEquity: 0.0075,
  bandCrypto: 0.015,
  staleBehavior: "renotify-once",
};

describe("computeDrift", () => {
  it("is the absolute fractional move", () => {
    expect(computeDrift(100, 101)).toBeCloseTo(0.01, 6);
    expect(computeDrift(100, 99)).toBeCloseTo(0.01, 6);
  });
  it("returns 0 for a missing/zero preview price (no basis to judge)", () => {
    expect(computeDrift(0, 50)).toBe(0);
  });
});

describe("revalidationBand", () => {
  it("selects the band by asset class", () => {
    expect(revalidationBand("us_equity", cfg)).toBe(0.0075);
    expect(revalidationBand("crypto", cfg)).toBe(0.015);
  });
});

describe("isStale", () => {
  it("is stale only when drift exceeds the band", () => {
    expect(isStale(0.008, 0.0075)).toBe(true);
    expect(isStale(0.0075, 0.0075)).toBe(false);
    expect(isStale(0.001, 0.0075)).toBe(false);
  });
});
