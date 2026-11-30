/**
 * Reading's derived-work law also holds through owner HTTP requests after
 * background activity and overlapping preparation. This oracle owns
 * ensureReaderOrder and the ranking-input triggers at each completed page.
 *
 * GET /api/reading?order=pace-layered // → current held entries
 * autosave(); poll(); GET /api/reading // → no position rewrite
 * read(); read() // → a late builder leaves already-current positions alone
 *
 * An orphan import cannot affect this reader until its subscription exists.
 * A builder whose peer already installed the same inputs has no positions left
 * to maintain. Correct bytes alone hide both full rewrites. For every history,
 * unchanged ranking inputs owe no derived writes; changed inputs may rebuild
 * linearly, while completed pages and generation-bound cursors stay correct. Recomputing an unchanged order
 * writes only the generation receipt.
 * Authority: the #170 derived-work decision by Kyle Mathews (KyleAMathews),
 * 2026-11-22, and #171's held-import and read-mark rules; docs/api.md.
 *
 * The model keeps an array of held arrivals, read marks, a cursor offset and
 * whether a source edit changed that array. None comes from cache receipts.
 * Size and activity repetitions vary independently. The grammar reconstructs
 * polling/autosave/mark walks, orphan attachment and detachment, cold retries,
 * and a delayed builder finishing after a current peer. Removing subscription
 * existence loses the orphan case; removing the overlap loses repeated writes;
 * removing failures loses retry eligibility. Counts 3..504, widths 1..2 and
 * 1..3 repetitions keep page boundaries reachable. Unknown actions and zero
 * widths are excluded. The existing core oracle retains its >500 witnesses.
 *
 * Native D1 records every read/write and physical binding call, including
 * source triggers, HTTP admission and drained scheduled work. Only work on
 * reading requests is bounded: background totals remain observations. The
 * existing 24-call hot budget is retained; the one HTTP write is admission,
 * required by operation-runner, rather than a free paired baseline. A second
 * relation checks the exact stored position sequence after each read.
 * Limits: local primary D1, unpinned first-version fragments, controlled
 * publication barriers and injected publication failure. Scan counts are
 * recorded without a constant scan bound. No daily quota, global single-flight,
 * browser scheduling, cloud billing or stale-age promise follows.
 */
import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import fc from 'fast-check';
import { vi } from 'vitest';
import { differs, oracleProperty, pass, violation } from '@tanstack/oracles';
import worker, { makeApp } from '../src/index.ts';
import { pollSubscription } from '../src/importer/poll.ts';
import { getSubscription } from '../src/importer/store.ts';
import { measureD1 } from '../test-oracles/d1-work.ts';
import { withOracleStorage } from './oracle-storage.ts';
import { BASE, login } from './helpers.ts';

const actions = ['read', 'page', 'autosave', 'mark', 'poll', 'cron', 'arrive', 'orphan', 'attach', 'detach', 'fail', 'overlap', 'no-order'] as const;
type Action = typeof actions[number];
type Plan = { size: number; width: number; rate: number; actions: Action[] };
type Work = { calls: number; returned: number; written: number; read: number };
type Page = { status: number; rows: { id: string; html: string; read: number | null }[]; more: boolean };
const sub = 'activity-source', orphanSub = 'activity-orphan';
const id = (index: number) => `activity-${String(index).padStart(4, '0')}`;
const at = (index: number) => new Date(Date.UTC(2026, 0, 1) + index * 3600000).toISOString();
const html = (index: number) => `<p>Entry ${index}</p>`;
const law = 'bounded derived-data work after activity';

