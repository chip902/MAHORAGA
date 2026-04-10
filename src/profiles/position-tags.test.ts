import { describe, expect, it } from "vitest";
import { PositionTagManager } from "./position-tags";
import type { PositionTag } from "./types";

// PositionTagManager needs a D1Client, but findDiscrepancies is pure — no DB calls.
// Pass null and only test the pure method.
const manager = new PositionTagManager(null as never);

function makeTag(overrides: Partial<PositionTag> = {}): PositionTag {
  return {
    id: "tag-1",
    symbol: "AAPL",
    profile_id: "day-trader",
    entry_order_id: "order-1",
    qty: 100,
    entry_price: 150.0,
    opened_at: "2026-04-10T10:00:00Z",
    closed_at: null,
    ...overrides,
  };
}

describe("PositionTagManager", () => {
  describe("findDiscrepancies", () => {
    it("returns no discrepancies when tags match positions exactly", () => {
      const tags = [
        makeTag({ symbol: "AAPL", qty: 100 }),
        makeTag({ symbol: "TSLA", qty: 50, id: "tag-2" }),
      ];
      const positions = [
        { symbol: "AAPL", qty: 100 },
        { symbol: "TSLA", qty: 50 },
      ];

      const result = manager.findDiscrepancies(tags, positions);

      expect(result).toEqual([]);
    });

    it("detects quantity mismatch (tagged 50, actual 75)", () => {
      const tags = [makeTag({ symbol: "NVDA", qty: 50 })];
      const positions = [{ symbol: "NVDA", qty: 75 }];

      const result = manager.findDiscrepancies(tags, positions);

      expect(result).toEqual([
        {
          symbol: "NVDA",
          tagged_qty: 50,
          actual_qty: 75,
          difference: 25,
        },
      ]);
    });

    it("detects position in broker but not tagged (untracked position)", () => {
      const tags: PositionTag[] = [];
      const positions = [{ symbol: "GOOG", qty: 30 }];

      const result = manager.findDiscrepancies(tags, positions);

      expect(result).toEqual([
        {
          symbol: "GOOG",
          tagged_qty: 0,
          actual_qty: 30,
          difference: 30,
        },
      ]);
    });

    it("detects tags for position no longer in broker (orphaned tag)", () => {
      const tags = [makeTag({ symbol: "META", qty: 25 })];
      const positions: { symbol: string; qty: number }[] = [];

      const result = manager.findDiscrepancies(tags, positions);

      expect(result).toEqual([
        {
          symbol: "META",
          tagged_qty: 25,
          actual_qty: 0,
          difference: -25,
        },
      ]);
    });

    it("handles multiple profiles owning same symbol (50 + 100 = 150 total)", () => {
      const tags = [
        makeTag({ symbol: "AAPL", qty: 50, profile_id: "day-trader", id: "tag-1" }),
        makeTag({ symbol: "AAPL", qty: 100, profile_id: "swing", id: "tag-2" }),
      ];
      const positions = [{ symbol: "AAPL", qty: 150 }];

      const result = manager.findDiscrepancies(tags, positions);

      expect(result).toEqual([]);
    });

    it("returns no discrepancies for empty tags and empty positions", () => {
      const result = manager.findDiscrepancies([], []);

      expect(result).toEqual([]);
    });
  });
});
