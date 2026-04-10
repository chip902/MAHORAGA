import type { D1Client } from "../storage/d1/client";
import type { Position } from "../providers/types";
import {
  createPositionTag,
  getOpenPositionTags,
  getPositionTagsBySymbol,
  closePositionTag,
  updatePositionTagQty,
  countOpenPositions,
} from "../storage/d1/queries/profiles";
import type { PositionTag } from "./types";

export interface Discrepancy {
  symbol: string;
  tagged_qty: number;
  actual_qty: number;
  difference: number;
}

export class PositionTagManager {
  constructor(private db: D1Client) {}

  async tagPosition(params: {
    symbol: string;
    profile_id: string;
    entry_order_id: string;
    qty: number;
    entry_price: number;
  }): Promise<string> {
    return createPositionTag(this.db, params);
  }

  async getOpenTags(profileId: string): Promise<PositionTag[]> {
    return getOpenPositionTags(this.db, profileId);
  }

  async getTagsForSymbol(symbol: string, profileId: string): Promise<PositionTag[]> {
    return getPositionTagsBySymbol(this.db, symbol, profileId);
  }

  async closeTag(tagId: string): Promise<void> {
    return closePositionTag(this.db, tagId);
  }

  async partialClose(tagId: string, soldQty: number, currentQty: number): Promise<void> {
    const remaining = currentQty - soldQty;
    if (remaining <= 0) {
      return this.closeTag(tagId);
    }
    return updatePositionTagQty(this.db, tagId, remaining);
  }

  async countOpen(profileId: string): Promise<number> {
    return countOpenPositions(this.db, profileId);
  }

  findDiscrepancies(
    tags: PositionTag[],
    positions: Pick<Position, "symbol" | "qty">[]
  ): Discrepancy[] {
    const discrepancies: Discrepancy[] = [];

    const taggedBySymbol = new Map<string, number>();
    for (const tag of tags) {
      const current = taggedBySymbol.get(tag.symbol) ?? 0;
      taggedBySymbol.set(tag.symbol, current + tag.qty);
    }

    const actualBySymbol = new Map<string, number>();
    for (const pos of positions) {
      actualBySymbol.set(pos.symbol, pos.qty);
    }

    for (const [symbol, taggedQty] of taggedBySymbol) {
      const actualQty = actualBySymbol.get(symbol) ?? 0;
      if (Math.abs(taggedQty - actualQty) > 0.001) {
        discrepancies.push({
          symbol,
          tagged_qty: taggedQty,
          actual_qty: actualQty,
          difference: actualQty - taggedQty,
        });
      }
    }

    for (const [symbol, actualQty] of actualBySymbol) {
      if (!taggedBySymbol.has(symbol)) {
        discrepancies.push({
          symbol,
          tagged_qty: 0,
          actual_qty: actualQty,
          difference: actualQty,
        });
      }
    }

    return discrepancies;
  }
}
