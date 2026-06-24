import type { OrderPreview } from "../mcp/types";

export type ApprovalAction = "approve" | "reject";

export interface TradeRationale {
  summary?: string;
  strategy?: string;
  sharpe?: number;
  max_drawdown?: number;
  signal?: string;
  detail?: string;
}

// callback_data is "<approvalId>:<action>"; ids may themselves contain colons,
// so split on the LAST colon.
export function parseCallbackData(data: string | undefined): { approvalId: string; action: ApprovalAction } | null {
  if (!data) return null;
  const idx = data.lastIndexOf(":");
  if (idx <= 0) return null;
  const approvalId = data.slice(0, idx);
  const action = data.slice(idx + 1);
  if (action !== "approve" && action !== "reject") return null;
  if (!approvalId) return null;
  return { approvalId, action };
}

// Fail closed: only the configured chat id may decide.
export function isAuthorizedChatId(
  fromId: number | string | undefined,
  allowedChatId: string | undefined
): boolean {
  if (fromId === undefined || allowedChatId === undefined || allowedChatId === "") return false;
  return String(fromId) === String(allowedChatId);
}

export interface ApprovalMessageInput {
  approvalId: string;
  preview: OrderPreview;
  rationale?: TradeRationale;
  expiresAt: string;
}

export function renderApprovalMessage(input: ApprovalMessageInput): { text: string; reply_markup: unknown } {
  const { preview, rationale, approvalId, expiresAt } = input;
  const size = preview.qty !== undefined ? `${preview.qty}` : `$${preview.notional}`;
  const lines: string[] = [
    "Proposed trade - Board approval needed",
    `${preview.side.toUpperCase()} ${size} ${preview.symbol} (${preview.order_type})`,
    `Est. price: ${preview.estimated_price ?? "n/a"}  |  Est. cost: ${preview.estimated_cost ?? "n/a"}`,
  ];
  if (rationale?.summary) lines.push(`Why: ${rationale.summary}`);
  const metrics: string[] = [];
  if (rationale?.strategy) metrics.push(`strategy ${rationale.strategy}`);
  if (rationale?.sharpe !== undefined) metrics.push(`Sharpe ${rationale.sharpe}`);
  if (rationale?.max_drawdown !== undefined) metrics.push(`maxDD ${rationale.max_drawdown}`);
  if (rationale?.signal) metrics.push(`signal ${rationale.signal}`);
  if (metrics.length) lines.push(metrics.join("  |  "));
  if (rationale?.detail) lines.push("", rationale.detail);
  lines.push("", `Expires: ${expiresAt}`);

  return {
    text: lines.join("\n"),
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Approve", callback_data: `${approvalId}:approve` },
          { text: "Reject", callback_data: `${approvalId}:reject` },
        ],
      ],
    },
  };
}
