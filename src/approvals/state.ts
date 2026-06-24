export type ApprovalStatus =
  | "pending"
  | "approved"
  | "executed"
  | "rejected"
  | "expired"
  | "stale"
  | "failed";

// Only a pending approval may be decided. Anything else is a no-op (idempotent
// against double-taps and replays).
export function canDecide(current: ApprovalStatus): boolean {
  return current === "pending";
}

export function isExpired(expiresAt: string, nowMs: number): boolean {
  return nowMs > new Date(expiresAt).getTime();
}
