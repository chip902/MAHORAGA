import type { Env } from "../env.d";
import { nowISO } from "../lib/utils";
import type { OrderPreview } from "../mcp/types";
import type { PolicyConfig } from "../policy/config";
import { PolicyEngine } from "../policy/engine";
import type { HumanGateConfig } from "../policy/human-gate-config";
import { computeDrift, isStale, revalidationBand } from "../policy/revalidation";
import type { createAlpacaProviders } from "../providers/alpaca";
import type { D1Client } from "../storage/d1/client";
import { getApprovalById, setApprovalStatus } from "../storage/d1/queries/approvals";
import { getRiskState } from "../storage/d1/queries/risk-state";
import { executeApprovedOrder } from "./execute";
import { type ApprovalStatus, canDecide, isExpired } from "./state";

export interface DecisionResult {
  status: ApprovalStatus;
  detail: string;
}

export async function decideApproval(args: {
  env: Env;
  db: D1Client;
  alpaca: ReturnType<typeof createAlpacaProviders>;
  gateConfig: HumanGateConfig;
  policyConfig: PolicyConfig;
  approvalId: string;
  action: "approve" | "reject";
  decidedBy: string;
  nowMs: number;
}): Promise<DecisionResult> {
  const { db, alpaca, gateConfig, policyConfig, approvalId, action, decidedBy, nowMs } = args;

  const row = await getApprovalById(db, approvalId);
  if (!row) return { status: "failed", detail: "approval not found" };

  // Idempotent: only a pending row transitions.
  if (!canDecide(row.status as ApprovalStatus)) {
    return { status: row.status as ApprovalStatus, detail: "already decided" };
  }
  if (isExpired(row.expires_at, nowMs)) {
    await setApprovalStatus(db, approvalId, "expired");
    return { status: "expired", detail: "expired before decision" };
  }

  // The decision flow only ever acts on human-gated approvals. A non-gated
  // (machine-token) row must never be driven to execution here.
  if (row.requires_human !== 1) {
    return { status: "failed", detail: "not a human-gated approval" };
  }

  if (action === "reject") {
    await setApprovalStatus(db, approvalId, "rejected", { approved_by: decidedBy, decided_at: nowISO() });
    return { status: "rejected", detail: "rejected by Board" };
  }

  // ── Approve: re-validate before submitting ──
  const orderParams = JSON.parse(row.order_params_json) as OrderPreview;

  // 1. Re-run policy against current account state.
  const [account, positions, clock, riskState] = await Promise.all([
    alpaca.trading.getAccount(),
    alpaca.trading.getPositions(),
    alpaca.trading.getClock(),
    getRiskState(db),
  ]);
  const policyResult = new PolicyEngine(policyConfig).evaluate({
    order: orderParams,
    account,
    positions,
    clock,
    riskState,
  });
  if (!policyResult.allowed) {
    await setApprovalStatus(db, approvalId, "rejected", { approved_by: decidedBy, decided_at: nowISO() });
    return { status: "rejected", detail: `policy: ${policyResult.violations.map((v) => v.rule).join(",")}` };
  }

  // 2. Price drift.
  let current = orderParams.limit_price ?? orderParams.stop_price ?? 0;
  if (!current) {
    try {
      const q = await alpaca.marketData.getQuote(orderParams.symbol);
      current = orderParams.side === "buy" ? q.ask_price : q.bid_price;
    } catch {
      current = orderParams.estimated_price ?? 0;
    }
  }
  const drift = computeDrift(orderParams.estimated_price ?? 0, current);
  const band = revalidationBand(orderParams.asset_class, gateConfig);
  if (isStale(drift, band)) {
    await setApprovalStatus(db, approvalId, "stale", { approved_by: decidedBy, decided_at: nowISO() });
    return { status: "stale", detail: `price moved ${(drift * 100).toFixed(2)}% > band ${(band * 100).toFixed(2)}%` };
  }

  // 3. Submit via the shared core.
  await setApprovalStatus(db, approvalId, "approved", {
    human_approved: 1,
    approved_by: decidedBy,
    decided_at: nowISO(),
  });
  const exec = await executeApprovedOrder({ db, alpaca, orderParams, approvalId });
  if (!exec.ok) {
    await setApprovalStatus(db, approvalId, "failed");
    return { status: "failed", detail: exec.reason ?? "broker submit failed" };
  }
  await setApprovalStatus(db, approvalId, "executed", { submitted_order_id: exec.order_id });
  return { status: "executed", detail: `order ${exec.order_id} ${exec.status}` };
}
