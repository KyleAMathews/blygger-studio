/*
 * The shelf (#135): an owner-ordered list of items, such as living threads and
 * other blygs' posts worth keeping at hand, synced across clients. Studio-private
 * (migration 0044): nothing here reaches an item document, a feed, the manifest,
 * a public page or the static export.
 *
 * An entry names an item the way hopper membership does: { sub, remoteId }, with
 * sub OWN_SUBSCRIPTION ("~own") and remoteId the item id for one of the owner's
 * own items, else a subscription id and the imported item's remote id. A bare
 * id could not tell two origins apart.
 *
 * Rules, shared by GET and PUT:
 * - Any of this blyg's own items may be shelved: drafts (they have ids) and
 *   published items alike. Any imported item held under a subscription may be.
 * - An entry must resolve: an own item that is not withdrawn, or an imported
 *   item that is current or a tombstone with a retained pin (resolveTarget's
 *   rule). One that does not is omitted from GET and dropped by PUT. A discarded
 *   draft, an imported item no longer held, and every entry of a subscription
 *   that is deleted leave the shelf with their rows.
 * - PUT replaces the whole list. Entries that do not resolve, including any
 *   whose sub names no subscription, are dropped quietly, never refused, and a
 *   repeated entry keeps its first position; the response is the stored list,
 *   so a client sees what was kept.
 * - The list has a revision. A PUT must send expectedRevision and applies only
 *   when it matches; every successful PUT bumps it. There is no unconditional
 *   replace: the shelf exists for several clients, where one would undo another.
 * - The stored list holds at most SHELF_MAX entries, a technical ceiling rather
 *   than a product cap (Venkat, session 85). A replace keeps the first
 *   SHELF_MAX of its list once repeats are dropped, so when a token without
 *   owner:private replaces a full shelf, the hidden entries it cannot see keep
 *   their places and the overflow comes off the end of its own list.
 * - Private for good: the shelf never gains a public mode. A featured list on
 *   public pages would be its own presentation setting, not a flag here.
 */
import { OWN_SUBSCRIPTION } from './own-subscription.ts';
import { tupleRead } from './d1-tuples.ts';

import { SHELF_MAX } from './shelf-limits.ts';
export { SHELF_MAX };

export interface ShelfEntry { sub: string; remoteId: string }
export interface Shelf { entries: ShelfEntry[]; revision: number }

const REVISION = 'COALESCE((SELECT revision FROM shelf_revision WHERE id = 1), 0)';
// One resolution rule for reading, premerge slot allocation and atomic writes.
const resolvesSql = (sub: string, id: string) => `(((${sub}) = '${OWN_SUBSCRIPTION}' AND EXISTS(SELECT 1 FROM items i WHERE i.id = (${id}) AND i.status != 'withdrawn'))
  OR ((${sub}) != '${OWN_SUBSCRIPTION}' AND EXISTS(SELECT 1 FROM imported_items m JOIN subscriptions u ON u.id = m.subscription_id WHERE m.subscription_id = (${sub}) AND m.remote_id = (${id})
    AND (m.state = 'current' OR m.pinned_version_retained IS NOT NULL))))`;

const readStatements = (db: D1Database) => [
  db.prepare(`SELECT s.subscription_id, s.remote_id FROM shelf s
    WHERE ${resolvesSql('s.subscription_id', 's.remote_id')}
    ORDER BY s.position, s.subscription_id, s.remote_id`),
  db.prepare(`SELECT ${REVISION} AS revision`),
];
const shelfFrom = (rows: D1Result, revision: D1Result): Shelf => ({
  entries: (rows.results as { subscription_id: string; remote_id: string }[]).map(row => ({ sub: row.subscription_id, remoteId: row.remote_id })),
  revision: (revision.results[0] as { revision: number }).revision,
});

export async function readShelf(db: D1Database): Promise<Shelf> {
  const [rows, revision] = await db.batch(readStatements(db));
  return shelfFrom(rows, revision);
}

/** First position wins for a repeated entry: a Map keeps a key where it was first set. */
export function unique(entries: readonly ShelfEntry[]): ShelfEntry[] {
  return [...new Map(entries.map(entry => [JSON.stringify([entry.sub, entry.remoteId]), entry])).values()];
}

/** Resolving references in caller order, before they receive visible slots. */
export async function resolveShelfEntries(db: D1Database, entries: readonly ShelfEntry[]): Promise<ShelfEntry[]> {
  // Bind each identity separately. Encoded batches can exceed D1's
  // per-string limit even though every individual identifier fits.
  const { results } = await tupleRead<{ subscription_id: string; remote_id: string }>(
    db, entries.map(({ sub, remoteId }) => [sub, remoteId] as const),
    values => `WITH requested(subscription_id, remote_id) AS ${values}
      SELECT subscription_id, remote_id FROM requested
      WHERE ${resolvesSql('requested.subscription_id', 'requested.remote_id')}`,
  );
  const resolved = new Set(results.map(row => JSON.stringify([row.subscription_id, row.remote_id])));
  return entries.filter(({ sub, remoteId }) => resolved.has(JSON.stringify([sub, remoteId])));
}

/** Replace the list in one transaction. Undefined when expectedRevision is stale. */
export async function replaceShelf(db: D1Database, entries: readonly ShelfEntry[], expectedRevision: number): Promise<Shelf | undefined> {
  const guard = ` AND ${REVISION} = ?3`;
  const statements = [
    db.prepare(`DELETE FROM shelf WHERE 1 AND ${REVISION} = ?`).bind(expectedRevision),
    ...unique(entries).slice(0, SHELF_MAX).map(({ sub, remoteId }, position) => db.prepare(`INSERT INTO shelf(subscription_id, remote_id, position)
      SELECT ?1, ?2, ?4 WHERE ${resolvesSql('?1', '?2')}${guard}`).bind(sub, remoteId, expectedRevision, position)),
    db.prepare(`INSERT INTO shelf_revision(id, revision) SELECT 1, ${REVISION} + 1 WHERE 1 AND ${REVISION} = ?
      ON CONFLICT(id) DO UPDATE SET revision = excluded.revision`).bind(expectedRevision),
  ];
  // The read rides in the same transaction, so it is exactly what was stored.
  const results = await db.batch([...statements, ...readStatements(db)]);
  if (results[statements.length - 1].meta.changes) return shelfFrom(results[statements.length], results[statements.length + 1]);
}
