import { describe, expect, it } from "vitest";
import { getDefaultOptionsPolicyConfig, type PolicyConfig } from "../policy/config";
import { ProfileManager } from "./manager";
import type { TradingProfile } from "./types";

function createBasePolicy(overrides: Partial<PolicyConfig> = {}): PolicyConfig {
  return {
    max_position_pct_equity: 0.1,
    max_open_positions: 10,
    max_notional_per_trade: 5000,
    allowed_order_types: ["market", "limit", "stop", "stop_limit"],
    max_daily_loss_pct: 0.02,
    cooldown_minutes_after_loss: 30,
    allowed_symbols: null,
    deny_symbols: [],
    min_avg_volume: 100000,
    min_price: 1.0,
    trading_hours_only: true,
    extended_hours_allowed: false,
    approval_token_ttl_seconds: 300,
    allow_short_selling: false,
    use_cash_only: true,
    options: getDefaultOptionsPolicyConfig(),
    ...overrides,
  };
}

const DAY_TRADING_PROFILE: TradingProfile = {
  id: "day-trading",
  name: "Day Trading",
  mode: "autonomous",
  strategy: "day_trading",
  broker: "alpaca",
  enabled: true,
  policy: { buying_power_pct: 0.6, max_hold_hours: 6.5, options_enabled: false },
  params: { min_analyst_confidence: 0.6 },
  created_at: "2026-04-10T00:00:00Z",
  updated_at: "2026-04-10T00:00:00Z",
};

const SEP_IRA_PROFILE: TradingProfile = {
  id: "sep-ira",
  name: "SEP IRA (Fidelity)",
  mode: "advisory",
  strategy: "long_term",
  broker: "manual",
  enabled: true,
  policy: {},
  params: { min_analyst_confidence: 0.8 },
  created_at: "2026-04-10T00:00:00Z",
  updated_at: "2026-04-10T00:00:00Z",
};

describe("ProfileManager", () => {
  describe("resolvePolicy", () => {
    it("merges profile overrides over global defaults", () => {
      const manager = new ProfileManager();
      const base = createBasePolicy();
      const resolved = manager.resolvePolicy(base, DAY_TRADING_PROFILE);

      // options_enabled: false should override global default (also false, but tests the merge path)
      expect(resolved.options.options_enabled).toBe(false);
      // Non-overridden fields stay at global defaults
      expect(resolved.max_position_pct_equity).toBe(0.1);
      expect(resolved.max_open_positions).toBe(10);
      expect(resolved.max_notional_per_trade).toBe(5000);
      expect(resolved.allowed_order_types).toEqual(["market", "limit", "stop", "stop_limit"]);
    });

    it("returns global defaults when profile has no overrides", () => {
      const manager = new ProfileManager();
      const base = createBasePolicy();
      const resolved = manager.resolvePolicy(base, SEP_IRA_PROFILE);

      expect(resolved.max_position_pct_equity).toBe(base.max_position_pct_equity);
      expect(resolved.max_open_positions).toBe(base.max_open_positions);
      expect(resolved.max_notional_per_trade).toBe(base.max_notional_per_trade);
      expect(resolved.allowed_order_types).toEqual(base.allowed_order_types);
      expect(resolved.options.options_enabled).toBe(base.options.options_enabled);
      expect(resolved.max_daily_loss_pct).toBe(base.max_daily_loss_pct);
    });

    it("profile overrides take precedence", () => {
      const manager = new ProfileManager();
      const base = createBasePolicy({ max_notional_per_trade: 5000 });
      const overrideProfile: TradingProfile = {
        ...DAY_TRADING_PROFILE,
        policy: {
          max_notional_per_trade: 2000,
          max_position_pct_equity: 0.05,
          max_open_positions: 3,
          allowed_order_types: ["limit"],
          options_enabled: true,
        },
      };

      const resolved = manager.resolvePolicy(base, overrideProfile);
      expect(resolved.max_notional_per_trade).toBe(2000);
      expect(resolved.max_position_pct_equity).toBe(0.05);
      expect(resolved.max_open_positions).toBe(3);
      expect(resolved.allowed_order_types).toEqual(["limit"]);
      expect(resolved.options.options_enabled).toBe(true);
    });

    it("preserves non-overridden options sub-fields", () => {
      const manager = new ProfileManager();
      const base = createBasePolicy();
      const resolved = manager.resolvePolicy(base, DAY_TRADING_PROFILE);

      // Only options_enabled was overridden; other options fields should remain
      expect(resolved.options.min_dte).toBe(30);
      expect(resolved.options.max_dte).toBe(60);
      expect(resolved.options.allowed_strategies).toEqual(["long_call", "long_put"]);
    });
  });

  describe("getEffectiveBuyingPower", () => {
    it("returns allocated buying power for profile", () => {
      const manager = new ProfileManager();
      const bp = manager.getEffectiveBuyingPower(100000, DAY_TRADING_PROFILE);
      expect(bp).toBe(60000);
    });

    it("returns full buying power when no allocation set", () => {
      const manager = new ProfileManager();
      const bp = manager.getEffectiveBuyingPower(100000, SEP_IRA_PROFILE);
      expect(bp).toBe(100000);
    });

    it("handles zero total buying power", () => {
      const manager = new ProfileManager();
      const bp = manager.getEffectiveBuyingPower(0, DAY_TRADING_PROFILE);
      expect(bp).toBe(0);
    });
  });

  describe("isAutonomous / isAdvisory", () => {
    it("identifies autonomous profiles", () => {
      const manager = new ProfileManager();
      expect(manager.isAutonomous(DAY_TRADING_PROFILE)).toBe(true);
      expect(manager.isAutonomous(SEP_IRA_PROFILE)).toBe(false);
    });

    it("identifies advisory profiles", () => {
      const manager = new ProfileManager();
      expect(manager.isAdvisory(DAY_TRADING_PROFILE)).toBe(false);
      expect(manager.isAdvisory(SEP_IRA_PROFILE)).toBe(true);
    });
  });
});
