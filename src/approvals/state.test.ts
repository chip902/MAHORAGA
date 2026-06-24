import { describe, expect, it } from "vitest";
import { canDecide, isExpired } from "./state";

describe("canDecide", () => {
  it("only a pending approval may transition", () => {
    expect(canDecide("pending")).toBe(true);
    for (const s of ["approved", "executed", "rejected", "expired", "stale", "failed"] as const) {
      expect(canDecide(s)).toBe(false);
    }
  });
});

describe("isExpired", () => {
  it("compares the ISO expiry against now", () => {
    const exp = "2026-06-23T18:00:00.000Z";
    const expMs = new Date(exp).getTime();
    expect(isExpired(exp, expMs - 1000)).toBe(false);
    expect(isExpired(exp, expMs + 1000)).toBe(true);
  });
});
