/**
 * This oracle owns the Updates tab: `staleReport(db)`'s list of every public
 * thread with a stale or blocking quote, stalest first, found without
 * examining threads whose quotes are all current; its counts by status; and
 * the page's split into needs you and stale now. It owns `staleCandidates`,
 * `rankStale`, `staleTotals` and `summarize` in `src/freshness.ts`, and
 * `src/stale-split.ts#splitStale`.
 *
 * ```ts
 * await staleThreads(db) // → exactly the full scan's list: threadFreshness on every public thread, kept when stale || blocking, sorted
 * await staleThreads(db) // → reads nothing about a thread whose every quote is current
 * (await staleReport(db)).summary // → the full scan's quotes counted by status, its list's length as affected
 * splitStale(list) // → needs you: threads with a blocking quote; stale now: the rest; each in list order
 * ```
 *
 * Why can a fast list not simply ask "is the quote's target ahead of the
 * version I baked?" A quote also stops being current when its target goes
 * *behind* or away: a withdrawn source, an origin's withdrawal with an older
 * pin retained, or a second subscription importing the same id, which makes
 * the id ambiguous. Each of those is listed by the full scan (`retained` is
 * examined but not listed), and a candidate test that only compares versions
 * misses the ones that do not resolve at all.
 *
 * The full scan is the reference: `threadFreshness` over every public thread,
 * newest first, kept when it has a stale or blocking quote, then sorted by
 * versions missed, stale quotes and blocking quotes, recency breaking ties.
 * Session 93 measured it at about 34 s on a blyg of 329 threads (one D1 round
 * trip or more per quote). The candidates are the threads whose live version
 * holds a quote that does not resolve to the version it baked; only those
 * are examined.
 *
 * Law "the index changes nothing" (`staleThreads equals the full scan`): for
 * every history of own publishes, republishes and withdrawals, imported new
 * versions and withdrawals with and without a retained pin, a second
 * subscription importing the same id, and thread withdrawals, `staleThreads`
 * returns the full scan's reports, in its order. Authority: the quote
 * refresh plan (blygger-spec docs/quote-refresh-plan.md §3.1, "threadFreshness
 * stays the authority … the index only finds candidates") and freshness.ts's
 * header (the report cannot drift from what publish does).
 *
 * Law "work follows stale threads" (`examines only threads with a quote not
 * current`): for every such history, no thread whose quotes are all current
 * is examined. Authority: ROADMAP row 170 and the plan's §2 ("fix by
 * construction, not by paging the same scan"); Decision by Venkat Rao (GitHub
 * vgururao), 2026-12-06: both laws, and a query over the stored
 * transclusions in place of a quote table.
 *
 * Law "the summary counts the full scan": for every such history, the
 * summary's totals and its count of each status equal those over the full
 * scan's quotes, and `affected` is the full scan's list length. A quote
 * outside every candidate counts as current, which is law 2's other half.
 * Law "needs you and stale now partition the list": `needsYou` holds exactly
 * the listed threads with a blocking quote and `staleNow` the rest, each in
 * the list's order. Authority for both: the plan's §5 (the Updates page) and
 * Decision by Venkat Rao (GitHub vgururao), 2026-12-06: both laws, Runs and
 * Flagged left to the daemon (step 3).
 *
 * How the oracle knows: each history builds its own sources and threads
 * through the owner API and the import tables, so earlier histories' rows
 * do not interfere; both observations are restricted to this history's
 * threads, which keeps their relative order. The driver hands `staleThreads`
 * a database that records every value bound into a statement. Threads are
 * never quote targets here, so a thread's id bound anywhere means that thread
 * was examined. The recompute runs on the unwatched database. Counts are
 * global, so the driver takes the summary before the history and after it;
 * earlier histories' threads do not change, so the difference is this
 * history's share.
 *
 * Limits: the list is database-only, so `behind` (an origin ahead of its
 * import) arises in neither path. Threads quoting threads, and cycles
 * (publish refuses them), are not generated, because a thread target's id
 * is bound when its quoter is examined. Private and draft targets are not
 * generated: a published source is never lowered to private.
 */
