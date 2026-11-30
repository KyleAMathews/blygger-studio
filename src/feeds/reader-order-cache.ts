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
  // Reading also fences source changes when preparation began without a
  // ranking-state row, leaving fallback inputs at zero. Use that snapshot's
  // generation nullness: a peer can create the row before this batch runs.
  const current = `EXISTS (SELECT 1 FROM change_state c
    LEFT JOIN reading_order_state r ON r.id = c.id
    WHERE c.id = 1 AND c.epoch = ? AND COALESCE(r.inputs, 0) = ? AND (? IS NOT NULL OR c.reading = ?) AND r.generation IS NOT ?)`;
  const publish = (sql: string, ...values: unknown[]) =>
    db.prepare(sql).bind(...values, state.epoch, state.inputs, state.generation, state.reading, generation);
  // D1's string limit applies to encoded bytes, including JSON escapes. A
  // single row can fit as individual cells while its JSON exceeds that limit.
  const valueLimit = 2_000_000, encoder = new TextEncoder();
  type Chunk = { json: string } | { row: unknown[] };
  const chunks = (values: unknown[][]): Chunk[] => {
    const result: Chunk[] = [];
    let pending: unknown[][] = [], bytes = 2;
    const flush = () => {
      const json = JSON.stringify(pending);
      result.push(encoder.encode(json).length > valueLimit ? { row: pending[0] } : { json });
      pending = []; bytes = 2;
    };
    for (const row of values) {
      const size = encoder.encode(JSON.stringify(row)).length;
      if (pending.length && bytes + 1 + size > valueLimit) flush();
      bytes += size + (pending.length ? 1 : 0);
      pending.push(row);
    }
    if (pending.length) flush();
    return result;
  };
  const insert = (chunk: Chunk) => 'row' in chunk
    ? publish(`INSERT INTO reading_order (source, sub, id, position) SELECT ?, ?, ?, ? WHERE ${current}
      ON CONFLICT (source, sub, id) DO UPDATE SET position = excluded.position`, ...chunk.row)
    : publish(`INSERT INTO reading_order (source, sub, id, position)
      SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]') FROM json_each(?)
      WHERE ${current}
      ON CONFLICT (source, sub, id) DO UPDATE SET position = excluded.position`, chunk.json);
  const remove = (chunk: Chunk) => 'row' in chunk
    ? publish(`DELETE FROM reading_order WHERE source = ? AND sub = ? AND id = ? AND ${current}`, ...chunk.row)
    : publish(`DELETE FROM reading_order WHERE (source, sub, id) IN
      (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?))
      AND ${current}`, chunk.json);
  await db.batch([
    ...chunks(removed).map(remove),
    ...chunks(changed).map(insert),
    publish(`INSERT INTO reading_order_state (id, generation) SELECT 1, ? WHERE ${current}
      ON CONFLICT (id) DO UPDATE SET generation = excluded.generation`, generation),
  ]);
}
