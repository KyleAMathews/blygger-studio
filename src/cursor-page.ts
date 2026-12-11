import { readChanges, type ChangeSnapshot } from './changes.ts';
import type { ChangeDomain, ChangeState } from './change-state.ts';

export const CURSOR_MAX = 8192;
type Key = string | number | null;
type Generation = { epoch: string; revisions: number[] };
type Cursor = { source: string; generation: Generation; after: Key[] | null; skip: number };
export type CursorQuery = { cursor?: string; limit?: string | number };
export type Page = { limit: number; nextCursor: string | null };
export interface CursorOrder { column: string; direction: 'asc' | 'desc' }
export interface CursorSource<Row, Result = Row> {
  name: string;
  filters?: unknown;
  domains: readonly ChangeDomain[];
  sql: string;
  binds?: readonly Key[];
  /** Aggregate sources must be evaluated once before filtering their page. */
  materialize?: boolean;
  /** Apply cursor ranges together when evaluating the source costs more than seeking each range. */
  combineRanges?: boolean;
  order: readonly CursorOrder[];
  /** Prepare derived source data only after validation, once per attempt. */
  prepare?: () => Promise<void>;
  project?: (rows: Row[]) => Result[] | Promise<Result[]>;
}
export class CursorPageError extends Error {
  constructor(readonly kind: 'invalid-input' | 'conflict', readonly code: 'invalid-input' | 'cursor-expired', message: string) { super(message); }
}
const invalid = () => new CursorPageError('invalid-input', 'invalid-input', 'Invalid cursor for this collection, filters, or order');
const expired = () => new CursorPageError('conflict', 'cursor-expired', 'Collection changed; restart from its first page');
const generation = (changes: ChangeState, domains: readonly ChangeDomain[]): Generation => ({ epoch: changes.epoch, revisions: domains.map(domain => changes.domains[domain]) });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function encode(value: unknown): string | null {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  // Do not allocate an oversized base64 string just to discover it cannot fit.
  if (bytes.length > Math.floor(CURSOR_MAX * 3 / 4)) return null;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const result = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return result;
}
function decode(raw: string): Cursor {
  if (!raw || raw.length > CURSOR_MAX || !/^[A-Za-z0-9_-]+$/.test(raw)) throw invalid();
  let value;
  try {
    const binary = atob(raw.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - raw.length % 4) % 4));
    // Cloudflare's type requires ignoreBOM, although the native option is optional.
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true } as ConstructorParameters<typeof TextDecoder>[1]).decode(Uint8Array.from(binary, char => char.charCodeAt(0))));
  } catch { throw invalid(); }
  const compact = Array.isArray(value);
  if (compact ? value.length !== 6 || value[0] !== 2 : value?.version !== 1) throw invalid();
  value = compact
    ? { source: value[1], generation: { epoch: value[2], revisions: value[3] }, after: value[4], skip: value[5] }
    : { ...value, skip: 0 };
  if (typeof value.source !== 'string' || !value.generation || typeof value.generation.epoch !== 'string' ||
      !Array.isArray(value.generation.revisions) || !value.generation.revisions.every((v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0) ||
      !(compact && value.after === null || Array.isArray(value.after) && value.after.every((v: unknown) => v === null || typeof v === 'string' || typeof v === 'number' && Number.isFinite(v))) ||
      !Number.isSafeInteger(value.skip) || value.skip < 0) throw invalid();
  return value;
}
async function sourceKey(source: Pick<CursorSource<unknown>, 'name' | 'filters' | 'order' | 'domains'>): Promise<string> {
  // Source declarations supply canonical filter tuples. SQL names never come from cursors.
  const bytes = new TextEncoder().encode(JSON.stringify([source.name, source.filters ?? null, source.order, source.domains]));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function column(name: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) throw new Error('Invalid cursor source column');
  return `"${name}"`;
}
/** Disjoint ranges let SQLite seek each matching index prefix. SQLite sorts
 * NULL first for ASC and last for DESC, so DESC's NULL tail is its own range.
 */
function afterRanges(order: readonly CursorOrder[], after: Key[]) {
  const ranges: { sql: string; binds: Key[] }[] = [];
  for (let i = 0; i < order.length; i++) {
    const { column: name, direction } = order[i], value = after[i], key = column(name);
    if (value === null && direction === 'desc') continue;
    const prefix = order.slice(0, i).map(entry => `${column(entry.column)} IS ?`);
    const prefixBinds = after.slice(0, i);
    const append = (comparison: string, binds: Key[] = []) => {
      ranges.push({ sql: [...prefix, comparison].join(' AND '), binds: [...prefixBinds, ...binds] });
    };
    if (value === null) append(`${key} IS NOT NULL`);
    else {
      append(`${key} ${direction === 'asc' ? '>' : '<'} ?`, [value]);
      if (direction === 'desc') append(`${key} IS NULL`);
    }
  }
  return ranges;
}

