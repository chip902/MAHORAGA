import { z } from "zod";

// -- Profile --

export const ProfileModeSchema = z.enum(["autonomous", "advisory"]);
export const ProfileStrategySchema = z.enum(["day_trading", "swing", "long_term"]);
export const ProfileBrokerSchema = z.enum(["alpaca", "manual"]);

export const ProfilePolicyOverridesSchema = z.object({
  buying_power_pct: z.number().min(0).max(1).optional(),
  max_hold_hours: z.number().positive().optional(),
  max_position_pct_equity: z.number().min(0).max(1).optional(),
  max_notional_per_trade: z.number().positive().optional(),
  max_open_positions: z.number().int().positive().optional(),
  stop_loss_pct: z.number().min(1).max(100).optional(),
  take_profit_pct: z.number().min(1).max(500).optional(),
  allowed_order_types: z.array(z.string()).optional(),
  options_enabled: z.boolean().optional(),
  crypto_enabled: z.boolean().optional(),
});

export const ProfileParamsSchema = z.object({
  min_analyst_confidence: z.number().min(0).max(1).optional(),
  min_sentiment_score: z.number().min(0).max(1).optional(),
  analyst_interval_ms: z.number().min(30000).max(600000).optional(),
});

export const TradingProfileSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(128),
  mode: ProfileModeSchema,
  strategy: ProfileStrategySchema,
  broker: ProfileBrokerSchema,
  enabled: z.boolean(),
  policy: ProfilePolicyOverridesSchema,
  params: ProfileParamsSchema,
  created_at: z.string(),
  updated_at: z.string(),
});

export type ProfileMode = z.infer<typeof ProfileModeSchema>;
export type ProfileStrategy = z.infer<typeof ProfileStrategySchema>;
export type ProfileBroker = z.infer<typeof ProfileBrokerSchema>;
export type ProfilePolicyOverrides = z.infer<typeof ProfilePolicyOverridesSchema>;
export type ProfileParams = z.infer<typeof ProfileParamsSchema>;
export type TradingProfile = z.infer<typeof TradingProfileSchema>;

// -- Recommendation --

export const RecommendationActionSchema = z.enum(["buy", "sell", "hold", "close"]);
export const RecommendationStatusSchema = z.enum(["active", "executed", "expired", "dismissed"]);

export interface Recommendation {
  id: string;
  profile_id: string;
  symbol: string;
  action: z.infer<typeof RecommendationActionSchema>;
  confidence: number;
  rationale: string;
  suggested_qty: number | null;
  suggested_entry_price: number | null;
  suggested_stop_loss: number | null;
  suggested_take_profit: number | null;
  order_type: "market" | "limit";
  signals: string[];
  created_at: string;
  expires_at: string;
  status: z.infer<typeof RecommendationStatusSchema>;
  executed_at: string | null;
  executed_price: number | null;
}

// -- Position Tag --

export interface PositionTag {
  id: string;
  symbol: string;
  profile_id: string;
  entry_order_id: string;
  qty: number;
  entry_price: number;
  opened_at: string;
  closed_at: string | null;
}

// -- Recommendation TTL by strategy --

export const RECOMMENDATION_TTL_HOURS: Record<ProfileStrategy, number> = {
  day_trading: 6,
  swing: 48,
  long_term: 168, // 7 days
};