import { env } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass, violation, type Observation } from '@tanstack/oracles';
import { createSubscription } from '../src/importer/store.ts';
import { splitStale } from '../src/stale-split.ts';
import { staleReport, staleThreads, threadFreshness, type StaleSummary, type ThreadFreshness } from '../src/freshness.ts';
import type { ItemRow } from '../src/types.ts';
import { apiJson, login } from './helpers.ts';

// ---- Histories -------------------------------------------------------------
// Four sources (two own fragments, two imported items) and up to three threads.
// An instruction is decoded against the tracked state into a legal action, or
// dropped; legality lives here, never in a filter after generation.
type Instruction = { op: number; a: number; b: number; flag: boolean };
const instruction = fc.record({ op: fc.integer({ min: 0, max: 9 }), a: fc.nat(2), b: fc.integer({ min: 1, max: 15 }), flag: fc.boolean() });
const histories = fc.array(instruction, { minLength: 1, maxLength: 8 });

type Source = 0 | 1 | 2 | 3; // 0, 1 own fragments; 2, 3 imported items
type Quote = { source: Source; partial: boolean };
type Action =
  | { op: 'publish thread'; thread: number; quotes: Quote[] }
  | { op: 'republish thread'; thread: number }
  | { op: 'withdraw thread'; thread: number }
  | { op: 'republish own'; source: Source; keep: boolean }
  | { op: 'withdraw own'; source: Source }
  | { op: 'import version'; source: Source; keep: boolean }
  | { op: 'import withdrawal'; source: Source; retain: boolean }
  | { op: 'second subscription'; source: Source }
  | { op: 'ignored copy'; source: Source; via: 'hopper' | 'rss' };
type Plan = { actions: Action[] };

// What a republish of a quote would find, tracked from the plan alone.
type Row = { version: number; passage: boolean; tombstone: boolean; retained: number | null };
type State = {
  own: { version: number; passage: boolean; withdrawn: boolean }[];
  imported: { row: Row; second: { version: number; passage: boolean } | null }[];
  threads: ({ quotes: Quote[]; withdrawn: boolean } | null)[];
};
const fresh = (): State => ({
  own: [0, 1].map(() => ({ version: 1, passage: true, withdrawn: false })),
  imported: [0, 1].map(() => ({ row: { version: 1, passage: true, tombstone: false, retained: null }, second: null })),
  threads: [null, null, null],
});
/** The version and passage a quote of `source` resolves to, or null when it does not resolve. */
function target(state: State, source: Source): { passage: boolean } | null {
  if (source < 2) { const own = state.own[source]; return own.withdrawn ? null : { passage: own.passage }; }
  const { row, second } = state.imported[source - 2];
  const usable = [...(!row.tombstone || row.retained !== null ? [{ passage: row.tombstone ? true : row.passage }] : []), ...(second ? [second] : [])];
  return usable.length === 1 ? usable[0] : null;
}
const quotable = (state: State, q: Quote) => { const t = target(state, q.source); return !!t && (!q.partial || t.passage); };

function apply(state: State, action: Action): void {
  switch (action.op) {
    case 'publish thread': state.threads[action.thread] = { quotes: action.quotes, withdrawn: false }; break;
    case 'republish thread': break;
    case 'withdraw thread': state.threads[action.thread]!.withdrawn = true; break;
    case 'republish own': state.own[action.source].version++; state.own[action.source].passage = action.keep; break;
    case 'withdraw own': state.own[action.source].withdrawn = true; break;
    case 'import version': { const r = state.imported[action.source - 2].row; r.version++; r.passage = action.keep; break; }
    case 'import withdrawal': { const r = state.imported[action.source - 2].row; r.version++; r.tombstone = true; r.retained = action.retain ? 1 : null; break; }
    case 'second subscription': { const i = state.imported[action.source - 2]; i.second = { version: i.row.version, passage: i.row.passage }; break; }
    case 'ignored copy': break; // resolution never reads hopper or L0 rows (resolveTarget)
  }
}

