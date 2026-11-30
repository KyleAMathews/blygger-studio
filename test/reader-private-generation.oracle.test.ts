/**
 * Private reader edits expire prior continuations and preserve fresh cache
 * identities. This checks readingData's returned page and continuation, and the
 * carried receipt when native migration 0067 replaces prior dependencies.
 *
 * readingData(db, {cursor}, 'all', …, 'pace-layered') // → cursor-expired after a private history edit
 * readingData(db, {limit: 100}, 'all', …, 'pace-layered') // → the fresh ranked identities
 *
 * A private republish can change the ranked order without changing items.version,
 * which counts public versions only. Reading's cursor generation must follow
 * that source history too. A future trigger cannot revoke a proof minted before
 * it existed, so an upgrade must retire both carried cursors and order receipts.
 * For every relevant private edit, an earlier continuation expires; no-op and
 * unheld-history edits preserve it. A fresh
 * page equals the uncached order; an upgrade never retains the old receipt.
 * Authority: docs/api.md generation-bound cursors and #170 cache correctness.
 *
 * The independent rule for the cursor is mutation then conflict. The cache
 * comparison trusts the uncached loader/ranker, as reader-cache-validity does.
 * Counts 4–8, twelve private edits and fresh/upgrade histories distinguish every
 * version column, both membership directions, no-op/unheld updates and item metadata. Removing any edit loses its
 * trigger boundary. Each history has a real continuation; zero-width pages are
 * excluded. The upgrade driver installs actual predecessor triggers, carries a
 * stale receipt reachable through the publication race, then applies the parsed
 * migration. Calibrations omit each reset independently. Source SQL and migration
 * application are controlled native D1 seams; no remote deployment claim follows.
 */
import { env } from 'cloudflare:test';
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { readingData } from '../src/reading-data.ts';
import { loadReaderHistory, readerPositions } from '../src/feeds/reader-order.ts';
import { withOracleStorage } from './oracle-storage.ts';

