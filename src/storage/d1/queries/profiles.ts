import { generateId, nowISO } from "../../../lib/utils";
import type {
  PositionTag,
  ProfileParams,
  ProfilePolicyOverrides,
  Recommendation,
  TradingProfile,
} from "../../../profiles/types";
import type { D1Client } from "../client";

// ── Profiles ──

interface ProfileRow {
  id: string;
  name: string;
  mode: string;
  strategy: string;
  broker: string;
  enabled: number;
  policy_json: string;
  params_json: string;
  created_at: string;
  updated_at: string;
}

function rowToProfile(row: ProfileRow): TradingProfile {
  return {
    id: row.id,
    name: row.name,
    mode: row.mode as TradingProfile["mode"],
    strategy: row.strategy as TradingProfile["strategy"],
    broker: row.broker as TradingProfile["broker"],
    enabled: row.enabled === 1,
    policy: JSON.parse(row.policy_json),
    params: JSON.parse(row.params_json),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listProfiles(db: D1Client): Promise<TradingProfile[]> {
  const rows = await db.execute<ProfileRow>("SELECT * FROM trading_profiles ORDER BY created_at");
  return rows.map(rowToProfile);
}

export async function getProfile(db: D1Client, id: string): Promise<TradingProfile | null> {
  const row = await db.executeOne<ProfileRow>("SELECT * FROM trading_profiles WHERE id = ?", [id]);
  return row ? rowToProfile(row) : null;
}

export async function getEnabledProfiles(db: D1Client): Promise<TradingProfile[]> {
  const rows = await db.execute<ProfileRow>("SELECT * FROM trading_profiles WHERE enabled = 1 ORDER BY created_at");
  return rows.map(rowToProfile);
}

export async function updateProfile(
  db: D1Client,
  id: string,
  updates: { name?: string; enabled?: boolean; policy?: ProfilePolicyOverrides; params?: ProfileParams }
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];

  if (updates.name !== undefined) {
    sets.push("name = ?");
    values.push(updates.name);
  }
  if (updates.enabled !== undefined) {
    sets.push("enabled = ?");
    values.push(updates.enabled ? 1 : 0);
  }
  if (updates.policy !== undefined) {
    sets.push("policy_json = ?");
    values.push(JSON.stringify(updates.policy));
  }
  if (updates.params !== undefined) {
    sets.push("params_json = ?");
    values.push(JSON.stringify(updates.params));
  }

  if (sets.length === 0) return;

  sets.push("updated_at = ?");
  values.push(nowISO());
  values.push(id);

  await db.run(`UPDATE trading_profiles SET ${sets.join(", ")} WHERE id = ?`, values);
}

// ── Recommendations ──

interface RecommendationRow {
  id: string;
  profile_id: string;
  symbol: string;
  action: string;
  confidence: number;
  rationale: string;
  suggested_qty: number | null;
  suggested_entry_price: number | null;
  suggested_stop_loss: number | null;
  suggested_take_profit: number | null;
  order_type: string;
  signals_json: string;
  created_at: string;
  expires_at: string;
  status: string;
  executed_at: string | null;
  executed_price: number | null;
}

function rowToRecommendation(row: RecommendationRow): Recommendation {
  const { signals_json, ...rest } = row;
  return {
    ...rest,
    action: row.action as Recommendation["action"],
    order_type: row.order_type as Recommendation["order_type"],
    status: row.status as Recommendation["status"],
    signals: JSON.parse(signals_json),
  };
}

export async function createRecommendation(
  db: D1Client,
  rec: Omit<Recommendation, "id" | "created_at" | "status" | "executed_at" | "executed_price">
): Promise<string> {
  const id = generateId();
  await db.run(
    `INSERT INTO recommendations (id, profile_id, symbol, action, confidence, rationale,
     suggested_qty, suggested_entry_price, suggested_stop_loss, suggested_take_profit,
     order_type, signals_json, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      rec.profile_id,
      rec.symbol,
      rec.action,
      rec.confidence,
      rec.rationale,
      rec.suggested_qty,
      rec.suggested_entry_price,
      rec.suggested_stop_loss,
      rec.suggested_take_profit,
      rec.order_type,
      JSON.stringify(rec.signals),
      rec.expires_at,
    ]
  );
  return id;
}

export async function listActiveRecommendations(
  db: D1Client,
  profileId?: string,
  symbol?: string
): Promise<Recommendation[]> {
  let query = "SELECT * FROM recommendations WHERE status = 'active'";
  const params: unknown[] = [];

  if (profileId) {
    query += " AND profile_id = ?";
    params.push(profileId);
  }
  if (symbol) {
    query += " AND symbol = ?";
    params.push(symbol.toUpperCase());
  }

  query += " ORDER BY confidence DESC";
  const rows = await db.execute<RecommendationRow>(query, params);
  return rows.map(rowToRecommendation);
}

export async function markRecommendationExecuted(db: D1Client, id: string, price: number): Promise<void> {
  await db.run("UPDATE recommendations SET status = 'executed', executed_at = ?, executed_price = ? WHERE id = ?", [
    nowISO(),
    price,
    id,
  ]);
}

export async function dismissRecommendation(db: D1Client, id: string): Promise<void> {
  await db.run("UPDATE recommendations SET status = 'dismissed' WHERE id = ?", [id]);
}

export async function expireStaleRecommendations(db: D1Client): Promise<number> {
  const result = await db.run(
    "UPDATE recommendations SET status = 'expired' WHERE status = 'active' AND expires_at < ?",
    [nowISO()]
  );
  return result.meta.changes ?? 0;
}

// ── Position Tags ──

interface PositionTagRow {
  id: string;
  symbol: string;
  profile_id: string;
  entry_order_id: string;
  qty: number;
  entry_price: number;
  opened_at: string;
  closed_at: string | null;
}

export async function createPositionTag(
  db: D1Client,
  tag: Omit<PositionTag, "id" | "opened_at" | "closed_at">
): Promise<string> {
  const id = generateId();
  await db.run(
    `INSERT INTO position_tags (id, symbol, profile_id, entry_order_id, qty, entry_price)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, tag.symbol, tag.profile_id, tag.entry_order_id, tag.qty, tag.entry_price]
  );
  return id;
}

export async function getOpenPositionTags(db: D1Client, profileId: string): Promise<PositionTag[]> {
  return db.execute<PositionTagRow>(
    "SELECT * FROM position_tags WHERE profile_id = ? AND closed_at IS NULL ORDER BY opened_at",
    [profileId]
  );
}

export async function getPositionTagsBySymbol(db: D1Client, symbol: string, profileId: string): Promise<PositionTag[]> {
  return db.execute<PositionTagRow>(
    "SELECT * FROM position_tags WHERE symbol = ? AND profile_id = ? AND closed_at IS NULL",
    [symbol, profileId]
  );
}

export async function closePositionTag(db: D1Client, id: string): Promise<void> {
  await db.run("UPDATE position_tags SET closed_at = ? WHERE id = ?", [nowISO(), id]);
}

export async function updatePositionTagQty(db: D1Client, id: string, newQty: number): Promise<void> {
  await db.run("UPDATE position_tags SET qty = ? WHERE id = ?", [newQty, id]);
}

export async function countOpenPositions(db: D1Client, profileId: string): Promise<number> {
  const row = await db.executeOne<{ count: number }>(
    "SELECT COUNT(DISTINCT symbol) as count FROM position_tags WHERE profile_id = ? AND closed_at IS NULL",
    [profileId]
  );
  return row?.count ?? 0;
}