function decode(ins: Instruction, state: State): Action | null {
  const thread = ins.a, own = (ins.a % 2) as Source, imported = (2 + (ins.a % 2)) as Source;
  const t = state.threads[thread];
  switch (ins.op) {
    case 0: {
      if (t) return null;
      const quotes = ([0, 1, 2, 3] as Source[]).filter(s => ins.b & (1 << s)).map(source => ({ source, partial: ins.flag })).filter(q => quotable(state, q));
      return { op: 'publish thread', thread, quotes };
    }
    case 1: return !state.own[own].withdrawn ? { op: 'republish own', source: own, keep: ins.flag } : null;
    case 2: return !state.own[own].withdrawn ? { op: 'withdraw own', source: own } : null;
    case 3: { const r = state.imported[imported - 2].row; return !r.tombstone ? { op: 'import version', source: imported, keep: ins.flag } : null; }
    case 4: { const r = state.imported[imported - 2].row; return !r.tombstone ? { op: 'import withdrawal', source: imported, retain: ins.flag } : null; }
    case 5: { const i = state.imported[imported - 2]; return !i.second && !i.row.tombstone ? { op: 'second subscription', source: imported } : null; }
    case 6: return t && !t.withdrawn ? { op: 'withdraw thread', thread } : null;
    case 7: return t && !t.withdrawn && t.quotes.every(q => quotable(state, q)) ? { op: 'republish thread', thread } : null;
    case 8: return { op: 'ignored copy', source: imported, via: 'hopper' };
    case 9: return { op: 'ignored copy', source: imported, via: 'rss' };
  }
  return null;
}
function resolve(history: Instruction[]): Plan {
  const state = fresh(), actions: Action[] = [];
  for (const ins of history) { const action = decode(ins, state); if (action) { apply(state, action); actions.push(action); } }
  return { actions };
}

// ---- Driver ----------------------------------------------------------------
let run = 0;
const ownText = (v: number, passage: boolean) => passage ? `Keep v${v}. Drop.` : `Keep v${v}.`;

