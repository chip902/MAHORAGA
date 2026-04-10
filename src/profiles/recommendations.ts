import type { D1Client } from "../storage/d1/client";
import {
  createRecommendation,
  dismissRecommendation,
  expireStaleRecommendations,
  listActiveRecommendations,
  markRecommendationExecuted,
} from "../storage/d1/queries/profiles";
import { type ProfileStrategy, RECOMMENDATION_TTL_HOURS, type Recommendation } from "./types";

interface BuildRecommendationParams {
  profile_id: string;
  strategy: ProfileStrategy;
  symbol: string;
  action: Recommendation["action"];
  confidence: number;
  rationale: string;
  suggested_qty?: number;
  suggested_entry_price?: number;
  suggested_stop_loss?: number;
  suggested_take_profit?: number;
  order_type: Recommendation["order_type"];
  signals: string[];
}

export class RecommendationEngine {
  constructor(private db: D1Client) {}

  /** Build a recommendation object with TTL-based expiry. Pure — no DB calls. */
  buildRecommendation(
    params: BuildRecommendationParams
  ): Omit<Recommendation, "id" | "status" | "executed_at" | "executed_price"> {
    const now = new Date();
    const ttlHours = RECOMMENDATION_TTL_HOURS[params.strategy];
    const expiresAt = new Date(now.getTime() + ttlHours * 60 * 60 * 1000);

    return {
      profile_id: params.profile_id,
      symbol: params.symbol.toUpperCase(),
      action: params.action,
      confidence: params.confidence,
      rationale: params.rationale,
      suggested_qty: params.suggested_qty ?? null,
      suggested_entry_price: params.suggested_entry_price ?? null,
      suggested_stop_loss: params.suggested_stop_loss ?? null,
      suggested_take_profit: params.suggested_take_profit ?? null,
      order_type: params.order_type,
      signals: params.signals,
      created_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
    };
  }

  /** Persist a recommendation to D1 and return its generated ID. */
  async save(
    rec: Omit<Recommendation, "id" | "created_at" | "status" | "executed_at" | "executed_price">
  ): Promise<string> {
    return createRecommendation(this.db, rec);
  }

  /** List active (non-expired, non-dismissed) recommendations, optionally filtered. */
  async listActive(profileId?: string, symbol?: string): Promise<Recommendation[]> {
    return listActiveRecommendations(this.db, profileId, symbol);
  }

  /** Mark a recommendation as executed at a given fill price. */
  async markExecuted(id: string, price: number): Promise<void> {
    return markRecommendationExecuted(this.db, id, price);
  }

  /** Dismiss a recommendation (user declined). */
  async dismiss(id: string): Promise<void> {
    return dismissRecommendation(this.db, id);
  }

  /** Expire all active recommendations past their expires_at. Returns count expired. */
  async expireStale(): Promise<number> {
    return expireStaleRecommendations(this.db);
  }
}
