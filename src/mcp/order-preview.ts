import type { PolicyConfig } from "../policy/config";
import { PolicyEngine } from "../policy/engine";
import type { createAlpacaProviders } from "../providers/alpaca";
import type { D1Client } from "../storage/d1/client";
import { getRiskState } from "../storage/d1/queries/risk-state";
import type { OrderPreview, PolicyResult } from "./types";

export interface PreviewInput {
  symbol: string;
  side: "buy" | "sell";
  qty?: number;
  notional?: number;
  order_type: "market" | "limit" | "stop" | "stop_limit";
  limit_price?: number;
  stop_price?: number;
  time_in_force: "day" | "gtc" | "ioc" | "fok";
}

// Shared preview construction used by orders-preview and orders-request.
// Mirrors the original orders-preview logic exactly.
export async function previewOrder(
  db: D1Client,
  alpaca: ReturnType<typeof createAlpacaProviders>,
  policyConfig: PolicyConfig,
  input: PreviewInput
): Promise<{ preview: OrderPreview; policyResult: PolicyResult }> {
  const [account, positions, clock, riskState] = await Promise.all([
    alpaca.trading.getAccount(),
    alpaca.trading.getPositions(),
    alpaca.trading.getClock(),
    getRiskState(db),
  ]);

  let estimatedPrice = input.limit_price ?? input.stop_price;
  if (!estimatedPrice) {
    try {
      const quote = await alpaca.marketData.getQuote(input.symbol);
      estimatedPrice = input.side === "buy" ? quote.ask_price : quote.bid_price;
    } catch {
      estimatedPrice = 0;
    }
  }

  const estimatedCost = input.notional ?? (input.qty ?? 0) * estimatedPrice;

  let assetClass: "crypto" | "us_equity" = "us_equity";
  try {
    const asset = await alpaca.trading.getAsset(input.symbol);
    if (asset?.class === "crypto") {
      assetClass = "crypto";
    }
  } catch {
    if (input.symbol.includes("/")) {
      assetClass = "crypto";
    }
  }

  let effectiveTimeInForce = input.time_in_force;
  if (assetClass === "crypto" && (effectiveTimeInForce === "day" || effectiveTimeInForce === "fok")) {
    effectiveTimeInForce = "gtc";
  }

  const preview: OrderPreview = {
    symbol: input.symbol.toUpperCase(),
    asset_class: assetClass,
    side: input.side,
    qty: input.qty,
    notional: input.notional,
    order_type: input.order_type,
    limit_price: input.limit_price,
    stop_price: input.stop_price,
    time_in_force: effectiveTimeInForce,
    estimated_price: estimatedPrice,
    estimated_cost: estimatedCost,
  };

  const policyResult = new PolicyEngine(policyConfig).evaluate({
    order: preview,
    account,
    positions,
    clock,
    riskState,
  });
  return { preview, policyResult };
}
