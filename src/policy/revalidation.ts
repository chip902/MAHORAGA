import type { OrderPreview } from "../mcp/types";
import type { HumanGateConfig } from "./human-gate-config";

// Absolute fractional move between the previewed price and the current price.
// Returns 0 when there is no usable preview price (cannot judge drift).
export function computeDrift(previewPrice: number, currentPrice: number): number {
  if (!previewPrice || previewPrice <= 0) return 0;
  return Math.abs(currentPrice - previewPrice) / previewPrice;
}

export function revalidationBand(assetClass: OrderPreview["asset_class"], cfg: HumanGateConfig): number {
  return assetClass === "crypto" ? cfg.bandCrypto : cfg.bandEquity;
}

export function isStale(drift: number, band: number): boolean {
  return drift > band;
}
