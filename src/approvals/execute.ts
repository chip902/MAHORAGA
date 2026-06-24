import type { OrderPreview } from "../mcp/types";
import { consumeApprovalToken } from "../policy/approval";
import type { createAlpacaProviders } from "../providers/alpaca";
import type { D1Client } from "../storage/d1/client";
import { createTrade } from "../storage/d1/queries/trades";

export interface ExecuteResult {
  ok: boolean;
  order_id?: string;
  status?: string;
  reason?: string;
}

// The single broker-submit path. Mirrors the original orders-submit body:
// create the order (client_order_id = approvalId for idempotency), consume the
// approval, record the trade. Used by orders-submit (non-gated) AND the
// server-side decision flow (gated).
export async function executeApprovedOrder(args: {
  db: D1Client;
  alpaca: ReturnType<typeof createAlpacaProviders>;
  orderParams: OrderPreview;
  approvalId: string;
}): Promise<ExecuteResult> {
  const { db, alpaca, orderParams, approvalId } = args;
  try {
    const order = await alpaca.trading.createOrder({
      symbol: orderParams.symbol,
      qty: orderParams.qty,
      notional: orderParams.notional,
      side: orderParams.side,
      type: orderParams.order_type,
      time_in_force: orderParams.time_in_force,
      limit_price: orderParams.limit_price,
      stop_price: orderParams.stop_price,
      client_order_id: approvalId,
    });

    // NOTE: this validate->submit->consume sequence is not transactional (a known TOCTOU window).
    // It is mitigated by client_order_id = approvalId (broker-side idempotency rejects a duplicate fill)
    // and by requires_human being immutable after row creation. Before live trading, make the read+consume
    // transactional (see going-live checklist).
    await consumeApprovalToken(db, approvalId);
    await createTrade(db, {
      approval_id: approvalId,
      alpaca_order_id: order.id,
      symbol: order.symbol,
      side: order.side,
      qty: order.qty ? parseFloat(order.qty) : undefined,
      notional: orderParams.notional,
      order_type: order.type,
      status: order.status,
    });

    return { ok: true, order_id: order.id, status: order.status };
  } catch (error) {
    return { ok: false, reason: String(error) };
  }
}
