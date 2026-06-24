-- Human-gated execution: extend order_approvals into an approval state machine.
-- Additive only. requires_human defaults 0 so the existing machine-token
-- preview -> submit flow is unaffected.
ALTER TABLE order_approvals ADD COLUMN status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE order_approvals ADD COLUMN requires_human INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_approvals ADD COLUMN human_approved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_approvals ADD COLUMN approved_by TEXT;
ALTER TABLE order_approvals ADD COLUMN decided_at TEXT;
ALTER TABLE order_approvals ADD COLUMN rationale_json TEXT;
ALTER TABLE order_approvals ADD COLUMN notified_at TEXT;
ALTER TABLE order_approvals ADD COLUMN submitted_order_id TEXT;

CREATE INDEX idx_order_approvals_status ON order_approvals(status, requires_human);