// A sequence of arrivals gives this independent special case of the pace order:
// later arrivals precede earlier ones. The orphan joins that sequence only when
// held. Dirty describes source facts, never production's counter transitions.
function model(plan: Plan) {
  let entries = Array.from({ length: plan.size }, (_, index) => index), next = plan.size;
  let orphan: number | null = null, held = false, dirty = true;
  const saved: { cursor: { offset: number; valid: boolean } | null } = { cursor: null };
  let mark: number | null = null;
  const expected: { page: Page; maximumWrites: number; maximumCalls: number; positions: string[] }[] = [];
  const read = (continuation = false, sameOrder = false) => {
    const expired = continuation && saved.cursor !== null && !saved.cursor.valid;
    const visible = [...entries, ...(held && orphan !== null ? [orphan] : [])].sort((a, b) => b - a);
    const offset = continuation && saved.cursor?.valid ? saved.cursor.offset : 0;
    const rows = expired ? [] : visible.slice(offset, offset + plan.width);
    const more = !expired && visible.length > offset + plan.width;
    expected.push({ page: { status: expired ? 409 : 200, rows: rows.map(index => ({ id: id(index), html: html(index), read: index === 0 ? mark : null })), more },
      maximumWrites: !expired && dirty ? sameOrder ? 2 : 4 * visible.length + 5 : 1,
      maximumCalls: !expired && dirty ? 24 + visible.length : 24,
      positions: visible.map(id) });
    if (!expired) { dirty = false; saved.cursor = more ? { offset: offset + plan.width, valid: true } : null; }
  };
  const change = () => { dirty = true; if (saved.cursor) saved.cursor.valid = false; };
  read(); read();
  for (const action of plan.actions) for (let iteration = 0; iteration < plan.rate; iteration++) {
    switch (action) {
      case 'arrive': entries.push(next++); change(); break;
      case 'orphan': orphan = 1000 + next++; if (held) change(); else if (saved.cursor) saved.cursor.valid = false; break;
      case 'attach': if (!held && orphan !== null) change(); held = true; if (saved.cursor) saved.cursor.valid = false; break;
      case 'detach': if (held && orphan !== null) change(); held = false; if (saved.cursor) saved.cursor.valid = false; break;
      case 'mark': mark = 1; break;
      case 'no-order': next++; change(); break;
      case 'fail': change(); break;
      case 'overlap': change(); break;
      case 'autosave': break;
      case 'poll': if (saved.cursor) saved.cursor.valid = false; break;
      default: break;
    }
    read(action === 'page' || action === 'mark', action === 'no-order');
  }
  return expected;
}
function gate() {
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { ready, release, pause: async () => { entered(); await wait; } };
}
// Gates locate native publication, not its expected result. All statements are
// still executed by the same real D1 binding, in the same native transaction.
function publishingDb(db: D1Database, before: () => Promise<void>): D1Database {
  const native = new WeakMap<D1PreparedStatement, D1PreparedStatement>(), sqls = new WeakMap<D1PreparedStatement, string>();
  function wrap(statement: D1PreparedStatement, sql: string): D1PreparedStatement {
    const proxy = new Proxy(statement, { get(target, key) {
      if (key === 'bind') return (...values: unknown[]) => wrap(target.bind(...values), sql);
      const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
    } });
    native.set(proxy, statement); sqls.set(proxy, sql); return proxy;
  }
  return new Proxy(db, { get(target, key) {
    if (key === 'prepare') return (sql: string) => wrap(target.prepare(sql), sql);
    if (key === 'batch') return async (statements: D1PreparedStatement[]) => {
      if (statements.some(statement => sqls.get(statement)?.includes('INSERT INTO reading_order_state'))) await before();
      return target.batch(statements.map(statement => native.get(statement) ?? statement));
    };
    const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
  } });
}
const histories = {
  arbitrary: fc.record({ size: fc.integer({ min: 3, max: 504 }), width: fc.integer({ min: 1, max: 2 }), rate: fc.integer({ min: 1, max: 3 }), actions: fc.array(fc.constantFrom(...actions), { maxLength: 12 }) }),
  runs: 25, fixedSeeds: [1702026],
  states: ['cold', 'reusable', ...actions],
  constructed: [
    { name: 'unchanged recomputation', build: (p: Plan): Plan => ({ ...p, actions: ['no-order', 'read', 'arrive', 'no-order'] }), enters: ['no-order'] },
    { name: 'activity walk', build: (p: Plan): Plan => ({ ...p, actions: ['autosave', 'mark', 'poll', 'cron', 'arrive', 'read', 'page'] }), enters: ['cold', 'reusable', 'autosave', 'mark', 'poll', 'cron', 'arrive', 'read', 'page'] },
    { name: 'unheld arrival', build: (p: Plan): Plan => ({ ...p, actions: ['orphan', 'attach', 'orphan', 'detach', 'orphan'] }), enters: ['orphan', 'attach', 'detach'] },
    { name: 'cache chunk tail', build: (p: Plan): Plan => ({ ...p, size: 501, actions: ['no-order', 'overlap', 'arrive'] }), enters: ['no-order', 'overlap', 'arrive'] },
    { name: 'retry publication', build: (p: Plan): Plan => ({ ...p, actions: ['fail', 'read'] }), enters: ['fail', 'read'] },
    { name: 'late current builder', build: (p: Plan): Plan => ({ ...p, actions: ['overlap', 'page'] }), enters: ['overlap', 'page'] },
  ],
};
oracleProperty({
  id: 'reader-activity-work',
  owns: ['src/feeds/reader-order-cache.ts#ensureReaderOrder', 'src/reading-data.ts#readingData'],
  law: { statement: 'For every reading activity history, current ranking inputs require no derived writes, including unheld imports and a late builder after its peer publishes; a recomputed unchanged order writes only its receipt; completed pages preserve held identities, read marks and cursor expiry, and changed-input rebuilding remains linear.',
    authority: 'Kyle Mathews (GitHub KyleAMathews), #170 derived-work decision, 2026-11-22, and current read-efficiency task; #171 held-item and marks rules; docs/api.md.',
    limits: 'Native local D1, owner HTTP, unpinned first-version fragments and one delayed publication per overlap. Scan cost is observed without a constant bound; no global coalescing or browser/cloud timing claim.' },
  histories, model,
  driver: async (plan, observe) => {
    // Source timestamps and quota windows are inputs, not host scheduling.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 10, 27, 12));
    try { await withOracleStorage(async () => {
      const cookie = await login(), app = makeApp('/blyg'), meter = measureD1(env.DB);
      await env.DB.batch([
        env.DB.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,title,created,last_index_sync_at) VALUES(?,'blyg','https://activity.example/','https://activity.example/feed.xml','Source','2026-01-01',?)").bind(sub, new Date().toISOString()),
        env.DB.prepare("INSERT INTO items(id,created,updated,content_md) VALUES('activity-draft','2026-01-01','2026-01-01','draft')"),
        env.DB.prepare("INSERT INTO settings(key,value) VALUES('bg_rules','[]') ON CONFLICT(key) DO UPDATE SET value='[]'"),
      ]);
      const insert = async (db: D1Database, subscription: string, index: number) => db.prepare(`INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html)
        VALUES(?,?,'fragment','current',1,?,?,?,?)`).bind(subscription, id(index), at(index), at(index), at(2000), html(index)).run();
      await env.DB.prepare(`INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html)
        SELECT ?,json_extract(value,'$[0]'),'fragment','current',1,json_extract(value,'$[1]'),json_extract(value,'$[1]'),?,json_extract(value,'$[2]') FROM json_each(?)`)
        .bind(sub, at(2000), JSON.stringify(Array.from({ length: plan.size }, (_, index) => [id(index), at(index), html(index)]))).run();
      let cursor: string | undefined, next = plan.size, orphan: number | null = null, draftRevision = 1;
      async function request(db: D1Database, path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
        const context = createExecutionContext();
        const response = await app.fetch(new Request(BASE + path, { method, headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), { ...env, DB: db }, context);
        const value = response.status === 304 ? null : await response.json();
        await waitOnExecutionContext(context);
        return { status: response.status, value };
      }
      const readingPath = (token?: string) => '/blyg/api/reading?' + new URLSearchParams({ order: 'pace-layered', limit: String(plan.width), ...(token ? { cursor: token } : {}) });
      const page = (result: Awaited<ReturnType<typeof request>>): Page => {
        const value = result.value as { items?: { imported?: { remoteId: string; readVersion: number | null }; contentHtml: string }[]; page?: { nextCursor: string | null } };
        return { status: result.status, rows: value.items?.map(row => ({ id: row.imported!.remoteId, html: row.contentHtml, read: row.imported!.readVersion })) ?? [], more: !!value.page?.nextCursor };
      };
      async function read(continuation = false) {
        meter.reset();
        const result = await request(meter.db, readingPath(continuation ? cursor : undefined));
        const work = { ...meter.totals };
        if (result.status === 200) cursor = (result.value as { page: { nextCursor: string | null } }).page.nextCursor ?? undefined;
        const positions = (await env.DB.prepare('SELECT id FROM reading_order ORDER BY position').all<{ id: string }>()).results.map(row => row.id);
        observe('page', { ...page(result), positions, work });
      }
      await read(); observe('reach', 'cold'); await read(); observe('reach', 'reusable');
      for (const action of plan.actions) for (let iteration = 0; iteration < plan.rate; iteration++) {
        vi.setSystemTime(Date.now() + 1000);
        meter.reset();
        switch (action) {
          case 'autosave': {
            const result = await request(meter.db, '/blyg/api/items/activity-draft', 'PATCH', { contentMd: `typing ${draftRevision}`, expectedRevision: draftRevision });
            observe('write', { status: result.status }); draftRevision++; break;
          }
          case 'mark': observe('write', { status: (await request(meter.db, `/blyg/api/reading/${sub}/${id(0)}/read`, 'PUT', { version: 1 })).status }); break;
          case 'poll': {
            const subscription = await getSubscription(meter.db, sub);
            await pollSubscription(meter.db, subscription!, async url => ({ ok: false, status: 304, url, headers: new Headers(), text: async () => '' })); break;
          }
          case 'cron': {
            const context = createExecutionContext();
            await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.UTC(2026, 10, 27, 12), noRetry() {} }, { ...env, DB: meter.db }, context);
            await waitOnExecutionContext(context); break;
          }
          case 'arrive': await insert(meter.db, sub, next++); break;
          case 'no-order': await meter.db.prepare('UPDATE imported_items SET observed_at=? WHERE subscription_id=? AND remote_id=?').bind(at(3000 + next++), sub, id(0)).run(); break;
          case 'orphan':
            if (orphan !== null) await meter.db.prepare('DELETE FROM imported_items WHERE subscription_id=?').bind(orphanSub).run();
            orphan = 1000 + next++; await insert(meter.db, orphanSub, orphan); break;
          case 'attach': await meter.db.prepare("INSERT OR IGNORE INTO subscriptions(id,kind,origin,feed_url,created) VALUES(?,'blyg','https://orphan.example/','https://orphan.example/feed.xml','2026-01-01')").bind(orphanSub).run(); break;
          case 'detach': await meter.db.prepare('DELETE FROM subscriptions WHERE id=?').bind(orphanSub).run(); break;
          case 'fail': {
            await meter.db.prepare("UPDATE reading_order_state SET generation='' WHERE id=1").run();
            const result = await request(publishingDb(meter.db, async () => { throw new Error('injected publication failure'); }), readingPath());
            observe('failure', { status: result.status }); break;
          }
          case 'overlap': {
            await meter.db.prepare("UPDATE reading_order_state SET generation='' WHERE id=1").run();
            const held = gate();
            const old = request(publishingDb(meter.db, held.pause), readingPath());
            try {
              const entered = await Promise.race([held.ready.then(() => true), old.then(() => false)]);
              observe('entered overlap', entered);
              if (entered) {
                const winner = await request(meter.db, readingPath());
                observe('peer', page(winner));
                const before = { ...meter.totals };
                held.release(); const late = await old;
                observe('late', { page: page(late), work: { calls: meter.totals.calls - before.calls, read: meter.totals.read - before.read, written: meter.totals.written - before.written, returned: meter.totals.returned - before.returned } });
              }
            } finally { held.release(); await old; }
            break;
          }
          default: break;
        }
        observe('activity', { action, work: { ...meter.totals } });
        await read(action === 'page' || action === 'mark');
        observe('reach', action);
      }
      meter.reset(); const denied = await request(meter.db, readingPath(), 'GET', undefined, { cookie: '' });
      observe('denied', { status: denied.status, work: { ...meter.totals } });
    }); } finally { vi.useRealTimers(); }
    observe('complete', true);
  },
  check: (_plan, trace, expected) => {
    const pages = trace.filter(event => event.checkpoint === 'page');
    for (const [index, event] of pages.entries()) {
      const actual = event.value as Page & { work: Work; positions: string[] }, wanted = expected[index];
      if (!wanted) return violation('page', 'Unexpected page', law);
      const bad = differs('page', law, { status: actual.status, rows: actual.rows, more: actual.more }, wanted.page);
      if (bad) return bad;
      if (actual.status === 200) {
        const positions = differs('positions', law, actual.positions, wanted.positions); if (positions) return positions;
      }
      if (actual.work.written > wanted.maximumWrites) return violation('derived writes', `page ${index}: ${actual.work.written} writes exceed ${wanted.maximumWrites}`, law, { actual: actual.work, expected: wanted.maximumWrites });
      if (actual.work.calls > wanted.maximumCalls) return violation('binding calls', `page ${index}: excessive binding calls`, law, { actual: actual.work, expected: wanted.maximumCalls });
    }
    let completedPages = 0;
    for (const event of trace) {
      if (event.checkpoint === 'page') completedPages++;
      if (event.checkpoint === 'peer') {
        const bad = differs('peer page', law, event.value, expected[completedPages].page); if (bad) return bad;
      }
      if (event.checkpoint === 'failure' || event.checkpoint === 'write') {
        const bad = differs(event.checkpoint, law, (event.value as { status: number }).status, event.checkpoint === 'failure' ? 500 : 200); if (bad) return bad;
      }
      if (event.checkpoint === 'entered overlap') { const bad = differs('entered overlap', law, event.value, true); if (bad) return bad; }
      if (event.checkpoint === 'late') {
        const late = event.value as { page: Page; work: Work };
        if (late.work.written !== 0) return violation('late current builder writes', 'Already-current positions were rewritten', law, { actual: late.work, expected: { written: 0 } });
        const peer = trace.slice(0, trace.indexOf(event)).filter(e => e.checkpoint === 'peer').at(-1)?.value;
        const bad = differs('late page', law, late.page, peer); if (bad) return bad;
      }
      if (event.checkpoint === 'denied') { const bad = differs('denied', law, event.value, { status: 401, work: { calls: 0, read: 0, returned: 0, written: 0 } }); if (bad) return bad; }
    }
    return differs('completed pages', law, { complete: trace.some(event => event.checkpoint === 'complete'), count: pages.length }, { complete: true, count: expected.length }) ?? pass;
  },
  calibrations: [
    { name: 'unchanged orphan rewrites order', law, history: { constructed: 'unheld arrival' }, corrupt: trace => trace.map((event, index) => event.checkpoint === 'page' && trace.slice(0, index).some(e => e.checkpoint === 'activity') ? { ...event, value: { ...(event.value as object), work: { calls: 1, returned: 0, read: 0, written: 100000 } } } : event) },
    { name: 'same-input loser rewrites order', law, history: { constructed: 'late current builder' }, corrupt: trace => trace.map(event => event.checkpoint === 'late' ? { ...event, value: { ...(event.value as object), work: { calls: 1, read: 1, returned: 0, written: 1 } } } : event) },
    { name: 'page omits an identity', law, history: { constructed: 'activity walk' }, corrupt: trace => trace.map(event => event.checkpoint === 'page' ? { ...event, value: { ...(event.value as object), rows: [] } } : event) },
  ],
});
