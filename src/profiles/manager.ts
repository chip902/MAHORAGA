import type { PolicyConfig } from "../policy/config";
import type { TradingProfile } from "./types";

/**
 * Manages trading profile resolution — merges profile-level policy overrides
 * onto global defaults, allocates buying power, and checks execution mode.
 */
export class ProfileManager {
  /** Merge profile-level policy overrides onto global config. */
  resolvePolicy(globalConfig: PolicyConfig, profile: TradingProfile): PolicyConfig {
    const overrides = profile.policy;
    return {
      ...globalConfig,
      ...(overrides.max_position_pct_equity !== undefined && {
        max_position_pct_equity: overrides.max_position_pct_equity,
      }),
      ...(overrides.max_open_positions !== undefined && {
        max_open_positions: overrides.max_open_positions,
      }),
      ...(overrides.max_notional_per_trade !== undefined && {
        max_notional_per_trade: overrides.max_notional_per_trade,
      }),
      ...(overrides.allowed_order_types !== undefined && {
        allowed_order_types: overrides.allowed_order_types,
      }),
      options: {
        ...globalConfig.options,
        ...(overrides.options_enabled !== undefined && {
          options_enabled: overrides.options_enabled,
        }),
      },
    };
  }

  /** Return the buying power allocated to this profile based on its pct allocation. */
  getEffectiveBuyingPower(totalBuyingPower: number, profile: TradingProfile): number {
    const pct = profile.policy.buying_power_pct;
    if (pct === undefined) return totalBuyingPower;
    return totalBuyingPower * pct;
  }

  isAutonomous(profile: TradingProfile): boolean {
    return profile.mode === "autonomous";
  }

  isAdvisory(profile: TradingProfile): boolean {
    return profile.mode === "advisory";
  }
}