const edits = ['insert', 'delete', 'time', 'html', 'md', 'note', 'version', 'move-in', 'move-out', 'noop', 'unheld-update', 'item-kind'] as const;
type Plan = { count: number; edit: typeof edits[number]; upgrade: boolean };
type Control = 'old' | 'new' | 'all' | 'md' | 'note' | 'version';
const law = 'private reader generations preserve fresh pages';
const at = (hour: number) => new Date(Date.UTC(2026, 0, 1) + hour * 3600000).toISOString();
const migrations = () => env.TEST_MIGRATIONS as { name: string; queries: string[] }[];
async function previousDependencies() {
  for (const event of ['insert', 'delete', 'update']) await env.DB.prepare(`DROP TRIGGER IF EXISTS change_private_versions_${event}`).run();
  const previous = migrations().find(m => m.name.startsWith('0065'))!.queries.find(q => q.includes('CREATE TRIGGER change_items_update\n'))!;
  await env.DB.batch([env.DB.prepare('DROP TRIGGER change_items_update'), env.DB.prepare(previous)]);
}
async function drive(plan: Plan, observe: (checkpoint: string, value: unknown) => void, keep: (sql: string) => boolean = () => true, old: boolean | Control = false) {
  await withOracleStorage(async () => {
    if (plan.upgrade || old === true) await previousDependencies();
    if (typeof old === 'string') {
      const query = migrations().find(m => m.name.startsWith('0067_reader_held_inputs'))!.queries.find(q => q.includes('CREATE TRIGGER change_private_versions_update\n'))!;
      const membership = "EXISTS(SELECT 1 FROM items WHERE (id=OLD.item_id OR id=NEW.item_id) AND status='private')";
      const sql = old === 'old' || old === 'new' ? query.replace(membership, `EXISTS(SELECT 1 FROM items WHERE id=${old === 'old' ? 'OLD' : 'NEW'}.item_id AND status='private')`)
        : old === 'all' ? query.replace(/AND \(OLD.item_id IS NOT NEW.item_id[^;]+\)\nBEGIN/, '\nBEGIN')
        : query.replace(`OLD.${old === 'md' ? 'content_md' : old} IS NOT NEW.${old === 'md' ? 'content_md' : old}`, '0');
      if (sql === query) throw new Error('Private UPDATE control did not match migration');
      await env.DB.batch([env.DB.prepare('DROP TRIGGER change_private_versions_update'), env.DB.prepare(sql)]);
    }
    for (let i = 0; i < plan.count; i++) await env.DB.batch([
      env.DB.prepare("INSERT INTO items(id,kind,status,created,updated,version,content_md) VALUES(?,'fragment','public',?,?,1,'body')").bind(`private-neighbour-${i}`, at(i), at(i)),
      env.DB.prepare("INSERT INTO versions(item_id,version,kind,content_md,content_hash,published_at) VALUES(?,1,'fragment','body','hash',?)").bind(`private-neighbour-${i}`, at(i)),
    ]);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO items(id,kind,status,created,updated,version,content_md) VALUES('private-generation','fragment','private',?,?,0,'private')").bind(at(1.25), at(1.25)),
      env.DB.prepare("INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES('private-generation',1,'private','<p>Private</p>',?)").bind(at(1.25)),
      env.DB.prepare("INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES('private-generation',2,'private two','<p>Private two</p>',?)").bind(at(plan.count + 10)),
    ]);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO items(id,kind,status,created,updated,version,content_md) VALUES('private-archive','fragment','draft',?,?,0,'archive')").bind(at(0.5), at(0.5)),
      env.DB.prepare("INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES('private-archive',3,'archived','<p>Archived</p>',?)").bind(at(plan.count + 40)),
    ]);
    const before = await readingData(env.DB, { limit: 1 }, 'all', undefined, false, undefined, undefined, [], false, 'pace-layered');
    const feed = await env.DB.prepare('SELECT feed FROM change_state WHERE id=1').first<number>('feed');
    switch (plan.edit) {
      case 'insert': await env.DB.prepare("INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES('private-generation',3,'three','<p>Three</p>',?)").bind(at(plan.count + 20)).run(); break;
      case 'delete': await env.DB.prepare("DELETE FROM private_versions WHERE item_id='private-generation' AND version=2").run(); break;
      case 'time': await env.DB.prepare("UPDATE private_versions SET published_at=? WHERE item_id='private-generation' AND version=1").bind(at(plan.count + 30)).run(); break;
      case 'html': await env.DB.prepare("UPDATE private_versions SET content_html='<p>Changed</p>' WHERE item_id='private-generation' AND version=2").run(); break;
      case 'md': await env.DB.prepare("UPDATE private_versions SET content_md='Changed' WHERE item_id='private-generation' AND version=2").run(); break;
      case 'note': await env.DB.prepare("UPDATE private_versions SET note='Changed note' WHERE item_id='private-generation' AND version=2").run(); break;
      case 'version': await env.DB.prepare("UPDATE private_versions SET version=3 WHERE item_id='private-generation' AND version=2").run(); break;
      case 'move-in': await env.DB.prepare("UPDATE private_versions SET item_id='private-generation' WHERE item_id='private-archive' AND version=3").run(); break;
      case 'move-out': await env.DB.prepare("UPDATE private_versions SET item_id='private-archive' WHERE item_id='private-generation' AND version=2").run(); break;
      case 'noop': await env.DB.prepare("UPDATE private_versions SET item_id=item_id,version=version,content_md=content_md,content_html=content_html,published_at=published_at,note=note WHERE item_id='private-generation'").run(); break;
      case 'unheld-update': await env.DB.prepare("UPDATE private_versions SET content_html='<p>Unheld</p>' WHERE item_id='private-archive'").run(); break;
      case 'item-kind': await env.DB.prepare("UPDATE items SET kind='thread' WHERE id='private-generation'").run(); break;
    }
    if (plan.upgrade) {
      // A stale builder under the old missing-counter fence could publish this
      // receipt. Its native receiving witness lives in reader-cache-publication.
      await env.DB.prepare("UPDATE reading_order_state SET generation=(SELECT json_array(c.epoch,reading_order_state.inputs) FROM change_state c WHERE c.id=1) WHERE id=1").run();
      const migration = migrations().find(m => m.name.startsWith('0067_reader_held_inputs'))!;
      await env.DB.batch(migration.queries.filter(keep).map(sql => env.DB.prepare(sql)));
      const current = await env.DB.prepare('SELECT r.generation=json_array(c.epoch,r.inputs) AS current FROM reading_order_state r JOIN change_state c ON c.id=r.id WHERE r.id=1').first<number>('current');
      observe('carried-receipt', current === 1);
    }
    try {
      const result = await readingData(env.DB, { limit: 1, cursor: before.page.nextCursor! }, 'all', undefined, false, undefined, undefined, [], false, 'pace-layered');
      observe('continuation', { status: 200, count: result.items.length });
    } catch (error) { observe('continuation', { status: error instanceof Error && 'code' in error && error.code === 'cursor-expired' ? 409 : 500 }); }
    const result = await readingData(env.DB, { limit: 100 }, 'all', undefined, false, undefined, undefined, [], false, 'pace-layered');
    const fresh = await loadReaderHistory(env.DB), visible = new Set(fresh.items.filter(item => !item.withdrawn).map(item => item.id));
    const reference = readerPositions(fresh.items).filter(key => visible.has(key)).map(key => `own:${fresh.identities.get(key)!.id}`);
    observe('page', { actual: result.items.map(row => row.key), reference });
    observe('public-feed', { before: feed, after: await env.DB.prepare('SELECT feed FROM change_state WHERE id=1').first<number>('feed') });
    observe('complete', true);
  });
}
oracleProperty({
  id: 'reader-private-generation', owns: ['src/feeds/reader-order-cache.ts#ensureReaderOrder', 'src/reading-data.ts#readingData', 'src/cursor-page.ts#cursorPage'],
  law: { statement: 'For every relevant private reader source edit or dependency upgrade, prior continuations expire, while no-op and unheld-history edits preserve them; fresh cached pages preserve uncached ordered identities, carried receipts are retired, and private-version edits leave the public feed generation intact.', authority: 'docs/api.md generation-bound cursors; #170 correctness with bounded work, Kyle Mathews (GitHub KyleAMathews), 2026-11-22; migration 0058 carried-proof obligation; migrations/0059_private_versions.sql private/public separation.', limits: 'Native local primary D1, 4–8 own public fragments and one private item with two initial versions; existing item-kind public feed invalidation is allowed; all six private-version columns, insertion/deletion, private/draft membership moves, no-op/unheld updates and item-kind edits. The uncached loader and ranker are trusted; no remote deployment or full private API coverage.' },
  histories: { arbitrary: fc.record({ count: fc.integer({ min: 4, max: 8 }), edit: fc.constantFrom(...edits), upgrade: fc.boolean() }), runs: 25, fixedSeeds: [1702026], states: [...edits, 'upgrade', 'current'],
    constructed: [...edits.map(edit => ({ name: edit, build: (p: Plan) => ({ ...p, edit, upgrade: false }), enters: [edit, 'current'] })), { name: 'carried proofs', build: (p: Plan): Plan => ({ ...p, edit: 'insert', upgrade: true }), enters: ['upgrade', 'insert'] }], fixed: [{ name: 'private republish expires prior cursor', history: { count: 4, edit: 'insert', upgrade: false } }] },
  model: () => true, driver: drive,
  reached: plan => [plan.edit, plan.upgrade ? 'upgrade' : 'current'],
  check: (plan, trace) => {
    const reusable = !plan.upgrade && (plan.edit === 'noop' || plan.edit === 'unheld-update');
    const cursor = differs('continuation', law, trace.find(e => e.checkpoint === 'continuation')?.value, reusable ? { status: 200, count: 1 } : { status: 409 }); if (cursor) return cursor;
    if (plan.upgrade) { const receipt = differs('carried-receipt', law, trace.find(e => e.checkpoint === 'carried-receipt')?.value, false); if (receipt) return receipt; }
    const page = trace.find(e => e.checkpoint === 'page')?.value as { actual: string[]; reference: string[] } | undefined;
    const feed = trace.find(e => e.checkpoint === 'public-feed')?.value as { before: number; after: number } | undefined;
    // Item kind already invalidates the public feed for every status. This
    // oracle preserves that conservative freedom; private history has no such
    // public dependency. The repair must not add one.
    return differs('page', law, page?.actual, page?.reference) ?? (plan.edit === 'item-kind' ? null : differs('public-feed', law, feed?.after, feed?.before)) ?? differs('complete', law, trace.some(e => e.checkpoint === 'complete'), true) ?? pass;
  },
  calibrations: [
    ...(['old', 'new', 'all', 'md', 'note', 'version'] as const).map(control => ({ name: `private UPDATE omits ${control} dependency`, law, history: { constructed: control === 'old' ? 'move-in' : control === 'new' ? 'move-out' : control === 'all' ? 'noop' : control }, driver: (p: Plan, o: (checkpoint: string, value: unknown) => void) => drive(p, o, undefined, control) })),
    { name: 'old private dependencies retain cursor', law, history: { constructed: 'insert' }, driver: (p, o) => drive(p, o, undefined, true) },
    { name: 'upgrade keeps cursor generation', law, history: { constructed: 'carried proofs' }, driver: (p, o) => drive(p, o, sql => !sql.includes('UPDATE change_state SET reading=reading+1 WHERE id=1')) },
    { name: 'upgrade keeps stale receipt', law, history: { constructed: 'carried proofs' }, driver: (p, o) => drive(p, o, sql => !sql.includes("UPDATE reading_order_state SET generation = ''")) },
  ],
});

