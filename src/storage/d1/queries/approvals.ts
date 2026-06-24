import { generateId, nowISO } from "../../../lib/utils";
import type { OrderPreview, PolicyResult } from "../../../mcp/types";
import type { TradeRationale } from "../../../notify/telegram";
import type { D1Client, OrderApprovalRow } from "../client";

export interface CreateApprovalParams {
  preview: OrderPreview;
  policyResult: PolicyResult;
  previewHash: string;
  approvalToken: string;
  expiresAt: string;
}

export async function createApproval(db: D1Client, params: CreateApprovalParams): Promise<string> {
  const id = generateId();

  await db.run(
    `INSERT INTO order_approvals (id, preview_hash, order_params_json, policy_result_json, approval_token, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      params.previewHash,
      JSON.stringify(params.preview),
      JSON.stringify(params.policyResult),
      params.approvalToken,
      params.expiresAt,
      nowISO(),
    ]
  );

  return id;
}

export async function getApprovalByToken(db: D1Client, token: string): Promise<OrderApprovalRow | null> {
  return db.executeOne<OrderApprovalRow>(`SELECT * FROM order_approvals WHERE approval_token = ?`, [token]);
}

export async function markApprovalUsed(db: D1Client, approvalId: string): Promise<void> {
  await db.run(`UPDATE order_approvals SET used_at = ? WHERE id = ?`, [nowISO(), approvalId]);
}

export async function cleanupExpiredApprovals(db: D1Client): Promise<number> {
  const result = await db.run(`DELETE FROM order_approvals WHERE expires_at < ? AND used_at IS NULL`, [nowISO()]);
  return result.meta.changes ?? 0;
}

export async function getRecentApprovals(db: D1Client, limit: number = 20): Promise<OrderApprovalRow[]> {
  return db.execute<OrderApprovalRow>(`SELECT * FROM order_approvals ORDER BY created_at DESC LIMIT ?`, [limit]);
}

export interface CreateHumanGatedApprovalParams {
  approvalId: string;
  preview: OrderPreview;
  policyResult: PolicyResult;
  previewHash: string;
  approvalToken: string;
  expiresAt: string;
  rationale: TradeRationale | null;
}

// The row id IS the exposed approval id (callback_data + admin endpoint use it),
// so it is passed in rather than generated here.
export async function createHumanGatedApproval(db: D1Client, params: CreateHumanGatedApprovalParams): Promise<void> {
  await db.run(
    `INSERT INTO order_approvals
       (id, preview_hash, order_params_json, policy_result_json, approval_token, expires_at, created_at,
        status, requires_human, human_approved, rationale_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 1, 0, ?)`,
    [
      params.approvalId,
      params.previewHash,
      JSON.stringify(params.preview),
      JSON.stringify(params.policyResult),
      params.approvalToken,
      params.expiresAt,
      nowISO(),
      JSON.stringify(params.rationale ?? null),
    ]
  );
}

export async function getApprovalById(db: D1Client, id: string): Promise<OrderApprovalRow | null> {
  return db.executeOne<OrderApprovalRow>(`SELECT * FROM order_approvals WHERE id = ?`, [id]);
}

export async function markApprovalNotified(db: D1Client, id: string): Promise<void> {
  await db.run(`UPDATE order_approvals SET notified_at = ? WHERE id = ?`, [nowISO(), id]);
}

export async function setApprovalStatus(
  db: D1Client,
  id: string,
  status: string,
  extra: { human_approved?: number; approved_by?: string; decided_at?: string; submitted_order_id?: string } = {}
): Promise<void> {
  const sets: string[] = ["status = ?"];
  const vals: unknown[] = [status];
  if (extra.human_approved !== undefined) {
    sets.push("human_approved = ?");
    vals.push(extra.human_approved);
  }
  if (extra.approved_by !== undefined) {
    sets.push("approved_by = ?");
    vals.push(extra.approved_by);
  }
  if (extra.decided_at !== undefined) {
    sets.push("decided_at = ?");
    vals.push(extra.decided_at);
  }
  if (extra.submitted_order_id !== undefined) {
    sets.push("submitted_order_id = ?");
    vals.push(extra.submitted_order_id);
  }
  vals.push(id);
  await db.run(`UPDATE order_approvals SET ${sets.join(", ")} WHERE id = ?`, vals);
}