/** A database whose statements record every value bound into them. */
function watched(db: D1Database, bound: Set<unknown>): D1Database {
  const statement = (s: D1PreparedStatement): D1PreparedStatement => new Proxy(s, {
    get(t, p) {
      if (p === 'bind') return (...values: unknown[]) => { for (const v of values) bound.add(v); return statement(t.bind(...values)); };
      const v = Reflect.get(t, p); return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  return new Proxy(db, {
    get(t, p) {
      if (p === 'prepare') return (sql: string) => statement(t.prepare(sql));
      const v = Reflect.get(t, p); return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

async function driver({ actions }: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const n = ++run, cookie = await login();
  let copies = 0;
  // Earlier histories' threads stay as they were, so this history's share of the counts is the change.
  const before = (await staleReport(env.DB)).summary;
  const ok = async (method: string, path: string, body?: unknown) => {
    const res = await apiJson(cookie, method, `/blyg/api${path}`, body);
    if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(res.json)}`);
    return res.json;
  };
  const state = fresh(), own: string[] = [], remote: string[] = [], threads: (string | null)[] = [null, null, null], counters = [0, 0, 0];
  try {
    for (const text of [ownText(1, true), ownText(1, true)]) {
      const id = (await ok('POST', '/items', { contentMd: text })).id as string;
      await ok('POST', `/items/${id}/publish`, {}); own.push(id);
    }
    const origin = `https://o${n}.example/`, second = `https://d${n}.example/`;
    const sub = await createSubscription(env.DB, { kind: 'blyg', origin, feedUrl: `${origin}feed.xml`, title: 'Them' });
    for (const j of [0, 1]) {
      const id = String(n).padStart(24, '0') + 'q' + 'rs'[j]; remote.push(id);
      await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0) VALUES (?, ?, 'fragment', 'current', 1, '2026-12-01T00:00:00Z', ?, ?, 0)")
        .bind(sub.id, id, ownText(1, true), `<p>${ownText(1, true)}</p>`).run();
    }
    const idOf = (s: Source) => s < 2 ? own[s] : remote[s - 2];
    const threadText = (k: number, quotes: Quote[]) => [...quotes.map(q => q.partial ? `![[${idOf(q.source)}]]\n> Drop.` : `![[${idOf(q.source)}]]`), `Comment ${k} r${counters[k]}.`].join('\n\n');
    for (const action of actions) {
      switch (action.op) {
        case 'publish thread': {
          const id = (await ok('POST', '/items', { kind: 'thread', contentMd: threadText(action.thread, action.quotes) })).id as string;
          await ok('POST', `/items/${id}/publish`, {}); threads[action.thread] = id; break;
        }
        case 'republish thread': {
          const id = threads[action.thread]!; counters[action.thread]++;
          await ok('PATCH', `/items/${id}`, { contentMd: threadText(action.thread, state.threads[action.thread]!.quotes) });
          await ok('POST', `/items/${id}/publish`, {}); break;
        }
        case 'withdraw thread': await ok('POST', `/items/${threads[action.thread]}/withdraw`, {}); break;
        case 'republish own': {
          const id = own[action.source];
          await ok('PATCH', `/items/${id}`, { contentMd: ownText(state.own[action.source].version + 1, action.keep) });
          await ok('POST', `/items/${id}/publish`, {}); break;
        }
        case 'withdraw own': await ok('POST', `/items/${own[action.source]}/withdraw`, {}); break;
        case 'import version': {
          const r = state.imported[action.source - 2].row, text = ownText(r.version + 1, action.keep);
          await env.DB.prepare("UPDATE imported_items SET version = version + 1, content_md = ?, content_html = ? WHERE subscription_id = ? AND remote_id = ?")
            .bind(text, `<p>${text}</p>`, sub.id, idOf(action.source)).run(); break;
        }
        case 'import withdrawal': {
          // A retained tombstone keeps the pinned version's bytes (0.2 §13.4); here the pin is v1.
          const html = action.retain ? `<p>${ownText(1, true)}</p>` : '';
          await env.DB.prepare("UPDATE imported_items SET state = 'tombstone', version = version + 1, pinned_version_retained = ?, content_md = ?, content_html = ? WHERE subscription_id = ? AND remote_id = ?")
            .bind(action.retain ? 1 : null, action.retain ? ownText(1, true) : '', html, sub.id, idOf(action.source)).run(); break;
        }
        case 'ignored copy': {
          // The same id through a hopper feed, or as a plain RSS (L0) row: both are other rows a careless lookup would count.
          const r = state.imported[action.source - 2].row, text = ownText(r.version, r.passage), at = `https://${action.via}${n}-${++copies}.example/`;
          const other = await createSubscription(env.DB, action.via === 'hopper'
            ? { kind: 'blyg', origin: at, feedUrl: `${at}h/x/feed.xml`, title: 'Hopper', hopperFeed: `${at}h/x/feed.xml` }
            : { kind: 'rss', origin: at, feedUrl: `${at}feed.xml`, title: 'RSS' });
          await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0) VALUES (?, ?, 'fragment', 'current', ?, '2026-12-01T00:00:00Z', ?, ?, ?)")
            .bind(other.id, idOf(action.source), r.version + 5, text, `<p>${text}</p>`, action.via === 'rss' ? 1 : 0).run(); break;
        }
        case 'second subscription': {
          const r = state.imported[action.source - 2].row, text = ownText(r.version, r.passage);
          const other = await createSubscription(env.DB, { kind: 'blyg', origin: second + action.source + '/', feedUrl: `${second}${action.source}/feed.xml`, title: 'Again' });
          await env.DB.prepare("INSERT INTO imported_items (subscription_id, remote_id, kind, state, version, observed_at, content_md, content_html, l0) VALUES (?, ?, 'fragment', 'current', ?, '2026-12-01T00:00:00Z', ?, ?, 0)")
            .bind(other.id, idOf(action.source), r.version, text, `<p>${text}</p>`).run(); break;
        }
      }
      apply(state, action);
    }
    const mine = new Set(threads.filter((id): id is string => !!id));
    // Ids and origins are fresh per run; observations name them by their role,
    // so two runs of one history give the same trace.
    const names = new Map<string, string>([...own.map((id, i) => [id, `own ${i}`] as const), ...remote.map((id, i) => [id, `imported ${i}`] as const), ...threads.flatMap((id, k) => id ? [[id, `thread ${k}`] as const] : [])]);
    const named = (r: ThreadFreshness) => ({ ...r, id: names.get(r.id)!, quotes: r.quotes.map(q => ({ ...q, id: names.get(q.id) ?? q.id, ...(q.origin ? { origin: q.origin === origin ? 'origin' : 'second origin' } : {}) })) });
    // The full scan: every public thread, newest first, each examined.
    const all = await env.DB.prepare("SELECT * FROM items WHERE status = 'public' AND kind = 'thread' ORDER BY updated DESC, rowid DESC").all<ItemRow>();
    const scan: ThreadFreshness[] = [];
    for (const item of all.results) if (mine.has(item.id)) scan.push(await threadFreshness(env.DB, item));
    observe('full scan', scan.map(named));
    const bound = new Set<unknown>();
    observe('stale threads', (await staleThreads(watched(env.DB, bound))).filter(r => mine.has(r.id)).map(named));
    observe('examined threads', [...mine].filter(id => bound.has(id)).map(id => names.get(id)!).sort());
    const after = (await staleReport(env.DB)).summary;
    observe('summary change', Object.fromEntries(Object.keys(after).map(k => [k, after[k as keyof StaleSummary] - before[k as keyof StaleSummary]])));
    const split = splitStale((await staleThreads(env.DB)).filter(r => mine.has(r.id)).map(named));
    observe('updates page lists', { needsYou: split.needsYou.map(r => r.id), staleNow: split.staleNow.map(r => r.id) });
  } catch (error) { observe('operation error', error instanceof Error ? error.message : String(error)); }
}

// ---- Check -----------------------------------------------------------------
const EQUALS = 'staleThreads equals the full scan', WORK = 'examines only threads with a quote not current', COUNTS = 'the summary counts the full scan', SPLIT = 'needs you and stale now partition the list';
const value = (trace: readonly Observation[], checkpoint: string) => trace.find(o => o.checkpoint === checkpoint)?.value;

/** The full scan's list: kept when stale or blocking; a stable sort, so recency breaks ties. */
function listed(scan: ThreadFreshness[]): ThreadFreshness[] {
  return scan.filter(r => r.stale > 0 || r.blocking > 0).sort((a, b) => b.behind - a.behind || b.stale - a.stale || b.blocking - a.blocking);
}
function check(_plan: Plan, trace: readonly Observation[]) {
  const error = value(trace, 'operation error');
  if (error !== undefined) return violation('operation error', `the history could not be built: ${String(error)}`, EQUALS);
  const scan = value(trace, 'full scan') as ThreadFreshness[];
  const equal = differs('stale threads', EQUALS, value(trace, 'stale threads'), listed(scan));
  if (equal) return equal;
  const allCurrent = new Set(scan.filter(r => r.quotes.every(q => q.status === 'current')).map(r => r.id));
  const wasted = (value(trace, 'examined threads') as string[]).filter(id => allCurrent.has(id));
  const work = differs('examined threads', WORK, wasted, [], 'a thread whose quotes are all current was examined');
  if (work) return work;
  const quotes = scan.flatMap(r => r.quotes), of = (status: string) => quotes.filter(q => q.status === status).length;
  const counts: StaleSummary = { threads: scan.length, quotes: quotes.length, current: of('current'), refreshable: of('refreshable'), retained: of('retained'), passageMissing: of('passage-missing'), unresolvable: of('unresolvable'), affected: listed(scan).length };
  const summary = differs('summary change', COUNTS, value(trace, 'summary change'), counts);
  if (summary) return summary;
  const list = listed(scan);
  return differs('updates page lists', SPLIT, value(trace, 'updates page lists'), { needsYou: list.filter(r => r.blocking > 0).map(r => r.id), staleNow: list.filter(r => r.blocking === 0).map(r => r.id) }) ?? pass;
}

// ---- Reach -----------------------------------------------------------------
const STATES = ['thread with several quotes', 'thread with no quotes', 'republished thread current again', 'older thread further behind', 'current through a retained pin', 'ignored copies', 'own refreshable', 'imported refreshable', 'own passage missing', 'imported passage missing', 'own source withdrawn', 'imported source withdrawn', 'retained pin', 'ambiguous source', 'all-current thread', 'withdrawn thread', 'two listed threads'];
function reached({ actions }: Plan, trace: readonly Observation[]) {
  const out = new Set<string>(), scan = (value(trace, 'full scan') ?? []) as ThreadFreshness[];
  for (const report of scan) {
    if (report.quotes.length && report.quotes.every(q => q.status === 'current')) out.add('all-current thread');
    for (const q of report.quotes) {
      const where = q.origin ? 'imported' : 'own';
      if (q.status === 'refreshable') out.add(`${where} refreshable`);
      if (q.status === 'passage-missing') out.add(`${where} passage missing`);
      if (q.status === 'retained') out.add('retained pin');
      if (q.status === 'unresolvable' && /ambiguous/.test(q.reason ?? '')) out.add('ambiguous source');
      else if (q.status === 'unresolvable') out.add(q.origin || /withdrawn by origin/.test(q.reason ?? '') ? 'imported source withdrawn' : 'own source withdrawn');
    }
  }
  if (actions.some(a => a.op === 'republish thread') && scan.some(r => r.version > 1 && r.quotes.length && r.quotes.every(q => q.status === 'current'))) out.add('republished thread current again');
  if (scan.some(r => !r.quotes.length)) out.add('thread with no quotes');
  if (scan.some(r => r.quotes.length >= 2)) out.add('thread with several quotes');
  const list = listed(scan);
  if (list.length >= 2) out.add('two listed threads');
  // Sorting by versions missed reverses recency (the scan is newest first).
  if (list.some((r, i) => i > 0 && scan.indexOf(r) < scan.indexOf(list[i - 1]) && r.behind < list[i - 1].behind)) out.add('older thread further behind');
  const retained = new Set(actions.flatMap(a => a.op === 'import withdrawal' && a.retain ? [`imported ${a.source - 2}`] : []));
  if (scan.some(r => r.quotes.some(q => q.status === 'current' && retained.has(q.id)))) out.add('current through a retained pin');
  if (actions.some(a => a.op === 'ignored copy' && a.via === 'hopper') && actions.some(a => a.op === 'ignored copy' && a.via === 'rss')) out.add('ignored copies');
  if (actions.some(a => a.op === 'withdraw thread')) out.add('withdrawn thread');
  return out;
}

// ---- Constructed histories -------------------------------------------------
const I = (op: number, a: number, b: number, flag: boolean): Instruction => ({ op, a, b, flag });
const constructed = [
  { name: 'one thread quoting an own and an imported source', enters: ['thread with several quotes', 'own refreshable', 'all-current thread'], build: () => [I(0, 0, 5, false), I(0, 1, 2, false), I(1, 0, 1, true)] },
  // Its only source is withdrawn first, so the thread publishes with no quote.
  { name: 'a thread with no quotes beside a stale one', enters: ['thread with no quotes', 'own refreshable'], build: () => [I(2, 1, 1, false), I(0, 0, 2, false), I(0, 1, 1, false), I(1, 0, 1, true)] },
  { name: 'republished to current after its first version went stale', enters: ['republished thread current again', 'all-current thread', 'own refreshable'], build: () => [I(0, 0, 1, false), I(1, 0, 1, true), I(7, 0, 1, false), I(0, 1, 2, false), I(1, 1, 1, true)] },
  { name: 'older thread further behind', enters: ['older thread further behind', 'own refreshable', 'two listed threads'], build: () => [I(0, 0, 1, false), I(1, 0, 1, true), I(1, 0, 1, true), I(0, 1, 2, false), I(1, 1, 1, true)] },
  { name: 'withdrawn by origin, the quoted pin retained', enters: ['current through a retained pin', 'all-current thread'], build: () => [I(0, 0, 4, false), I(4, 0, 1, true)] },
  { name: 'hopper and RSS copies of a quoted id', enters: ['ignored copies', 'all-current thread'], build: () => [I(0, 0, 4, true), I(8, 0, 1, false), I(9, 0, 1, false)] },
  { name: 'own source republished beside a current thread', enters: ['own refreshable', 'all-current thread', 'two listed threads'], build: () => [I(0, 0, 1, false), I(0, 1, 2, false), I(0, 2, 1, true), I(1, 0, 1, true)] },
  { name: 'imported source moves on', enters: ['imported refreshable', 'all-current thread'], build: () => [I(0, 0, 4, false), I(0, 1, 8, false), I(3, 0, 1, true)] },
  { name: 'quoted passages removed', enters: ['own passage missing', 'imported passage missing', 'two listed threads'], build: () => [I(0, 0, 1, true), I(0, 1, 4, true), I(1, 0, 1, false), I(3, 0, 1, false)] },
  { name: 'sources withdrawn', enters: ['own source withdrawn', 'imported source withdrawn', 'two listed threads'], build: () => [I(0, 0, 1, false), I(0, 1, 4, false), I(2, 0, 1, false), I(4, 0, 1, false)] },
  { name: 'withdrawn with an older pin retained', enters: ['retained pin', 'imported refreshable'], build: () => [I(0, 0, 4, false), I(3, 0, 1, true), I(7, 0, 1, false), I(0, 1, 8, false), I(3, 1, 1, true), I(4, 0, 1, true)] },
  { name: 'same id from a second subscription', enters: ['ambiguous source', 'all-current thread'], build: () => [I(0, 0, 4, false), I(0, 1, 8, false), I(5, 0, 1, false)] },
  { name: 'stale thread withdrawn', enters: ['withdrawn thread', 'own refreshable'], build: () => [I(0, 0, 1, false), I(0, 1, 1, false), I(1, 0, 1, true), I(6, 0, 1, false)] },
];

oracleProperty({
  id: 'stale-threads',
  owns: ['src/freshness.ts#staleCandidates', 'src/freshness.ts#rankStale', 'src/freshness.ts#staleTotals', 'src/freshness.ts#summarize', 'src/stale-split.ts#splitStale'],
  law: {
    statement: 'For every history of own publishes, republishes and withdrawals, imported new versions and withdrawals with and without a retained pin, a second subscription importing the same id, and thread withdrawals, staleThreads returns exactly the full scan\'s reports in its order (threadFreshness on every public thread, kept when stale or blocking, sorted by versions missed, stale quotes, blocking quotes, recency), and examines no thread whose quotes are all current; the summary counts the full scan\'s quotes by status, with the list\'s length as affected; needs you holds exactly the listed threads with a blocking quote and stale now the rest, in list order.',
    authority: 'blygger-spec docs/quote-refresh-plan.md §2 and §3.1 (threadFreshness stays the authority; the index only finds candidates); src/freshness.ts header; §5 (the Updates page); Decision by Venkat Rao (GitHub vgururao), 2026-12-06: the four laws, and a query over stored transclusions in place of a quote table.',
    limits: 'Database-only, so `behind` arises in neither path. No thread is a quote target (a target thread\'s id is bound when its quoter is examined), so no cycles. No private or draft targets: a published source is never lowered to private. Two own fragments, two imported items, three threads, eight instructions.',
  },
  histories: { arbitrary: histories, runs: 6, fixedSeeds: [20261206], states: STATES, constructed },
  resolve, model: () => null, driver, reached, check, timeout: 60_000,
  calibrations: [
    { name: 'a stale thread left off the list', law: EQUALS, history: { constructed: 'sources withdrawn' }, corrupt: trace => trace.map(o => o.checkpoint === 'stale threads' ? { ...o, value: (o.value as unknown[]).slice(1) } : o) },
    { name: 'listed in the wrong order', law: EQUALS, history: { constructed: 'quoted passages removed' }, corrupt: trace => trace.map(o => o.checkpoint === 'stale threads' ? { ...o, value: [...(o.value as unknown[])].reverse() } : o) },
    { name: 'a refreshable quote counted as current', law: COUNTS, history: { constructed: 'own source republished beside a current thread' }, corrupt: trace => trace.map(o => o.checkpoint === 'summary change' ? { ...o, value: { ...(o.value as object), refreshable: (o.value as StaleSummary).refreshable - 1, current: (o.value as StaleSummary).current + 1 } } : o) },
    { name: 'a blocked thread in stale now', law: SPLIT, history: { constructed: 'sources withdrawn' }, corrupt: trace => trace.map(o => o.checkpoint === 'updates page lists' ? { ...o, value: { needsYou: [], staleNow: [...(o.value as { needsYou: string[]; staleNow: string[] }).needsYou, ...(o.value as { needsYou: string[]; staleNow: string[] }).staleNow] } } : o) },
    { name: 'an all-current thread examined', law: WORK, history: { constructed: 'own source republished beside a current thread' }, corrupt: trace => { const scan = value(trace, 'full scan') as ThreadFreshness[]; const current = scan.find(r => r.quotes.length && r.quotes.every(q => q.status === 'current'))!; return trace.map(o => o.checkpoint === 'examined threads' ? { ...o, value: [...(o.value as string[]), current.id] } : o); } },
  ],
});