/** The new trigger family keeps the existing missing-state transaction law:
 * tracked source writes reject atomically before change_state can be recreated.
 * Each event executes native D1; a control removes its actual migration guard.
 * Reading itself cannot supply this contradiction because it fails sooner when
 * reading change_state, so this receiving driver enters at the tracked write.
 */
type Event = 'insert' | 'update' | 'delete';
async function driveAtomic(event: Event, observe: (checkpoint: string, value: unknown) => void, omitGuard = false) {
  await withOracleStorage(async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO items(id,kind,status,created,updated,version,content_md) VALUES('private-atomic','fragment','private','2026-01-01','2026-01-01',0,'private')"),
      env.DB.prepare("INSERT INTO private_versions(item_id,version,content_md,published_at) VALUES('private-atomic',1,'one','2026-01-01')"),
    ]);
    if (omitGuard) {
      const query = migrations().find(m => m.name.startsWith('0067_reader_held_inputs'))!.queries.find(q => q.includes(`CREATE TRIGGER change_private_versions_${event}\n`))!;
      const sql = query.replace("SELECT RAISE(ABORT, 'missing change state') WHERE NOT EXISTS(SELECT 1 FROM change_state WHERE id=1);", '');
      if (sql === query) throw new Error('Private atomic control did not match migration');
      await env.DB.batch([env.DB.prepare(`DROP TRIGGER change_private_versions_${event}`), env.DB.prepare(sql)]);
    }
    const before = (await env.DB.prepare("SELECT * FROM private_versions WHERE item_id='private-atomic' ORDER BY version").all()).results;
    await env.DB.prepare('DELETE FROM change_state WHERE id=1').run();
    const sql = event === 'insert' ? "INSERT INTO private_versions(item_id,version,content_md,published_at) VALUES('private-atomic',2,'two','2026-01-02')"
      : event === 'update' ? "UPDATE private_versions SET content_html='<p>Changed</p>' WHERE item_id='private-atomic'"
      : "DELETE FROM private_versions WHERE item_id='private-atomic'";
    let rejected = false;
    try { await env.DB.prepare(sql).run(); } catch (error) { rejected = error instanceof Error && error.message.includes('missing change state'); }
    const after = (await env.DB.prepare("SELECT * FROM private_versions WHERE item_id='private-atomic' ORDER BY version").all()).results;
    observe('write', { rejected, before, after });
  });
}
oracleProperty({
  id: 'reader-private-state-atomic', owns: ['src/changes.ts'],
  law: { statement: 'Every private-version insert, update or deletion with absent change state rejects and preserves the prior source rows.', authority: 'docs/d1-polling-cache-design.md R1; polling-cache-atomic missing-state transaction law.', limits: 'Native local D1, private parent and one prior version, three source events; no remote transaction or counter-overflow claim.' },
  histories: ['insert', 'update', 'delete'] as const, model: () => true, driver: driveAtomic,
  check: (_plan, trace) => {
    const value = trace.find(e => e.checkpoint === 'write')?.value as { rejected: boolean; before: unknown; after: unknown } | undefined;
    return differs('write', 'private tracked write is atomic', value?.rejected, true) ?? differs('write', 'private tracked write is atomic', value?.after, value?.before) ?? pass;
  },
  calibrations: (['insert', 'update', 'delete'] as const).map((event, index) => ({ name: `${event} silently loses tracking`, law: 'private tracked write is atomic', history: { enumerated: index }, driver: (plan: Event, observe: (checkpoint: string, value: unknown) => void) => driveAtomic(plan, observe, true) })),
});
