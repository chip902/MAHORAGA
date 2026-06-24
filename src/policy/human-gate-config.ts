import type { Env } from "../env.d";
import { parseNumber } from "../lib/utils";

export type HumanGateMode = "off" | "live-only" | "always";
export type StaleBehavior = "renotify-once" | "drop";

export interface HumanGateConfig {
  mode: HumanGateMode;
  ttlSeconds: number;
  bandEquity: number;
  bandCrypto: number;
  staleBehavior: StaleBehavior;
}

const VALID_MODES: HumanGateMode[] = ["off", "live-only", "always"];

export function getHumanGateConfig(env: Env): HumanGateConfig {
  const rawMode = env.HUMAN_GATE_MODE as HumanGateMode | undefined;
  const mode: HumanGateMode = rawMode && VALID_MODES.includes(rawMode) ? rawMode : "live-only";
  const staleBehavior: StaleBehavior = env.STALE_BEHAVIOR === "drop" ? "drop" : "renotify-once";
  return {
    mode,
    ttlSeconds: parseNumber(env.HUMAN_APPROVAL_TTL_SECONDS, 3600),
    bandEquity: parseNumber(env.REVALIDATION_BAND_EQUITY, 0.0075),
    bandCrypto: parseNumber(env.REVALIDATION_BAND_CRYPTO, 0.015),
    staleBehavior,
  };
}

// Decide whether an order must be human-gated given the gate mode and broker mode.
export function requiresHumanApproval(mode: HumanGateMode, isPaper: boolean): boolean {
  if (mode === "off") return false;
  if (mode === "always") return true;
  return !isPaper; // live-only
}
