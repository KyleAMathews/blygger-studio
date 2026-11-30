/** Derived reader positions; the ranking algorithm lives in reader-order.ts. */
import { loadReaderHistory, readerPositions } from './reader-order.ts';

/**
 * Make `reading_order` current at the ranking inputs counter (migration 0056).
 * Reading's broader revision still expires cursors after presentation changes,
 * but those changes need no history reload or position rewrite. Epochs force a
 * rebuild after restore even if the ranking counter has the same value.
 */
export async function ensureReaderOrder(db: D1Database): Promise<void> {
  // Native D1 owns the epoch and monotonically increasing inputs counter.
  // A missing change_state row throws before source loading or any cache writes.
  const state = (await db.prepare(`SELECT c.epoch, c.reading, COALESCE(r.inputs, 0) AS inputs, r.generation
    FROM change_state c LEFT JOIN reading_order_state r ON r.id = c.id WHERE c.id = 1`)
    .first<{ epoch: string; reading: number; inputs: number; generation: string | null }>())!;
  const generation = JSON.stringify([state.epoch, state.inputs]);
  if (state.generation === generation) return;
  const { items, identities } = await loadReaderHistory(db);
  const rows = readerPositions(items).flatMap((key, position) => {
    const identity = identities.get(key);
    return identity ? [[identity.source, identity.sub, identity.id, position]] : [];
  });
  // Compare identities as tuples: IDs can contain separators, and an imported
  // item in two subscriptions is two positions. Read once per changed input,
  // then write only additions, removals and changed positions (#190).
  const previous = (await db.prepare('SELECT source, sub, id, position FROM reading_order')
    .all<{ source: string; sub: string; id: string; position: number }>()).results;
  const key = (row: unknown[]) => JSON.stringify(row.slice(0, 3));
  const positions = new Map(previous.map(row => [JSON.stringify([row.source, row.sub, row.id]), row.position]));
  const next = new Set(rows.map(key));
  const removed = previous.filter(row => !next.has(JSON.stringify([row.source, row.sub, row.id])))
    .map(row => [row.source, row.sub, row.id]);
  const changed = rows.filter(row => positions.get(key(row)) !== row[3]);
  // Every mutation shares this guard inside the atomic batch. An older
  // builder must not overwrite newer positions after another reader prepares.
  // Reading also fences source changes when a missing ranking-state row would
  // leave its fallback inputs at zero. It does not widen the reuse key.
  const current = `EXISTS (SELECT 1 FROM change_state c
    LEFT JOIN reading_order_state r ON r.id = c.id
    WHERE c.id = 1 AND c.epoch = ? AND COALESCE(r.inputs, 0) = ? AND c.reading = ? AND r.generation IS NOT ?)`;
  const publish = (sql: string, ...values: unknown[]) =>
    db.prepare(sql).bind(...values, state.epoch, state.inputs, state.reading, generation);
  const insert = (chunk: unknown[][]) =>
    publish(`INSERT INTO reading_order (source, sub, id, position)
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]') FROM json_each(?)
      WHERE ${current}
      ON CONFLICT (source, sub, id) DO UPDATE SET position = excluded.position`, JSON.stringify(chunk));
  const chunks = Array.from({ length: Math.ceil(changed.length / 500) }, (_, index) => changed.slice(index * 500, (index + 1) * 500));
  await db.batch([
    publish(`DELETE FROM reading_order WHERE (source, sub, id) IN
      (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?))
      AND ${current}`, JSON.stringify(removed)),
    ...chunks.map(insert),
    publish(`INSERT INTO reading_order_state (id, generation) SELECT 1, ? WHERE ${current}
      ON CONFLICT (id) DO UPDATE SET generation = excluded.generation`, generation),
  ]);
}
