import { describe, expect, it } from "vitest";
import type { Env } from "../env.d";
import { getHumanGateConfig, requiresHumanApproval } from "./human-gate-config";

function env(overrides: Partial<Env> = {}): Env {
  return { ...overrides } as Env;
}

describe("getHumanGateConfig", () => {
  it("uses safe defaults when nothing is set", () => {
    const cfg = getHumanGateConfig(env());
    expect(cfg).toEqual({
      mode: "live-only",
      ttlSeconds: 3600,
      bandEquity: 0.0075,
      bandCrypto: 0.015,
      staleBehavior: "renotify-once",
    });
  });

  it("reads overrides and ignores an invalid mode", () => {
    const cfg = getHumanGateConfig(
      env({ HUMAN_GATE_MODE: "bogus", HUMAN_APPROVAL_TTL_SECONDS: "600", STALE_BEHAVIOR: "drop" })
    );
    expect(cfg.mode).toBe("live-only");
    expect(cfg.ttlSeconds).toBe(600);
    expect(cfg.staleBehavior).toBe("drop");
  });
});

describe("requiresHumanApproval", () => {
  it("off never gates", () => {
    expect(requiresHumanApproval("off", false)).toBe(false);
  });
  it("always gates regardless of paper", () => {
    expect(requiresHumanApproval("always", true)).toBe(true);
  });
  it("live-only gates live but not paper", () => {
    expect(requiresHumanApproval("live-only", true)).toBe(false);
    expect(requiresHumanApproval("live-only", false)).toBe(true);
  });
});
