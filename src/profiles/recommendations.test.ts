import { describe, expect, it } from "vitest";
import { RecommendationEngine } from "./recommendations";
import { RECOMMENDATION_TTL_HOURS } from "./types";

// RecommendationEngine needs a D1Client, but buildRecommendation is pure — no DB calls.
// Pass null and only test the pure method.
const engine = new RecommendationEngine(null as never);

describe("RecommendationEngine", () => {
  describe("buildRecommendation", () => {
    it("creates a recommendation with correct expiry for long_term strategy (168 hours)", () => {
      const before = Date.now();
      const rec = engine.buildRecommendation({
        profile_id: "sep-ira",
        strategy: "long_term",
        symbol: "AAPL",
        action: "buy",
        confidence: 0.85,
        rationale: "Strong fundamentals and undervalued relative to peers",
        order_type: "limit",
        signals: ["analyst_upgrade", "earnings_beat"],
      });
      const after = Date.now();

      const createdMs = new Date(rec.created_at).getTime();
      const expiresMs = new Date(rec.expires_at).getTime();
      const diffHours = (expiresMs - createdMs) / (60 * 60 * 1000);

      expect(diffHours).toBe(168);
      expect(createdMs).toBeGreaterThanOrEqual(before);
      expect(createdMs).toBeLessThanOrEqual(after);
    });

    it("creates a recommendation with correct expiry for day_trading strategy (6 hours)", () => {
      const rec = engine.buildRecommendation({
        profile_id: "day-trader",
        strategy: "day_trading",
        symbol: "TSLA",
        action: "buy",
        confidence: 0.7,
        rationale: "Momentum breakout above resistance",
        order_type: "market",
        signals: ["momentum"],
      });

      const createdMs = new Date(rec.created_at).getTime();
      const expiresMs = new Date(rec.expires_at).getTime();
      const diffHours = (expiresMs - createdMs) / (60 * 60 * 1000);

      expect(diffHours).toBe(6);
    });

    it("creates a recommendation with correct expiry for swing strategy (48 hours)", () => {
      const rec = engine.buildRecommendation({
        profile_id: "swing-profile",
        strategy: "swing",
        symbol: "MSFT",
        action: "sell",
        confidence: 0.65,
        rationale: "Overbought RSI with declining volume",
        order_type: "limit",
        signals: ["rsi_overbought", "volume_decline"],
      });

      const createdMs = new Date(rec.created_at).getTime();
      const expiresMs = new Date(rec.expires_at).getTime();
      const diffHours = (expiresMs - createdMs) / (60 * 60 * 1000);

      expect(diffHours).toBe(48);
    });

    it("uppercases the symbol", () => {
      const rec = engine.buildRecommendation({
        profile_id: "test",
        strategy: "day_trading",
        symbol: "aapl",
        action: "buy",
        confidence: 0.9,
        rationale: "Test",
        order_type: "market",
        signals: [],
      });

      expect(rec.symbol).toBe("AAPL");
    });

    it("defaults optional fields to null", () => {
      const rec = engine.buildRecommendation({
        profile_id: "test",
        strategy: "long_term",
        symbol: "GOOG",
        action: "hold",
        confidence: 0.5,
        rationale: "Neutral outlook",
        order_type: "market",
        signals: ["neutral_sentiment"],
      });

      expect(rec.suggested_qty).toBeNull();
      expect(rec.suggested_entry_price).toBeNull();
      expect(rec.suggested_stop_loss).toBeNull();
      expect(rec.suggested_take_profit).toBeNull();
    });

    it("passes through optional fields when provided", () => {
      const rec = engine.buildRecommendation({
        profile_id: "test",
        strategy: "swing",
        symbol: "NVDA",
        action: "buy",
        confidence: 0.8,
        rationale: "Breakout with volume confirmation",
        suggested_qty: 50,
        suggested_entry_price: 145.5,
        suggested_stop_loss: 140.0,
        suggested_take_profit: 160.0,
        order_type: "limit",
        signals: ["breakout", "volume"],
      });

      expect(rec.suggested_qty).toBe(50);
      expect(rec.suggested_entry_price).toBe(145.5);
      expect(rec.suggested_stop_loss).toBe(140.0);
      expect(rec.suggested_take_profit).toBe(160.0);
    });
  });

  describe("RECOMMENDATION_TTL_HOURS", () => {
    it("has correct values for all strategies", () => {
      expect(RECOMMENDATION_TTL_HOURS.day_trading).toBe(6);
      expect(RECOMMENDATION_TTL_HOURS.swing).toBe(48);
      expect(RECOMMENDATION_TTL_HOURS.long_term).toBe(168);
    });
  });
});