/** Read and project one bounded, totally ordered sequence page at one generation. */
export async function cursorPage<Row extends object, Result = Row>(
  db: D1Database,
  query: CursorQuery,
  source: CursorSource<Row, Result>,
  snapshot?: ChangeSnapshot,
): Promise<{ items: Result[]; page: Page }> {
  const limit = query.limit === undefined ? 100 : Number(query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new CursorPageError('invalid-input', 'invalid-input', 'limit must be an integer from 1 to 100');
  if (!source.order.length) throw new Error('Cursor source requires a unique total order');
  const identity = await sourceKey(source), cursor = query.cursor === undefined ? null : decode(query.cursor);
  if (cursor && (cursor.source !== identity || cursor.after !== null && cursor.after.length !== source.order.length)) throw invalid();
  const attempt = async (initial?: ChangeState) => {
    const before = generation(initial ?? await readChanges(db), source.domains);
    if (cursor && !same(cursor.generation, before)) throw expired();
    await source.prepare?.();
    const ranges = cursor?.after ? afterRanges(source.order, cursor.after) : null;
    const skip = cursor?.skip ?? 0;
    const order = source.order.map(entry => `${column(entry.column)} ${entry.direction.toUpperCase()}`).join(', ');
    // Keep source bindings once, and let each disjoint range use its index.
    // Materializing the CTE would force a scan of the full source on every page.
    // D1 limits compound SELECTs to five terms. Wider cursor orders keep
    // the equivalent OR predicate rather than exceeding that platform limit.
    const predicate = ranges ? ` WHERE ${ranges.length ? ranges.map(range => `(${range.sql})`).join(' OR ') : '0'}` : '';
    const sql = source.materialize
      ? `WITH cursor_source AS MATERIALIZED (${source.sql}) SELECT * FROM cursor_source${predicate} ORDER BY ${order} LIMIT ?`
      : ranges && ranges.length <= 5 && !source.combineRanges
      ? `WITH cursor_source AS NOT MATERIALIZED (${source.sql}) ${ranges.length
        ? ranges.map(range => `SELECT * FROM cursor_source WHERE ${range.sql}`).join(' UNION ALL ')
        : 'SELECT * FROM cursor_source WHERE 0'} ORDER BY ${order} LIMIT ?`
      : `SELECT * FROM (${source.sql}) cursor_source${predicate} ORDER BY ${order} LIMIT ?`;
    const rows = (await db.prepare(sql + (skip ? ' OFFSET ?' : ''))
      .bind(...(source.binds ?? []), ...(ranges?.flatMap(range => range.binds) ?? []), limit + 1, ...(skip ? [skip] : [])).all<Row>()).results;
    const selected = rows.slice(0, limit);
    // Projection may drain or reorder its argument; retain the selected sequence.
    const items = source.project ? await source.project([...selected]) : selected as unknown as Result[];
    const complete = await readChanges(db);
    const current = generation(complete, source.domains);
    if (!same(before, current)) return;
    let keys: unknown[] | undefined;
    // Every returned row must have supported sort keys, including rows before
    // the final boundary. Projection can mutate the selected source rows.
    for (const row of selected) keys = source.order.map(entry => {
      const value = (row as Record<string, unknown>)[entry.column];
      if (value !== null && typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))) throw new Error('Invalid collection cursor key');
      return value;
    });
    let nextCursor: string | null = null;
    if (rows.length > limit) {
      nextCursor = encode({ version: 1, source: identity, generation: before, after: keys });
      // A long sort tuple need not be copied into the continuation. Retain the
      // last bounded keyset boundary and count rows consumed beyond it. Source,
      // filters and generation remain bound, so that interval cannot move.
      // This compact header is smaller than v1 even with a safe-integer skip.
      // Once a tuple fits, v1 above resumes ordinary keyset seeks. Only a run of
      // oversized tuples pays for skipping earlier rows in that same interval.
      nextCursor ??= encode([2, identity, before.epoch, before.revisions, cursor?.after ?? null, skip + selected.length]);
      if (nextCursor === null) throw new Error('Collection key exceeds cursor bound');
    }
    const page = { limit, nextCursor };
    if (snapshot) snapshot.after = complete;
    return { items, page };
  };
  const first = await attempt(snapshot?.before);
  if (first) return first;
  if (cursor) throw expired();
  const retry = await attempt();
  if (!retry) throw expired();
  return retry;
}
