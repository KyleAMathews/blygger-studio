// The same blyg under two addresses (ROADMAP row 134): a workers.dev host
// beside its custom domain, say, or a mirror. Item ids are 128 random bits, so
// two blyg subscriptions that hold one id hold one blyg. A second copy imports
// every item twice and makes references to those ids ambiguous (the stub path
// already refuses them), so subscribing refuses it, as blygger.com's directory
// does, and the daily tick flags pairs that are already here.
//
// Only a blyg's own items count: hopper subscriptions hold L0 rows (§16.12
// rule 6) and RSS rows carry synthetic ids.
import { indexUrl, type Surface } from "../surface.ts";
import type { SubscriptionRow } from "../types.ts";
import type { FetchLike } from "./http.ts";
import { appendFlag } from "./store.ts";

/** How many of the index's ids are compared; one shared id is enough, and the newest are the likeliest held. */
export const SAME_BLYG_SAMPLE = 50;

/** Up to `limit` item ids from a blyg's archive index, or none when it cannot be read. */
export async function archiveIds(origin: string, surface: Surface | null, fetchFn: FetchLike, limit = SAME_BLYG_SAMPLE): Promise<string[]> {
  try {
    const res = await fetchFn(indexUrl(origin, surface));
    if (!res.ok) return [];
    const items = (JSON.parse(await res.text()) as { items?: unknown })?.items;
    if (!Array.isArray(items)) return [];
    return items
      .map((it) => (it && typeof it === "object" ? (it as { id?: unknown }).id : undefined))
      .filter((id): id is string => typeof id === "string")
      .slice(-limit);
  } catch {
    return [];
  }
}

const BLYG_ROWS = "ii.l0 = 0 AND s.kind = 'blyg' AND s.hopper_feed IS NULL";

/** The blyg subscription that already holds any of these ids, or null. */
export async function subscriptionHolding(db: D1Database, ids: string[]): Promise<SubscriptionRow | null> {
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const row = await db
      .prepare(`SELECT s.* FROM imported_items ii JOIN subscriptions s ON s.id = ii.subscription_id
        WHERE ii.remote_id IN (${chunk.map(() => "?").join(", ")}) AND ${BLYG_ROWS} LIMIT 1`)
      .bind(...chunk)
      .first<SubscriptionRow>();
    if (row) return row;
  }
  return null;
}

/** The refusal's wording, shared by subscribe and the flag. */
export const sameBlygAs = (sub: Pick<SubscriptionRow, "title" | "origin">) =>
  `the same blyg as ${sub.title ? `${sub.title} (${sub.origin})` : sub.origin}: its items have the same ids`;

/**
 * Flags each blyg subscription that shares an item id with another, on both
 * of the pair; the flag log keeps one entry while the detail is unchanged.
 * Which address to keep is the owner's choice. Returns the pairs found.
 */
export async function flagSameBlygPairs(db: D1Database): Promise<[string, string][]> {
  const rows = (
    await db
      .prepare(`SELECT DISTINCT a.subscription_id AS a, b.subscription_id AS b
        FROM imported_items a JOIN imported_items b ON b.remote_id = a.remote_id AND b.subscription_id > a.subscription_id
        JOIN subscriptions sa ON sa.id = a.subscription_id JOIN subscriptions sb ON sb.id = b.subscription_id
        WHERE a.l0 = 0 AND b.l0 = 0 AND sa.kind = 'blyg' AND sb.kind = 'blyg' AND sa.hopper_feed IS NULL AND sb.hopper_feed IS NULL`)
      .all<{ a: string; b: string }>()
  ).results;
  if (!rows.length) return [];
  const subs = new Map(
    (await db.prepare("SELECT * FROM subscriptions WHERE kind = 'blyg'").all<SubscriptionRow>()).results.map((s) => [s.id, s]),
  );
  for (const { a, b } of rows) {
    await appendFlag(db, a, "same-blyg", sameBlygAs(subs.get(b)!));
    await appendFlag(db, b, "same-blyg", sameBlygAs(subs.get(a)!));
  }
  return rows.map(({ a, b }) => [a, b]);
}
