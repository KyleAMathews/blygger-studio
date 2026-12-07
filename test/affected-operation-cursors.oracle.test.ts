/**
 * Five collection continuations follow their returned dependencies through own
 * private-history and hidden-member activity. This owns the cursor declarations
 * for interactions, thumbs, imported search, imported Reading and the hopper
 * catalog, checked on native owner HTTP responses.
 *
 * ```ts
 * GET('/interactions?cursor=next') // → exact next page after a private version is kept
 * GET('/thumbs?cursor=next') // → cursor-expired after a returned thumb changes
 * GET('/search?source=imported&q=common&cursor=next') // → survives own private edits
 * GET('/reading/imported?cursor=next') // → expires after an imported membership changes
 * GET('/hoppers?cursor=next') // → survives hidden-member edits; expires on catalog edits
 * ```
 * A hidden member can move a hopper visibility revision without changing its
 * catalog or any imported entry. A private version can move Reading without
 * changing an imported label. For every tested source history, unrelated own
 * private/membership edits preserve exact continuation, relevant returned-source
 * changes expire it, and fresh pages/validators reflect the current view
 * (docs/api.md, generation-bound cursors and exact representation validators).
 *
 * The model stores ordinary source arrays and projects fixture text, identities,
 * thumbs, held subscription identities, names and imported hopper IDs. It never reads revisions, cursor bytes,
 * trigger definitions or production mappers. Numeric fixture order is a second
 * formulation of the collection's documented timestamp/key ordering. The driver
 * acquires a cursor, applies one native source effect, observes its continuation
 * before any fresh read, then checks a full conditional read and a fresh walk.
 * Imported Reading also validates required fields against its contract schema;
 * schema failures reach the check as data. Work uses native D1 metadata; read totals are evidence, not a new scan bound.
 *
 * Counts3–8, widths1–2 and up to14 actions vary independently. Constructed walks
 * force private insert/update/delete, hidden item deletion/reinsertion and both
 * identity directions, imported hold/unhold with real cursors in both directions,
 * held/unheld private metadata, disappearance/re-arrival with dangling memberships,
 * catalog and signal creation/deletion, own/imported membership and all five controls.
 * Each distinction changes a view or a required source premise. Zero widths and
 * unknown actions are excluded. Limits: local primary D1, one edited subscription and both imported search query shapes,
 * distinct event times and safe fixture text; no remote billing, arbitrary search
 * folding, global workload or unchanged opaque-byte/error-wording guarantee.
 */
import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { vi } from 'vitest';
import fc from 'fast-check';
import { differs, oracleProperty, pass, violation } from '@tanstack/oracles';
import { ImportedReadingEntrySchema, ReadingEntrySchema } from '../src/contract/routes.ts';
import { makeApp } from '../src/index.ts';
import { BASE, login } from './helpers.ts';
import { measureD1 } from '../test-oracles/d1-work.ts';
import { observeWithChoices } from '../test-oracles/allowed-observation.ts';
import { markRead } from '../src/importer/read-state.ts';
import { withOracleStorage } from './oracle-storage.ts';

const operations = ['listInteractions', 'listThumbs', 'search', 'listImportedReading', 'listHoppers'] as const;
type Operation = typeof operations[number];
const actions = ['private-insert', 'private-html', 'private-delete', 'hidden-toggle', 'hidden-rename', 'own-membership', 'import-body', 'import-toggle', 'catalog-toggle', 'import-move', 'import-private', 'import-membership', 'membership-move', 'catalog-edit', 'interaction-edit', 'thumb-edit', 'signal-toggle', 'read'] as const;
type Action = typeof actions[number];
type History = { count: number; width: number; actions: Action[]; subscriptionSearch?: boolean };
type Plan = History & { operation: Operation };
type Observe = (checkpoint: string, value: unknown) => void;
type Visible = { id: string; text?: string | null; kind?: string; thumb?: number | null; hoppers?: string[]; subscriptionId?: string | null };
const at = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 3600000).toISOString();
const law = 'affected collection generations follow returned dependencies';
const paths: Record<Operation, string> = { listInteractions: '/interactions', listThumbs: '/thumbs', search: '/search?source=imported&q=common', listImportedReading: '/reading/imported', listHoppers: '/hoppers' };

// Text and source membership alone predict these views. None of the own/private
// stimuli is in them. Sorting fixture indices predicts each declared total order.
function model(plan: Plan) {
  const text = Array.from({ length: plan.count }, (_, i) => `common body ${i}`);
  const names = Array.from({ length: plan.count }, (_, i) => `Catalog ${i}`);
  let hasSignal = true, exists = true, catalogExists = true, held = true, importedMember = true, moved = false, thumb = 1, kind = 'quote';
  const view = (): Visible[] => Array.from({ length: plan.count }, (_, i) => i).filter(i => i !== 0 || (plan.operation === 'listHoppers' ? catalogExists : plan.operation === 'listThumbs' ? hasSignal : (held && exists) || (plan.operation !== 'search' && plan.operation !== 'listImportedReading'))).sort((a, b) => plan.operation === 'listHoppers' ? a - b : b - a).map(i => {
    switch (plan.operation) {
      case 'listInteractions': return { id: String(i + 1), text: i === 0 && (!held || !exists) ? null : text[i], kind: i === 0 ? kind : 'quote', subscriptionId: i === 0 && (!held || !exists) ? null : 'affected' };
      case 'listThumbs': return { id: `r${i}`, text: i === 0 && (!held || !exists) ? null : text[i], thumb: i === 0 ? thumb : 1, subscriptionId: 'affected' };
      case 'search': return { id: `r${i}`, text: text[i] };
      case 'listImportedReading': return { id: `r${i}`, text: `<p>${text[i]}</p>`, thumb: i === 0 ? hasSignal ? thumb : null : 1, hoppers: i === 0 && importedMember ? ['h0'] : i === 1 && moved ? ['h1'] : [] };
      case 'listHoppers': return { id: `h${i}`, text: names[i] };
    }
  });
  const initial = view();
  const steps = plan.actions.map((action, step) => {
    const before = view();
    switch (action) {
      case 'import-move': if (exists) held = !held; break;
      case 'import-toggle': exists = !exists; if (exists) text[0] = `common arrived ${step}`; break;
      case 'catalog-toggle': catalogExists = !catalogExists; if (catalogExists) names[0] = `Catalog arrived ${step}`; break;
      case 'import-body': if (exists) text[0] = `common changed ${step}`; break;
      case 'catalog-edit': if (catalogExists) names[0] = `Catalog changed ${step}`; break;
      case 'interaction-edit': kind = kind === 'quote' ? 'stub' : 'quote'; break;
      case 'thumb-edit': if (hasSignal) thumb = -thumb; break;
      case 'signal-toggle': hasSignal = !hasSignal; if (hasSignal) thumb = 1; break;
      case 'import-membership': importedMember = !importedMember; break;
      case 'membership-move': moved = !moved; break;
    }
    const rows = view();
    return { rows, changed: JSON.stringify(before) !== JSON.stringify(rows) };
  });
  return { initial, steps };
}
const historyFields = { count: fc.integer({ min: 3, max: 8 }), width: fc.integer({ min: 1, max: 2 }), actions: fc.array(fc.constantFrom(...actions), { maxLength: 14 }) };
const histories = {
  arbitrary: fc.record(historyFields),
  runs: 25, fixedSeeds: [1902026],
  states: ['private-input', 'hidden-delete', 'hidden-insert', 'hidden-away', 'hidden-back', 'own-membership', 'import-away', 'import-back', 'import-private', 'import-away-cursor', 'import-back-cursor', 'import-removed', 'import-arrived', 'catalog-removed', 'catalog-arrived', 'signal-removed', 'signal-arrived', 'unreferenced-import', 'relevant', 'unrelated'],
  constructed: [
    { name: 'private and hidden boundaries', build: (p: History): History => ({ ...p, actions: ['private-insert', 'private-html', 'private-delete', 'hidden-toggle', 'hidden-toggle', 'hidden-rename', 'hidden-rename', 'own-membership', 'own-membership'] }), enters: ['private-input', 'hidden-delete', 'hidden-insert', 'hidden-away', 'hidden-back', 'own-membership', 'unrelated'] },
    { name: 'returned source boundaries', build: (p: History): History => ({ ...p, actions: ['import-body', 'catalog-edit', 'interaction-edit', 'thumb-edit', 'import-membership', 'import-membership', 'membership-move', 'membership-move', 'read'] }), enters: ['relevant', 'unrelated'] },
    { name: 'import ownership directions', build: (p: History): History => ({ ...p, actions: ['import-private', 'import-move', 'import-body', 'import-private', 'import-move', 'import-private', 'import-body'] }), enters: ['import-away', 'import-back', 'import-private', 'unrelated'] },
    { name: 'both imported cursor directions', build: (p: History): History => ({ ...p, width: 1, actions: ['import-move', 'import-move'] }), enters: ['import-away-cursor', 'import-back-cursor'] },
    { name: 'source disappearance and arrival', build: (p: History): History => ({ ...p, width: 1, actions: ['import-toggle', 'import-toggle', 'catalog-toggle', 'catalog-toggle'] }), enters: ['import-removed', 'import-arrived', 'catalog-removed', 'catalog-arrived'] },
    { name: 'unheld import signal overlap', build: (p: History): History => ({ ...p, width: 1, actions: ['import-move', 'thumb-edit', 'import-move'] }), enters: ['import-away-cursor', 'import-back-cursor'] },
    { name: 'signal disappearance and arrival', build: (p: History): History => ({ ...p, width: 1, actions: ['signal-toggle', 'signal-toggle'] }), enters: ['signal-removed', 'signal-arrived'] },
    { name: 'unreferenced imported label', build: (p: History): History => ({ ...p, width: 1, actions: ['signal-toggle', 'import-toggle', 'import-toggle', 'signal-toggle'] }), enters: ['unreferenced-import'] },
  ],
  fixed: [{ name: 'private version does not change collection', history: { count: 3, width: 1, actions: ['private-insert' as const] } }],
};
function project(operation: Operation, body: unknown): Visible[] | null {
  if (!body || typeof body !== 'object' || !('items' in body) || !Array.isArray(body.items)) return null;
  return body.items.map((row: Record<string, unknown>) => {
    switch (operation) {
      case 'listInteractions': return { id: String(row.id), text: row.label as string | null, kind: row.kind as string, subscriptionId: row.subscriptionId as string | null };
      case 'listThumbs': return { id: row.remoteId as string, text: row.label as string | null, thumb: row.thumb as number, subscriptionId: row.subscriptionId as string | null };
      case 'search': return { id: row.id as string, text: row.excerpt as string };
      case 'listImportedReading': return { id: row.remoteId as string, text: row.contentHtml as string, thumb: row.thumb as number, hoppers: row.hoppers as string[] };
      case 'listHoppers': return { id: row.id as string, text: row.name as string };
    }
  });
}
async function drive(plan: Plan, observe: Observe, frozen?: { domain: 'imports' | 'hopper_catalog' | 'imported_memberships' | 'imported_signals' | 'thumb_labels'; event: 'insert' | 'update' | 'delete' }) {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
  try { await withOracleStorage(async () => {
    const cookie = await login(), app = makeApp('/blyg');
    await env.DB.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,title,created) VALUES('affected','blyg','https://affected.example/','https://affected.example/feed.xml','Affected','2026-01-01')").run();
    for (let i = 0; i < plan.count; i++) await env.DB.batch([
      env.DB.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_md,content_html) VALUES('affected',?,'fragment','current',1,?,?,?,?,?)").bind(`r${i}`, at(i), at(i), at(i), `common body ${i}`, `<p>common body ${i}</p>`),
      env.DB.prepare("INSERT INTO interactions(id,at,kind,origin,remote_id) VALUES(?,?,'quote','https://affected.example/',?)").bind(i + 1, at(i), `r${i}`),
      env.DB.prepare("INSERT INTO signals(subscription_id,remote_id,thumb,at) VALUES('affected',?,1,?)").bind(`r${i}`, at(i)),
      env.DB.prepare('INSERT INTO hoppers(id,name,created) VALUES(?,?,?)').bind(`h${i}`, `Catalog ${i}`, at(i)),
    ]);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO items(id,kind,status,created,updated,content_md) VALUES('hidden-a','fragment','private','2026-01-01','2026-01-01','private')"),
      env.DB.prepare("INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES('hidden-a',1,'private','<p>Private</p>','2026-01-01')"),
      env.DB.prepare("INSERT INTO hopper_items VALUES('h0','affected','r0','2026-01-01')"),
      env.DB.prepare("INSERT INTO hopper_items VALUES('h0','~own','hidden-a','2026-01-01')"),
      env.DB.prepare("INSERT INTO hopper_items VALUES('h1','~own','hidden-a','2026-01-01')"),
    ]);
    // Native negative control: remove only the selected source revision's
    // increment after setup. A missing SQL match is a setup failure, never a kill.
    if (frozen) {
      const triggers = (await env.DB.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger'").all<{name:string;sql:string}>()).results.filter(row => row.sql.includes(`${frozen.domain}=${frozen.domain}+`) && row.name.endsWith('_' + frozen.event));
      if (!triggers.length) throw new Error('No native source-clock control matched: ' + JSON.stringify(frozen));
      for (const row of triggers) await env.DB.batch([
        env.DB.prepare('DROP TRIGGER "' + row.name + '"'),
        env.DB.prepare(row.sql.replace(`${frozen.domain}=${frozen.domain}+`, `${frozen.domain}=${frozen.domain}+0*`)),
      ]);
    }
    const meter = measureD1(env.DB);
    async function request(limit: number, cursor?: string, etag?: string) {
      meter.reset();
      const path = plan.operation === 'search' && plan.subscriptionSearch ? '/search?sub=affected&q=common' : paths[plan.operation], query = new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}) });
      const ctx = createExecutionContext();
      try {
        const response = await app.fetch(new Request(BASE + '/blyg/api' + path + (path.includes('?') ? '&' : '?') + query, { headers: { cookie, ...(etag ? { 'If-None-Match': etag } : {}) } }), { ...env, DB: meter.db }, ctx);
        await waitOnExecutionContext(ctx);
        const body: unknown = response.status === 304 ? null : await response.json().catch(() => null);
        const page = body && typeof body === 'object' && 'page' in body ? body.page as { nextCursor?: unknown } : null;
        const code = body && typeof body === 'object' && 'code' in body ? body.code : null;
        const valid = response.status !== 200 || plan.operation !== 'listImportedReading' || !!(body && typeof body === 'object' && 'items' in body && Array.isArray(body.items) && body.items.every(row => ImportedReadingEntrySchema.safeParse(row).success));
        return { valid, status: response.status, rows: response.status === 200 ? project(plan.operation, body) : null, more: typeof page?.nextCursor === 'string', cursor: typeof page?.nextCursor === 'string' ? page.nextCursor : undefined, tag: response.headers.get('etag'), code, work: { ...meter.totals } };
      } catch (error) { return { valid: false, status: 500, rows: null, more: false, cursor: undefined, tag: null, code: error instanceof Error ? error.message : String(error), work: { ...meter.totals } }; }
    }
    const visible = (result: Awaited<ReturnType<typeof request>>) => ({ valid: result.valid, status: result.status, rows: result.rows, more: result.more, code: result.status >= 400 ? result.code : null, work: result.work });
    const initial = await request(100); observe('initial', visible(initial)); let tag = initial.tag;
    let hasSignal = true, exists = true, catalogExists = true, held = true, hidden = true, hiddenId = 'hidden-a', ownMember = true, importedMember = true, moved = false, thumb = 1, kind = 'quote';
    for (const [step, action] of plan.actions.entries()) {
      const first = await request(plan.width); observe('prefix', { step, ...visible(first) });
      let changes = 0;
      switch (action) {
        case 'private-insert': changes = (await env.DB.prepare("INSERT INTO private_versions(item_id,version,content_md,published_at) VALUES('hidden-a',?,'kept again',?)").bind(step + 2, at(100 + step)).run()).meta.changes; if (hidden && hiddenId === 'hidden-a' && changes) observe('reach', 'private-input'); break;
        case 'private-html': changes = (await env.DB.prepare("UPDATE private_versions SET content_html=? WHERE item_id='hidden-a' AND version=1").bind(`<p>private ${step}</p>`).run()).meta.changes; if (hidden && hiddenId === 'hidden-a' && changes) observe('reach', 'private-input'); break;
        case 'private-delete': changes = (await env.DB.prepare("DELETE FROM private_versions WHERE item_id='hidden-a' AND version=(SELECT MAX(version) FROM private_versions WHERE item_id='hidden-a')").run()).meta.changes; if (hidden && hiddenId === 'hidden-a' && changes) observe('reach', 'private-input'); break;
        case 'hidden-toggle':
          if (hidden) changes = (await env.DB.prepare('DELETE FROM items WHERE id=?').bind(hiddenId).run()).meta.changes;
          else changes = (await env.DB.prepare("INSERT INTO items(id,kind,status,created,updated,content_md) VALUES(?,'fragment','private','2026-01-01','2026-01-01','private')").bind(hiddenId).run()).meta.changes;
          hidden = !hidden; if (changes) observe('reach', hidden ? 'hidden-insert' : 'hidden-delete'); break;
        case 'hidden-rename': {
          const next = hiddenId === 'hidden-a' ? 'hidden-b' : 'hidden-a';
          changes = (await env.DB.prepare('UPDATE items SET id=? WHERE id=?').bind(next,hiddenId).run()).meta.changes;
          hiddenId = next; if (changes) observe('reach', next === 'hidden-a' ? 'hidden-back' : 'hidden-away'); break;
        }
        case 'own-membership':
          if (ownMember) await env.DB.prepare("DELETE FROM hopper_items WHERE hopper_id='h0' AND subscription_id='~own' AND remote_id='hidden-a'").run();
          else await env.DB.prepare("INSERT INTO hopper_items VALUES('h0','~own','hidden-a','2026-01-01')").run();
          ownMember = !ownMember; observe('reach', 'own-membership'); break;
        case 'import-body': await env.DB.prepare("UPDATE imported_items SET content_html=?,content_md=? WHERE remote_id='r0'").bind(`<p>common changed ${step}</p>`, `common changed ${step}`).run(); break;
        case 'import-move': changes = (await env.DB.prepare("UPDATE imported_items SET subscription_id=? WHERE remote_id='r0'").bind(held ? 'unheld' : 'affected').run()).meta.changes; if (changes) { held = !held; observe('reach', held ? 'import-back' : 'import-away'); if (first.cursor) observe('reach', held ? 'import-back-cursor' : 'import-away-cursor'); } break;
        case 'import-toggle':
          if (exists) changes = (await env.DB.prepare("DELETE FROM imported_items WHERE remote_id='r0'").run()).meta.changes;
          else changes = (await env.DB.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_md,content_html) VALUES(?,'r0','fragment','current',1,?,?,?,?,?)").bind(held ? 'affected' : 'unheld',at(0),at(0),at(0),`common arrived ${step}`,`<p>common arrived ${step}</p>`).run()).meta.changes;
          exists = !exists; if (changes && !hasSignal && first.cursor) observe('reach','unreferenced-import'); if (changes && first.cursor) observe('reach',exists ? 'import-arrived' : 'import-removed'); break;
        case 'catalog-toggle':
          if (catalogExists) changes = (await env.DB.prepare("DELETE FROM hoppers WHERE id='h0'").run()).meta.changes;
          else changes = (await env.DB.prepare("INSERT INTO hoppers(id,name,created) VALUES('h0',?,?)").bind(`Catalog arrived ${step}`,at(0)).run()).meta.changes;
          catalogExists = !catalogExists; if (changes && first.cursor) observe('reach',catalogExists ? 'catalog-arrived' : 'catalog-removed'); break;
        case 'import-private': changes = (await env.DB.prepare("UPDATE imported_items SET bg_reasons=?,changelog_json=? WHERE remote_id='r0'").bind('["burst"]',JSON.stringify([{version:step+2}])).run()).meta.changes; if (changes) observe('reach','import-private'); break;
        case 'catalog-edit': await env.DB.prepare("UPDATE hoppers SET name=? WHERE id='h0'").bind(`Catalog changed ${step}`).run(); break;
        case 'interaction-edit': kind = kind === 'quote' ? 'stub' : 'quote'; await env.DB.prepare('UPDATE interactions SET kind=? WHERE id=1').bind(kind).run(); break;
        case 'thumb-edit': if (hasSignal) { thumb = -thumb; await env.DB.prepare("UPDATE signals SET thumb=? WHERE subscription_id='affected' AND remote_id='r0'").bind(thumb).run(); } break;
        case 'signal-toggle':
          if (hasSignal) changes = (await env.DB.prepare("DELETE FROM signals WHERE subscription_id='affected' AND remote_id='r0'").run()).meta.changes;
          else { thumb = 1; changes = (await env.DB.prepare("INSERT INTO signals(subscription_id,remote_id,thumb,at) VALUES('affected','r0',1,?)").bind(at(0)).run()).meta.changes; }
          hasSignal = !hasSignal; if (changes && first.cursor) observe('reach',hasSignal ? 'signal-arrived' : 'signal-removed'); break;
        case 'import-membership':
          if (importedMember) await env.DB.prepare("DELETE FROM hopper_items WHERE hopper_id='h0' AND subscription_id='affected' AND remote_id='r0'").run();
          else await env.DB.prepare("INSERT INTO hopper_items VALUES('h0','affected','r0','2026-01-01')").run();
          importedMember = !importedMember; break;
        case 'membership-move':
          await env.DB.prepare('UPDATE hopper_items SET subscription_id=?,remote_id=? WHERE hopper_id=? AND subscription_id=? AND remote_id=?').bind(moved ? '~own' : 'affected', moved ? 'hidden-a' : 'r1', 'h1', moved ? 'affected' : '~own', moved ? 'r1' : 'hidden-a').run(); moved = !moved; break;
        case 'read': break;
      }
      const continuation = first.cursor ? await request(plan.width, first.cursor) : null;
      observe('continuation', { step, ...(continuation ? visible(continuation) : { status: 0, rows: null, more: false, code: 'exhausted first page', work: {calls:0,read:0,written:0,returned:0} }) });
      const conditional = await request(100, undefined, tag ?? undefined);
      observe('conditional', { step, ...visible(conditional), tag: conditional.tag !== null, sameTag: conditional.tag === tag });
      const fresh = await request(100); observe('fresh', { step, ...visible(fresh) }); tag = fresh.tag;
    }
  }); } finally { vi.useRealTimers(); }
  observe('complete',true);
}
const common = {
  law: { statement: 'For every tested source history, each affected operation preserves exact continuation across unrelated private/own-member changes, expires on relevant returned-source changes, and returns current fresh values and exact conditional validators.', authority: 'docs/api.md:539–549 generation-bound cursors and resource validators; Kyle Mathews (GitHub KyleAMathews), affected-operation review scope, 2026-11-30.', limits: 'Native owner HTTP and primary local D1; five named views over 3–8 records, widths1–2 and up to14 effects. Imported search by source or subscription filter, one subscription and distinct fixture times; no arbitrary text, remote billing, global workload or exact opaque/hash wording claim.' },
  histories, model, driver: drive,
  reached: (plan: Plan, trace: readonly {checkpoint: string;value: unknown}[]) => [...trace.filter(e => e.checkpoint === 'reach').map(e => String(e.value)), ...model(plan).steps.map(s => s.changed ? 'relevant' : 'unrelated')],
  check: (plan: Plan, trace: readonly {checkpoint: string;value: unknown}[], expected: ReturnType<typeof model>) => {
    for (const e of trace) {
      const value = e.value as {step?:number;valid:boolean;status:number;rows:Visible[]|null;more:boolean;code:unknown;tag?:boolean;sameTag?:boolean;work:{written:number}};
      if (value.status === 200 && value.valid !== true) return differs(e.checkpoint,law,value.valid,true) ?? pass;
      let wanted: unknown;
      if (e.checkpoint === 'initial') wanted = {status:200,rows:expected.initial,more:false,code:null};
      else if (e.checkpoint === 'prefix') { const rows = value.step === 0 ? expected.initial : expected.steps[value.step! - 1].rows; wanted = {status:200,rows:rows.slice(0,plan.width),more:rows.length>plan.width,code:null}; }
      else if (e.checkpoint === 'continuation') { const current = expected.steps[value.step!]; const before = value.step === 0 ? expected.initial : expected.steps[value.step! - 1].rows; wanted = before.length <= plan.width ? {status:0,rows:null,more:false,code:'exhausted first page'} : current.changed ? {status:409,rows:null,more:false,code:'cursor-expired'} : {status:200,rows:current.rows.slice(plan.width,2*plan.width),more:current.rows.length>2*plan.width,code:null}; }
      else if (e.checkpoint === 'conditional') { const current = expected.steps[value.step!]; wanted = {status:current.changed?200:304,rows:current.changed?current.rows:null,more:false,code:null,tag:true,sameTag:!current.changed}; }
      else if (e.checkpoint === 'fresh') wanted = {status:200,rows:expected.steps[value.step!].rows,more:false,code:null};
      else continue;
      const actual = {status:value.status,rows:value.rows,more:value.more,code:value.code,...(e.checkpoint === 'conditional' ? {tag:value.tag,sameTag:value.sameTag} : {})};
      const mismatch = differs(e.checkpoint,law,actual,wanted); if (mismatch) return mismatch;
    }
    return differs('complete',law,trace.some(e => e.checkpoint === 'complete'),true) ?? pass;
  },
  calibrations: [
    {name:'unrelated private history expires cursor',law,history:{constructed:'private and hidden boundaries'},corrupt:(trace:readonly {checkpoint:string;value:unknown}[])=>trace.map(e=>e.checkpoint==='continuation'?{...e,value:{...(e.value as object),status:409,rows:null,more:false,code:'cursor-expired'}}:e)},
    {name:'relevant change keeps stale cursor',law,history:{constructed:'returned source boundaries'},corrupt:(trace:readonly {checkpoint:string;value:unknown}[])=>trace.map(e=>e.checkpoint==='continuation'&&(e.value as {status:number}).status===409?{...e,value:{...(e.value as object),status:200,rows:[],more:false,code:null}}:e)},
  ],
};
function clockControls(operation: Operation) {
  const clocks = operation === 'listHoppers' ? ['hopper_catalog'] as const : operation === 'listImportedReading' ? ['imports', 'imported_memberships', 'imported_signals'] as const : operation === 'listThumbs' ? ['thumb_labels'] as const : ['imports'] as const;
  return clocks.flatMap(domain => (['insert', 'update', 'delete'] as const).map(event => ({ name: `native ${domain} ${event} increment removed`, law, history: { constructed: event === 'update' || domain === 'imported_memberships' ? 'returned source boundaries' : domain === 'imported_signals' ? 'signal disappearance and arrival' : 'source disappearance and arrival' }, driver: (plan: Plan, observe: Observe) => drive(plan, observe, { domain, event }) })));
}
oracleProperty({ ...common, calibrations: [...common.calibrations, ...clockControls('listInteractions')], check: common.check, id:'affected-cursor-interactions', owns:['src/read-api.ts#listInteractionsOperation'], resolve:(p:History):Plan=>({...p,operation:'listInteractions'}) });
oracleProperty({ ...common, check: common.check, id:'affected-cursor-thumbs', owns:['src/read-api.ts#listThumbsOperation'], calibrations: [...common.calibrations, ...clockControls('listThumbs')], resolve:(p:History):Plan=>({...p,operation:'listThumbs'}) });
oracleProperty({ ...common, check: common.check, id:'affected-cursor-search', histories: { ...histories, arbitrary: fc.record({ ...historyFields, subscriptionSearch: fc.boolean() }), fixed: [...histories.fixed.map(f => ({ ...f, history: { ...f.history, subscriptionSearch: false } })), { name: 'subscription search excludes own edits', history: { count: 3, width: 1, actions: ['hidden-toggle' as const], subscriptionSearch: true } }] }, owns:['src/read-api.ts#searchOperation'], calibrations: [...common.calibrations, ...clockControls('search')], resolve:(p:History):Plan=>({...p,operation:'search'}) });
oracleProperty({ ...common, check: common.check, id:'affected-cursor-imported-reading', owns:['src/imported-reading.ts#importedReading'], calibrations: [...common.calibrations, ...clockControls('listImportedReading')], resolve:(p:History):Plan=>({...p,operation:'listImportedReading'}) });
oracleProperty({ ...common, check: common.check, id:'affected-cursor-hopper-catalog', owns:['src/read-api.ts#listHoppersOperation'], calibrations: [...common.calibrations, ...clockControls('listHoppers')], resolve:(p:History):Plan=>({...p,operation:'listHoppers'}) });

/** Accepted imported IDs must remain readable through complete cursor walks.
 * The importer accepts nonempty strings and these read resources return them;
 * the HTTP cursor limit is8192characters, not an imported-ID restriction.
 * An independent arrival array predicts all pages. Timestamps are distinct,
 * so every tested reader orders the same imported fixture newest first.
 * The driver uses owner HTTP, native D1, real FTS and real membership/signal
 * joins. It checks every page and exhaustion, including nonempty burst parts, optional-field presence and the continuation after
 * a long boundary; a first-page-only comparison cannot prove this law.
 * Grammar:2..5items, widths1..3,0..18000plain/escaped/Unicode code points,
 * nine reader paths; a wide family crosses40..60items, widths40..50 and40000..60000plain/escaped characters in Reading, memberships and thumbs. The three forced wide/thread cases request50items from51with50000-character IDs. Each path and long/escaped/Unicode boundaries are forced;
 * a short-key neighbor retains the ordinary case. Negative widths and unknown
 * readers are excluded. A source event after the first page crosses generation expiry, read-mark preservation and collection binding. No new scan, billing or cursor-byte-format promise.
 */
const largeKeyReaders = ['pace', 'newest', 'raw', 'hopper', 'imported', 'memberships', 'signals', 'thumbs', 'search'] as const;
type LargeKeyReader = typeof largeKeyReaders[number];
type LargeKeyPlan = { reader: LargeKeyReader; count: number; width: number; length: number; style: 'plain' | 'escaped' | 'unicode'; threads?: boolean; burst?: boolean; editionCopies?: number; editionUnique?: number; editionOwn?: boolean; editionPlaced?: boolean; editionLegacy?: 'explicit' | 'empty' | 'null' | 'thread'; editionRich?: boolean; editionTitle?: 'named' | 'empty'; editionStale?: boolean; editionPrivate?: boolean; activity?: 'stable' | 'related' | 'marks' | 'foreign' | 'edition' };
const largeKeyId = (plan: LargeKeyPlan, index: number) => `large-${index}-` + (plan.style === 'unicode' ? '😀' : plan.style === 'escaped' ? '\\' : 'x').repeat(plan.length);
const largeKeyPaths: Record<LargeKeyReader, string> = {
  pace: '/reading?order=pace-layered', newest: '/reading?order=newest', raw: '/reading?raw=true',
  hopper: '/reading?hopper=large-key-hopper', imported: '/reading/imported',
  memberships: '/hoppers/large-key-hopper/memberships', signals: '/signals', thumbs: '/thumbs',
  search: '/search?source=imported&q=locator',
};
const largeKeyLaw = 'complete accepted-ID cursor walks';
// These are fixture facts: parent index, stored child ID, title and event time.
// Imported dates are canonical whole seconds (store/toIsoUtc); keep the
// children a full second apart. The model groups facts by parent and time.
function largePartRecords(plan: LargeKeyPlan) {
  if (!plan.threads || !['pace', 'newest', 'hopper'].includes(plan.reader)) return [];
  return Array.from({ length: plan.count }, (_, parent) => [0, 1].map(part => ({ parent, id: `burst-${parent}-${part}`, title: `Part ${parent}.${part}`, created: new Date(Date.parse(at(parent)) - 2000 + part * 1000).toISOString() }))).flat();
}

// The Agentic contract permits references to repeat across sections. These
// short, schema-valid fixture IDs isolate lookup multiplicity from cursor size.
// Unknown historical kind retains the live reader's truthy marker rule:
// empty/null means fragment, [] means thread. Pins keep their separate rule.
function editionFacts(plan: LargeKeyPlan) {
  const own = plan.editionOwn === true, rich = plan.editionRich === true, sub = own ? '~own' : 'edition-lookup-sub';
  const origin = 'https://edition-lookup.example/';
  const storedTitle = rich && plan.editionTitle === 'named' ? 'Edition source' : '';
  const parents = Array.from({ length: own ? 3 + (plan.editionUnique ?? 0) : 2 }, (_, index) => {
    const id = own ? String(index).padStart(26, '0') : `edition-${index}`, title = `Edition parent ${index}`, l0 = !own && index === 0;
    const page = rich && !own && !l0 ? `https://publisher.example/archives/${id}/` : null;
    const url = rich && !own ? l0 ? `https://legacy.example/entry/${id}` : page : null;
    return { id, kind: plan.editionStale && index === 0 || own && index === 2 && (plan.editionLegacy === 'empty' || plan.editionLegacy === 'null') || rich && l0 ? 'fragment' : 'thread',
      private: own && index === 0 && plan.editionPrivate === true, withdrawn: own && index === 2, placed: plan.editionPlaced === true && !(own && index === 2), l0,
      title, at: at(index), html: rich && l0 ? `<h1><a href="${url}">${title}</a></h1>` : `<h1>${title}</h1>`, page, url,
      version: rich && !own && index === 1 ? 3 : 1, readVersion: rich && !own && index === 1 ? 1 : null,
      syndication: rich && !own && index === 1 ? [{ url: `https://copies.example/${id}`, version: 1 }] : null };
  });
  const parts = [0, 1].map(index => ({ id: own ? String(1000 + index).padStart(26, '0') : `edition-part-${index}`, kind: 'fragment', private: false, withdrawn: false, placed: false, l0: false,
    title: `Edition child ${index}`, html: `<h1>Edition child ${index}</h1>`, at: new Date(Date.parse(at(1)) - 2000 + index * 1000).toISOString(), page: null, url: null, version: 1, readVersion: null, syndication: null, parent: 1 }));
  if (plan.editionStale) parts.push({ id: own ? String(1002).padStart(26, '0') : 'edition-stale-part', kind: 'fragment', private: false, withdrawn: false, placed: false, l0: false,
    title: 'Edition stale child', html: '<h1>Edition stale child</h1>', at: new Date(Date.parse(at(0)) - 1000).toISOString(), page: null, url: null, version: 1, readVersion: null, syndication: null, parent: 0 });
  return { own, sub, parents, parts, origin, storedTitle, subscriptionTitle: storedTitle === 'Edition source' ? 'Edition source' : { stringTitle: true } };
}
function editionModel(plan: LargeKeyPlan) {
  const facts = editionFacts(plan);
  // Metadata is projected from stored fixture facts, including optional-field
  // presence. The raw receiving entry must also satisfy ReadingEntrySchema.
  // No SQL mapper, URL parser, sanitizer or syndication helper predicts it.
  const card = (row: typeof facts.parents[number], parts: unknown[] = []) => {
    const contentHtml = row.withdrawn ? '' : row.html;
    return { schemaValid: true, id: row.id, source: facts.own ? 'own' : 'imported', kind: row.kind, withdrawn: row.withdrawn, l0: row.l0, contentHtml, private: row.private,
      background: { reasons: row.withdrawn ? ['withdrawn'] : [], placement: row.placed ? 'foreground' : null, blyg: false }, parts, partsPresent: parts.length > 0,
      ...(plan.editionRich ? { displayAt: row.at,
        own: facts.own ? { id: row.id, kind: row.kind, withdrawn: row.withdrawn, updated: row.at, contentHtml,
          private: { present: row.private, value: row.private ? true : null }, draft: { present: false, value: null } } : null,
        imported: facts.own ? null : { subscriptionId: facts.sub, subscriptionTitle: facts.subscriptionTitle, remoteId: row.id, sourceUrl: row.url,
          kind: row.kind, withdrawn: row.withdrawn, l0: row.l0, updated: row.at, observedAt: row.at, contentHtml, pinnedVersionRetained: null,
          version: row.version, readVersion: row.readVersion, syndication: { present: row.syndication !== null, value: row.syndication } }
      } : {}) };
  };
  const refs = [...facts.parents, ...Array.from({ length: plan.editionCopies ?? 1 }, () => facts.parents[1])];
  const sections = Array.from({ length: Math.ceil(refs.length / 50) }, (_, index) => ({ title: `References ${index}`,
    entries: refs.slice(index * 50, (index + 1) * 50).filter((row, offset) => !row.withdrawn && refs.findIndex(first => first.id === row.id) === index * 50 + offset)
      .map(row => card(row, row.kind === 'thread' && plan.burst !== false ? facts.parts.filter(part => facts.parents[part.parent].id === row.id).map(part => ({ sub: facts.sub, id: part.id, label: part.title })) : []))
  })).filter(section => section.entries.length);

  const background = facts.own ? [...facts.parents.filter(row => row.withdrawn).map(row => card(row)), ...(plan.burst !== false ? [...facts.parts].sort((left, right) => Date.parse(right.at) - Date.parse(left.at)).map(row => ({ ...card(row), background: { reasons: ['burst'], placement: null, blyg: false, detail: { thread: facts.parents[row.parent].id } } })) : [])] : null;
  return { edition: { status: 200, sections }, background: background && { status: 200, entries: background } };
}
// An empty stored title has no promised fallback wording. Keep its raw
// word in the trace, while judging the schema's string domain. Named titles
// remain exact; no other field is relaxed by this refinement.
function refineFreeMetadata(actual: unknown, expected: unknown): unknown {
  if (expected && typeof expected === 'object' && !Array.isArray(expected) && Object.keys(expected).length === 1 && 'stringTitle' in expected && expected.stringTitle === true)
    return typeof actual === 'string' ? expected : { invalidSourceTitle: actual ?? null };
  if (Array.isArray(actual) && Array.isArray(expected)) return actual.map((value, index) => refineFreeMetadata(value, expected[index]));
  if (actual && typeof actual === 'object' && !Array.isArray(actual) && expected && typeof expected === 'object' && !Array.isArray(expected)) {
    const fields = expected as Record<string, unknown>;
    return Object.fromEntries(Object.entries(actual).map(([key, value]) => [key, refineFreeMetadata(value, fields[key])]));
  }
  return actual;
}
function resolvedCard(value: unknown, rich = false) {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const own = row.own && typeof row.own === 'object' ? row.own as Record<string, unknown> : null;
  const imported = row.imported && typeof row.imported === 'object' ? row.imported as Record<string, unknown> : null;
  const presence = (object: Record<string, unknown>, key: string) => ({ present: Object.hasOwn(object, key), value: object[key] ?? null });
  return { schemaValid: ReadingEntrySchema.safeParse(value).success, id: own?.id ?? imported?.remoteId ?? null, source: row.source ?? null, kind: row.kind ?? null, withdrawn: row.withdrawn ?? null, l0: row.l0 ?? null,
    contentHtml: row.contentHtml ?? null, private: own?.private === true, background: row.background ?? null, parts: Array.isArray(row.parts) ? row.parts : [], partsPresent: Object.hasOwn(row, 'parts'),
    ...(rich ? { displayAt: row.displayAt ?? null,
      own: own ? { id: own.id ?? null, kind: own.kind ?? null, withdrawn: own.withdrawn ?? null, updated: own.updated ?? null, contentHtml: own.contentHtml ?? null,
        private: presence(own, 'private'), draft: presence(own, 'draft') } : null,
      imported: imported ? { subscriptionId: imported.subscriptionId ?? null, subscriptionTitle: imported.subscriptionTitle ?? null, remoteId: imported.remoteId ?? null,
        sourceUrl: imported.sourceUrl ?? null, kind: imported.kind ?? null, withdrawn: imported.withdrawn ?? null, l0: imported.l0 ?? null,
        updated: imported.updated ?? null, observedAt: imported.observedAt ?? null, contentHtml: imported.contentHtml ?? null, pinnedVersionRetained: imported.pinnedVersionRetained ?? null,
        version: imported.version ?? null, readVersion: imported.readVersion ?? null, syndication: presence(imported, 'syndication') } : null
    } : {}) };
}
async function driveEdition(plan: LargeKeyPlan, cookie: string, app: ReturnType<typeof makeApp>, meter: ReturnType<typeof measureD1>, observe: (checkpoint: string, value: unknown) => void) {
  const facts = editionFacts(plan);
  if (!facts.own) await env.DB.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,title,created) VALUES('edition-lookup-sub','blyg','https://edition-lookup.example/','https://edition-lookup.example/feed.xml',?,'2026-01-01')").bind(facts.storedTitle).run();
  // Fixture writes have no intermediate observation; one batch keeps the
  // same ordered SQL effects without a separate RPC for every own version.
  const inserts: D1PreparedStatement[] = [];
  for (const row of [...facts.parents, ...facts.parts]) {
    const part = facts.parts.find(part => part.id === row.id), reasons = part ? '["burst"]' : null, detail = part ? JSON.stringify({ thread: facts.parents[part.parent].id }) : null, md = `# ${row.title}`, html = row.html;
    if (facts.own) {
      inserts.push(env.DB.prepare('INSERT INTO items(id,kind,status,created,updated,version,content_md,bg_reasons,bg_detail) VALUES(?,?,?,?,?,?,?,?,?)').bind(row.id, row.withdrawn ? 'withdrawn' : row.kind, row.private ? 'private' : 'public', row.at, row.at, row.private ? 0 : row.withdrawn ? 2 : 1, md, reasons, detail));
      if (row.private) inserts.push(env.DB.prepare('INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES(?,1,?,?,?)').bind(row.id, md, html, row.at));
      else {
        inserts.push(env.DB.prepare('INSERT INTO versions(item_id,version,kind,content_md,content_hash,content_html,published_at) VALUES(?,1,?,?,?,?,?)').bind(row.id, row.kind, md, 'fixture', html, row.at));
        if (row.withdrawn) inserts.push(env.DB.prepare("INSERT INTO versions(item_id,version,kind,content_md,content_hash,content_html,published_at) VALUES(?,2,'withdrawn',?,'fixture','',?)").bind(row.id, md, row.at));
      }
    } else inserts.push(env.DB.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_md,content_html,bg_reasons,bg_detail,l0) VALUES(?,?,?,'current',1,?,?,?,?,?,?,?,?)").bind(facts.sub, row.id, row.kind, row.at, row.at, row.at, md, html, reasons, detail, row.l0 ? 1 : 0));
    if (!facts.own && plan.editionRich) {
      inserts.push(env.DB.prepare('UPDATE imported_items SET page=?,version=?,syndication_json=? WHERE subscription_id=? AND remote_id=?')
        .bind(row.page, row.version, row.syndication ? JSON.stringify(row.syndication) : row.l0 ? 'not-json' : null, facts.sub, row.id));
      if (row.readVersion !== null) inserts.push(env.DB.prepare('INSERT INTO read_state(subscription_id,remote_id,read_version,updated) VALUES(?,?,?,?)').bind(facts.sub, row.id, row.readVersion, row.at));
    }
    if (row.placed) inserts.push(env.DB.prepare("INSERT INTO reading_placement(source,sub,id,placement,at) VALUES(?,?,?,'foreground','2026-01-01')").bind(facts.own ? 'own' : 'imported', facts.own ? '' : facts.sub, row.id));
  }
  if (facts.own && plan.editionLegacy && plan.editionLegacy !== 'explicit') inserts.push(env.DB.prepare("UPDATE versions SET kind=NULL,content_md='',transclusions=? WHERE item_id=? AND version=1")
    .bind(plan.editionLegacy === 'empty' ? '' : plan.editionLegacy === 'thread' ? '[]' : null, facts.parents[2].id));
  await env.DB.batch(inserts);
  const refs = [...facts.parents.map(row => ({ sub: facts.sub, remoteId: row.id })), ...Array.from({ length: plan.editionCopies ?? 1 }, () => ({ sub: facts.sub, remoteId: facts.parents[1].id }))];
  const edition = { agent: { name: 'lookup oracle' }, sections: Array.from({ length: Math.ceil(refs.length / 50) }, (_, index) => ({ title: `References ${index}`, entries: refs.slice(index * 50, (index + 1) * 50) })) };
  for (const method of ['PUT', 'GET']) {
    const context = createExecutionContext(); meter.reset();
    const response = await app.fetch(new Request(BASE + '/blyg/api/agentic/default', { method, headers: { cookie, origin: BASE, 'content-type': 'application/json' }, ...(method === 'PUT' ? { body: JSON.stringify({ edition, expectedRevision: 0 }) } : {}) }), { ...env, DB: meter.db }, context);
    const text = await response.text(); await waitOnExecutionContext(context); observe('binding-arguments', { ...meter.bindings });
    let value: unknown; try { value = JSON.parse(text); } catch { /* Status and missing layout stay visible. */ }
    const layout = value && typeof value === 'object' ? (value as { layout?: { sections?: unknown } }).layout : null;
    const sections = Array.isArray(layout?.sections) ? layout.sections.map(section => {
      if (!section || typeof section !== 'object') return null;
      const row = section as { title?: unknown; entries?: unknown };
      return { title: row.title ?? null, entries: Array.isArray(row.entries) ? row.entries.map(ref => resolvedCard(ref && typeof ref === 'object' ? (ref as { entry?: unknown }).entry : null, plan.editionRich === true)) : null };
    }) : null;
    const checkpoint = method === 'PUT' ? 'edition-put' : 'edition-get', valueToObserve = { status: response.status, sections };
    const fields: { path: string[]; accepts: 'string' }[] = [];
    if (plan.editionRich && !facts.own && facts.storedTitle === '' && sections) sections.forEach((section, sectionIndex) => {
      section?.entries?.forEach((entry, entryIndex) => {
        if (entry?.imported && typeof entry.imported.subscriptionTitle === 'string')
          fields.push({ path: ['sections', String(sectionIndex), 'entries', String(entryIndex), 'imported', 'subscriptionTitle'], accepts: 'string' });
      });
    });
    if (fields.length) observeWithChoices(observe, checkpoint, valueToObserve, { law: largeKeyLaw,
      authority: 'src/contract/routes.ts importedEntry.subscriptionTitle is a string; no exact fallback wording is promised when the stored title is empty. Every field outside these paths remains exact.', fields });
    else observe(checkpoint, valueToObserve);
  }
  if (facts.own) {
    const context = createExecutionContext(); meter.reset();
    const response = await app.fetch(new Request(BASE + '/blyg/api/reading?sub=own&background=true&order=newest&limit=50', { headers: { cookie } }), { ...env, DB: meter.db }, context);
    let value: unknown; try { value = await response.json(); } catch { /* Missing data stays visible. */ }
    await waitOnExecutionContext(context); observe('binding-arguments', { ...meter.bindings });
    const items = value && typeof value === 'object' ? (value as { items?: unknown }).items : null;
    observe('edition-background', { status: response.status, entries: Array.isArray(items) ? items.map(row => resolvedCard(row, plan.editionRich === true)) : null });
  }
}

function largeKeyModel(plan: LargeKeyPlan) {
  const parts = largePartRecords(plan);
  const rows = Array.from({ length: plan.count }, (_, index) => ({ id: largeKeyId(plan, index), at: Date.parse(at(index)), parts: plan.burst === false ? [] : parts.filter(part => part.parent === index).map(part => ({ sub: 'large-key-sub', id: part.id, label: part.title })) }));
  // With folding disabled, Feed shows the parts as ordinary arrivals. Hopper
  // membership still names only the parents, so that neighbor isolates parts.
  if (plan.burst === false && plan.reader !== 'hopper') rows.push(...parts.map(part => ({ id: part.id, at: Date.parse(part.created), parts: [] })));
  rows.sort((left, right) => right.at - left.at);
  const pages: { status: number; ids: (string | null)[]; parts: unknown[][]; partsPresent: boolean[]; limit: number | null; more: boolean; code: string | null }[] = Array.from({ length: Math.ceil(rows.length / plan.width) }, (_, index) => ({ status: 200, ids: rows.slice(index * plan.width, (index + 1) * plan.width).map(row => row.id), parts: rows.slice(index * plan.width, (index + 1) * plan.width).map(row => row.parts), partsPresent: rows.slice(index * plan.width, (index + 1) * plan.width).map(row => row.parts.length > 0), limit: plan.width, more: (index + 1) * plan.width < rows.length, code: null }));
  const stopped = plan.activity === 'related' && pages.length > 1;
  return { edition: plan.activity === 'edition' ? editionModel(plan) : null, pages: stopped ? [pages[0], { status: 409, ids: [], parts: [], partsPresent: [], limit: null, more: false, code: 'cursor-expired' }] : pages, stopped };
}

oracleProperty({
  id: 'large-key-cursor-receiving',
  owns: ['src/d1-tuples.ts', 'src/interactions.ts#withLabels', 'src/agentic.ts#readEdition', 'src/cursor-page.ts#cursorPage', 'src/reading-data.ts#readingData', 'src/reading-data.ts#readingEntries', 'src/imported-reading.ts#importedReading', 'src/read-api.ts#listHopperMembershipsOperation', 'src/read-api.ts#listSignalsOperation', 'src/read-api.ts#listThumbsOperation', 'src/read-api.ts#searchOperation'],
  law: { statement: 'For every static accepted imported-ID history, each reader returns complete ordered pages exactly once; relevant source mutations expire the acquisition, read marks preserve it, and another collection rejects its cursor. Resolved Agentic references retain each entry and its burst once, including repeated references across sections.',
    authority: 'docs/api.md Read and poll: complete generation-bound walks and collection ordering; src/importer/transition.ts accepted nonempty IDs; src/contract/routes.ts ReadingEntry.parts and existing imported resource schemas/cursor input bound; Cloudflare D1 platform argument limits; docs/api.md199 and docs/api-cleanup-progress.md249 preserved legacy authored-kind interpretation; src/contract/agentic.ts resolved reading entries and the existing Agentic edition layout law (src/agentic.ts readEdition and test/agentic.test.ts).',
    limits: 'Native local Worker/D1 owner HTTP;2..5first-version imported fragments, distinct canonical whole-second timestamps, plain/escaped/Unicode IDs up to18000code points, widths1..3. Wide histories also cross40..60threads, widths40..50 and40000..60000plain/escaped characters. Native burst parts retain their IDs, labels and creation order while folding is on; when off they are ordinary Feed arrivals and the unchanged hopper contains only its parents. One related body/signal event, read marks or a foreign collection request crosses acquisition state; A post-walk Agentic PUT/GET phase uses two imported or3..204 own short-ID parents,0..150 repeated references, imported/own/public/private/withdrawn fixtures and the existing50-entry section cap. Legacy withdrawn predecessors cross explicit kind and unknown kind with empty/null/truthy markers, preserving the existing live Reading classification; rich source fixtures retain declared page and L0 link URLs, named and default-empty subscription titles (only the supplied name is exact), versions, read marks and optional published copies, plus timestamps and nested entry fields; explicit parent foreground placements cross later triple groups; parts and withdrawn entries remain unplaced. Stale cached burst targets on a fragment cannot attach parts to it. Own Background is checked too. Owner-only permissions, no cloud billing or constant-scan claim.' },
  histories: {
    arbitrary: fc.oneof(
      { weight: 9, arbitrary: fc.record({ reader: fc.constantFrom(...largeKeyReaders), count: fc.integer({ min: 2, max: 5 }), width: fc.integer({ min: 1, max: 3 }), length: fc.integer({ min: 0, max: 18000 }), style: fc.constantFrom('plain' as const, 'escaped' as const, 'unicode' as const), threads: fc.boolean(), burst: fc.boolean(), editionUnique: fc.integer({ min: 0, max: 201 }), editionCopies: fc.integer({ min: 0, max: 150 }), editionOwn: fc.boolean(), editionPlaced: fc.boolean(), editionStale: fc.boolean(), editionRich: fc.boolean(), editionTitle: fc.constantFrom('named' as const, 'empty' as const), editionLegacy: fc.constantFrom('explicit' as const, 'empty' as const, 'null' as const, 'thread' as const), editionPrivate: fc.boolean(), activity: fc.constantFrom('stable' as const, 'related' as const, 'marks' as const, 'foreign' as const, 'edition' as const) }) },
      { weight: 1, arbitrary: fc.record({ reader: fc.constantFrom('newest' as const, 'memberships' as const, 'thumbs' as const), count: fc.integer({ min: 40, max: 60 }), width: fc.integer({ min: 40, max: 50 }), length: fc.integer({ min: 40000, max: 60000 }), style: fc.constantFrom('plain' as const, 'escaped' as const), threads: fc.boolean(), burst: fc.boolean(), editionUnique: fc.integer({ min: 0, max: 201 }), editionCopies: fc.integer({ min: 0, max: 150 }), editionOwn: fc.boolean(), editionPlaced: fc.boolean(), editionStale: fc.boolean(), editionRich: fc.boolean(), editionTitle: fc.constantFrom('named' as const, 'empty' as const), editionLegacy: fc.constantFrom('explicit' as const, 'empty' as const, 'null' as const, 'thread' as const), editionPrivate: fc.boolean(), activity: fc.constantFrom('stable' as const, 'related' as const, 'marks' as const, 'foreign' as const, 'edition' as const) }) },
    ),
    runs: 25, fixedSeeds: [20261130], states: [...largeKeyReaders, 'long-boundary', 'escaped-boundary', 'unicode-boundary', 'short-boundary', 'relevant-expiry', 'marks-preserved', 'foreign-rejected', 'burst-parts', 'burst-off', 'edition-duplicates', 'edition-own', 'edition-private', 'edition-distinct', 'edition-over-200', 'edition-placed', 'legacy-empty-marker', 'legacy-null-marker', 'legacy-thread-marker', 'edition-rich-own', 'source-title-named', 'source-title-empty', 'stale-own-part', 'stale-imported-part'],
    constructed: [
      ...largeKeyReaders.map(reader => ({ name: reader, build: (plan: LargeKeyPlan) => ({ ...plan, reader, count: 3, width: 1, length: 18000, style: 'plain' as const, activity: 'stable' as const }), enters: [reader, 'long-boundary'] })),
      { name: 'escaped boundary', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 3, width: 1, length: 9000, style: 'escaped' as const }), enters: ['escaped-boundary', 'long-boundary'] },
      { name: 'Unicode boundary', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'imported' as const, count: 3, width: 1, length: 4000, style: 'unicode' as const }), enters: ['unicode-boundary', 'long-boundary'] },
      ...(['newest', 'memberships', 'thumbs'] as const).map(reader => ({ name: `wide-${reader}`, build: (plan: LargeKeyPlan) => ({ ...plan, reader, count: 51, width: 50, length: 50000, style: 'plain' as const, threads: true, burst: true }), enters: [reader, 'long-boundary'] })),
      { name: 'long key expires after body change', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'imported' as const, count: 3, width: 1, length: 9000, style: 'plain' as const, activity: 'related' as const }), enters: ['relevant-expiry', 'long-boundary'] },
      { name: 'long key survives read marks', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'pace' as const, count: 3, width: 1, length: 9000, style: 'plain' as const, activity: 'marks' as const }), enters: ['marks-preserved', 'long-boundary'] },
      { name: 'long key stays with its collection', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 3, width: 1, length: 9000, style: 'plain' as const, activity: 'foreign' as const }), enters: ['foreign-rejected', 'long-boundary'] },
      { name: 'short signal expiry neighbor', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'signals' as const, count: 3, width: 1, length: 0, activity: 'related' as const }), enters: ['relevant-expiry', 'short-boundary'] },
      { name: 'duplicate edition references across chunks', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: false, editionCopies: 49, editionOwn: false, editionPlaced: false, editionPrivate: false }), enters: ['edition-duplicates', 'short-boundary'] },
      { name: 'own edition parameter boundary', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: false, editionUnique: 0, editionCopies: 98, editionOwn: true, editionLegacy: 'explicit' as const, editionPlaced: false, editionPrivate: true }), enters: ['edition-own', 'edition-private'] },
      { name: 'own edition parameter neighbor', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: false, editionUnique: 0, editionCopies: 97, editionOwn: true, editionLegacy: 'explicit' as const, editionPlaced: false, editionPrivate: false }), enters: ['edition-own'] },
      { name: 'distinct own edition parameter boundary', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: false, editionUnique: 98, editionCopies: 0, editionOwn: true, editionLegacy: 'explicit' as const, editionPlaced: true, editionPrivate: true }), enters: ['edition-own', 'edition-private', 'edition-distinct', 'edition-placed'] },
      { name: 'distinct own edition parameter neighbor', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: false, editionUnique: 97, editionCopies: 0, editionOwn: true, editionLegacy: 'explicit' as const, editionPlaced: true, editionPrivate: false }), enters: ['edition-own'] },
      { name: 'own edition beyond two groups', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: false, editionUnique: 198, editionCopies: 0, editionOwn: true, editionLegacy: 'explicit' as const, editionPlaced: true, editionPrivate: true }), enters: ['edition-own', 'edition-distinct', 'edition-over-200', 'edition-placed'] },
      { name: 'own edition two-group neighbor', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: false, editionUnique: 197, editionCopies: 0, editionOwn: true, editionLegacy: 'explicit' as const, editionPlaced: true, editionPrivate: false }), enters: ['edition-own', 'edition-distinct'] },
      ...(['empty', 'null', 'thread'] as const).map(editionLegacy => ({ name: `legacy-${editionLegacy}-marker`, build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: false, editionUnique: 0, editionCopies: 0, editionOwn: true, editionPrivate: false, editionPlaced: false, editionLegacy }), enters: [`legacy-${editionLegacy}-marker`] })),
      ...(['named', 'empty'] as const).map(editionTitle => ({ name: `source-title-${editionTitle}`, build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: true, editionTitle, editionUnique: 0, editionCopies: 1, editionOwn: false, editionPrivate: false, editionPlaced: true, editionLegacy: 'explicit' as const }), enters: [`source-title-${editionTitle}`] })),
      { name: 'own rich entry metadata', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: false, editionRich: true, editionUnique: 0, editionCopies: 0, editionOwn: true, editionPrivate: true, editionPlaced: true, editionLegacy: 'empty' as const }), enters: ['edition-rich-own'] },
      ...([false, true] as const).map(editionOwn => ({ name: editionOwn ? 'stale-own-part' : 'stale-imported-part', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 2, width: 1, length: 0, threads: false, burst: true, activity: 'edition' as const, editionStale: true, editionRich: false, editionUnique: 0, editionCopies: 1, editionOwn, editionPrivate: false, editionPlaced: false, editionLegacy: 'explicit' as const }), enters: [editionOwn ? 'stale-own-part' : 'stale-imported-part'] })),
      { name: 'burst disabled in hopper', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'hopper' as const, count: 3, width: 1, length: 0, threads: true, burst: false, activity: 'stable' as const }), enters: ['burst-off', 'short-boundary'] },
      { name: 'thread parts', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'newest' as const, count: 3, width: 1, length: 0, threads: true, burst: true, activity: 'stable' as const }), enters: ['burst-parts', 'short-boundary'] },
      { name: 'short-key neighbor', build: (plan: LargeKeyPlan) => ({ ...plan, reader: 'pace' as const, count: 3, width: 1, length: 0 }), enters: ['short-boundary'] },
    ],
  },
  model: largeKeyModel,
  reached: (plan, trace) => trace.some(event => event.checkpoint === 'walk-complete' || event.checkpoint === 'walk-stopped' && (event.value as { status: number }).status === 409) ? [plan.reader,
    ...(trace.some(event => event.checkpoint === 'edition-get' && (event.value as { status: number }).status === 200) ? [...((plan.editionCopies ?? 1) > 0 ? ['edition-duplicates'] : []), ...(plan.editionOwn ? ['edition-own'] : []), ...(plan.editionOwn && (plan.editionUnique ?? 0) >= 98 ? ['edition-distinct'] : []), ...(plan.editionOwn && (plan.editionUnique ?? 0) >= 198 ? ['edition-over-200'] : []), ...(plan.editionPlaced ? ['edition-placed'] : []), ...(plan.editionRich ? plan.editionOwn ? ['edition-rich-own'] : [`source-title-${plan.editionTitle ?? 'empty'}`] : []), ...(plan.editionStale ? [plan.editionOwn ? 'stale-own-part' : 'stale-imported-part'] : []), ...(plan.editionOwn && plan.editionLegacy && plan.editionLegacy !== 'explicit' && trace.some(event => event.checkpoint === 'edition-background' && (event.value as { status: number }).status === 200) ? [`legacy-${plan.editionLegacy}-marker`] : []), ...(plan.editionOwn && plan.editionPrivate ? ['edition-private'] : [])] : []),
    ...(trace.some(event => event.checkpoint === 'burst-rule' && (event.value as { disabled: boolean }).disabled) ? ['burst-off'] : []),
    ...(trace.some(event => event.checkpoint === 'page' && (event.value as { parts?: unknown[][] }).parts?.some(parts => parts.length > 0)) ? ['burst-parts'] : []),
    ...(trace.some(event => event.checkpoint === 'walk-stopped' && (event.value as { status: number }).status === 409) ? ['relevant-expiry'] : []),
    ...(plan.activity === 'marks' && trace.some(event => event.checkpoint === 'source-event') ? ['marks-preserved'] : []),
    ...(trace.some(event => event.checkpoint === 'foreign-cursor' && (event.value as { status: number }).status === 400) ? ['foreign-rejected'] : []),
    ...(plan.length === 0 ? ['short-boundary'] : []),
    ...(trace.some(event => event.checkpoint === 'page' && (event.value as { more?: boolean; ids?: string[] }).more && (event.value as { ids: string[] }).ids.some(id => new TextEncoder().encode(JSON.stringify(id)).length > 8192)) ? ['long-boundary'] : []),
    ...(plan.style === 'escaped' && plan.length ? ['escaped-boundary'] : []), ...(plan.style === 'unicode' && plan.length ? ['unicode-boundary'] : []),
  ] : [],
  driver: async (plan, observe) => {
    await withOracleStorage(async () => {
      await env.DB.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,created) VALUES('large-key-sub','blyg','https://large-key.example/','https://large-key.example/feed.xml','2026-01-01')").run();
      await env.DB.prepare("INSERT INTO hoppers(id,name,created) VALUES('large-key-hopper','Large keys','2026-01-01')").run();
      for (let index = 0; index < plan.count; index++) await env.DB.batch([
        env.DB.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_md,content_html) VALUES('large-key-sub',?,?,'current',1,?,?,?,'locator fixture','<p>locator fixture</p>')").bind(largeKeyId(plan, index), plan.threads ? 'thread' : 'fragment', at(index), at(index), at(index)),
        env.DB.prepare("INSERT INTO signals(subscription_id,remote_id,thumb,at) VALUES('large-key-sub',?,1,?)").bind(largeKeyId(plan, index), at(index)),
        env.DB.prepare("INSERT INTO hopper_items(hopper_id,subscription_id,remote_id,added_at) VALUES('large-key-hopper','large-key-sub',?,?)").bind(largeKeyId(plan, index), at(index)),
      ]);
      for (const part of largePartRecords(plan)) await env.DB.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,created,updated,observed_at,content_html,bg_reasons,bg_detail) VALUES('large-key-sub',?,'fragment','current',1,?,?,?,?,'[\"burst\"]',?)")
        .bind(part.id, part.created, part.created, part.created, `<h1>${part.title}</h1>`, JSON.stringify({ thread: largeKeyId(plan, part.parent) })).run();
      if (plan.burst === false) {
        await env.DB.prepare(`INSERT INTO settings(key,value) VALUES('bg_rules','{"burst":false}')
          ON CONFLICT(key) DO UPDATE SET value=json_set(COALESCE(settings.value,'{}'),'$.burst',json('false'))`).run();
        observe('burst-rule', { disabled: await env.DB.prepare("SELECT json_extract(value,'$.burst') AS disabled FROM settings WHERE key='bg_rules'").first<number>('disabled') === 0 });
      }
      const cookie = await login(), app = makeApp('/blyg'), meter = measureD1(env.DB);
      let cursor: string | undefined, pages = 0;
      do {
        const path = largeKeyPaths[plan.reader], query = new URLSearchParams({ limit: String(plan.width), ...(cursor ? { cursor } : {}) });
        const context = createExecutionContext(); meter.reset();
        const response = await app.fetch(new Request(BASE + '/blyg/api' + path + (path.includes('?') ? '&' : '?') + query, { headers: { cookie } }), { ...env, DB: meter.db }, context);
        const text = await response.text(); await waitOnExecutionContext(context);
        observe('binding-arguments', { ...meter.bindings });
        let json: { code?: string; items?: Record<string, unknown>[]; page?: { limit: number; nextCursor: string | null } } = {};
        try { const value: unknown = JSON.parse(text); if (value && typeof value === 'object' && !Array.isArray(value)) json = value; } catch { /* The status and missing page remain observations. */ }
        const rows = Array.isArray(json.items) ? json.items : [];
        const ids = rows.map(row => {
          if (!row || typeof row !== 'object') return null;
          const id = plan.reader === 'pace' || plan.reader === 'newest' || plan.reader === 'raw' || plan.reader === 'hopper' ? (row.imported as { remoteId: string } | undefined)?.remoteId : plan.reader === 'search' ? row.id : row.remoteId;
          return typeof id === 'string' ? id : null;
        });
        observe('page', { status: response.status, ids, parts: rows.map(row => row && typeof row === 'object' && Array.isArray(row.parts) ? row.parts : []), partsPresent: rows.map(row => Boolean(row && typeof row === 'object' && Object.hasOwn(row, 'parts'))), limit: json.page?.limit ?? null, more: json.page?.nextCursor != null, code: response.status === 200 ? null : json.code ?? null });
        if (response.status !== 200 || !json.page || !Array.isArray(json.items)) { observe('walk-stopped', { status: response.status }); return; }
        cursor = json.page.nextCursor ?? undefined;
        if (pages === 0 && cursor && plan.activity === 'related') {
          const changed = plan.reader === 'signals'
            ? await env.DB.prepare("UPDATE signals SET thumb=-1 WHERE subscription_id='large-key-sub' AND remote_id=?").bind(largeKeyId(plan, 0)).run()
            : await env.DB.prepare("UPDATE imported_items SET content_html='<p>changed locator fixture</p>' WHERE subscription_id='large-key-sub' AND remote_id=?").bind(largeKeyId(plan, 0)).run();
          observe('source-event', { changed: changed.meta.changes > 0 });
        } else if (pages === 0 && cursor && plan.activity === 'marks') {
          await markRead(env.DB, 'large-key-sub', largeKeyId(plan, 0), 1);
          observe('source-event', { changed: await env.DB.prepare("SELECT read_version FROM read_state WHERE subscription_id='large-key-sub' AND remote_id=?").bind(largeKeyId(plan, 0)).first('read_version') === 1 });
        } else if (pages === 0 && cursor && plan.activity === 'foreign') {
          const context = createExecutionContext(), path = plan.reader === 'imported' ? '/reading?order=pace-layered' : '/reading/imported';
          const foreign = await app.fetch(new Request(BASE + '/blyg/api' + path + (path.includes('?') ? '&' : '?') + new URLSearchParams({ limit: String(plan.width), cursor }), { headers: { cookie } }), { ...env, DB: meter.db }, context);
          const body = await foreign.json() as { code?: string }; await waitOnExecutionContext(context);
          observe('foreign-cursor', { status: foreign.status, code: body.code ?? null });
        }
        if (++pages > plan.count + largePartRecords(plan).length + 1) { observe('non-progress', pages); return; }
      } while (cursor);
      observe('walk-complete', true);
      if (plan.activity === 'edition') await driveEdition(plan, cookie, app, meter, observe);
    });
  },
  check: (_plan, trace, expected) => {
    for (const event of trace.filter(event => event.checkpoint === 'binding-arguments')) {
      const actual = event.value as { maxStringBytes: number; maxParameters: number };
      if (actual.maxStringBytes > 2000000 || actual.maxParameters > 100) return violation('binding-arguments', 'Invalid D1 binding arguments', largeKeyLaw, { actual, expected: { maxStringBytes: 2000000, maxParameters: 100 } });
    }
    for (const event of trace.filter(event => event.checkpoint === 'burst-rule')) { const mismatch = differs('burst-rule', largeKeyLaw, event.value, { disabled: true }); if (mismatch) return mismatch; }
    for (const event of trace.filter(event => event.checkpoint === 'source-event')) { const mismatch = differs('source-event', largeKeyLaw, event.value, { changed: true }); if (mismatch) return mismatch; }
    for (const event of trace.filter(event => event.checkpoint === 'foreign-cursor')) { const mismatch = differs('foreign-cursor', largeKeyLaw, event.value, { status: 400, code: 'invalid-input' }); if (mismatch) return mismatch; }
    for (const checkpoint of ['edition-put', 'edition-get', 'edition-background']) {
      const actual = trace.filter(event => event.checkpoint === checkpoint).map(event => event.value), wanted = expected.edition ? checkpoint === 'edition-background' ? expected.edition.background ? [expected.edition.background] : [] : [expected.edition.edition] : [];
      const mismatch = differs(checkpoint, largeKeyLaw, refineFreeMetadata(actual, wanted), wanted); if (mismatch) return mismatch;
    }
    const pages = trace.filter(event => event.checkpoint === 'page');
    for (const [index, page] of pages.entries()) {
      const actual = page.value as { status: number };
      const status = differs('page', largeKeyLaw, actual.status, expected.pages[index]?.status); if (status) return status;
      const mismatch = differs('page', largeKeyLaw, page.value, expected.pages[index]); if (mismatch) return mismatch;
    }
    return differs('walk-complete', largeKeyLaw, { pages: pages.length, complete: trace.some(event => event.checkpoint === 'walk-complete'), stopped: trace.some(event => event.checkpoint === 'walk-stopped') }, { pages: expected.pages.length, complete: !expected.stopped, stopped: expected.stopped }) ?? pass;
  },
  calibrations: [{ name: 'missing boundary identity', law: largeKeyLaw, history: { constructed: 'short-key neighbor' }, corrupt: trace => trace.map(event => event.checkpoint === 'page' ? { ...event, value: { ...(event.value as { ids: string[] }), ids: (event.value as { ids: string[] }).ids.slice(1) } } : event) },
    { name: 'edition repeats a burst part', law: largeKeyLaw, history: { constructed: 'duplicate edition references across chunks' }, corrupt: trace => trace.map(event => event.checkpoint === 'edition-get' ? { ...event, value: { ...(event.value as object), sections: [{ title: 'References 0', entries: editionModel({ reader: 'newest', count: 2, width: 1, length: 0, style: 'plain', burst: true, editionOwn: false }).edition.sections[0].entries.map((entry, index) => index === 1 ? { ...entry, parts: [...entry.parts, entry.parts[0]] } : entry) }] } } : event) },
    { name: 'missing thread parts', law: largeKeyLaw, history: { constructed: 'thread parts' }, corrupt: trace => trace.map(event => event.checkpoint === 'page' ? { ...event, value: { ...(event.value as object), parts: [] } } : event) },
    { name: 'reordered thread parts', law: largeKeyLaw, history: { constructed: 'thread parts' }, corrupt: trace => trace.map(event => event.checkpoint === 'page' ? { ...event, value: { ...(event.value as { parts: unknown[][] }), parts: (event.value as { parts: unknown[][] }).parts.map(parts => [...parts].reverse()) } } : event) },
  ],
});

/** Thumb labels received through a hopper source use the ordinary import for
 * that origin. Trailing slashes do not split the origin, while another origin
 * can carry the same remote ID without affecting the continuation. */
const thumbOriginLaw = 'thumb cursors follow labels across origin spellings';
const thumbOriginHistories = [1, 3].flatMap(extraSlashes =>
  [true, false].map(relevant => ({ extraSlashes, relevant })));
type ThumbOriginPlan = typeof thumbOriginHistories[number];

async function driveThumbOrigin(plan: ThumbOriginPlan, observe: Observe, rawEquality = false) {
  await withOracleStorage(async () => {
    const app = makeApp('/blyg'), cookie = await login();
    const origin = 'https://thumb-origin.example';
    const db = env.DB;
    const subscription = (id: string, url: string, hopper: string | null) => db.prepare(
      "INSERT INTO subscriptions(id,kind,origin,feed_url,created,hopper_feed) VALUES(?,'blyg',?,?,'2026-01-01',?)",
    ).bind(id, url, `${url}feed.xml`, hopper);
    await db.batch([
      subscription('thumb-ordinary', origin + '/', null),
      subscription('thumb-hopper', origin + '/'.repeat(plan.extraSlashes + 1), origin + '/hopper.xml'),
      subscription('thumb-other', 'https://thumb-other.example/', null),
    ]);
    const imported = (sub: string, id: string, label: string, time: string) => db.prepare(
      "INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,updated,observed_at,content_html) VALUES(?,?,'fragment','current',1,?,?,?)",
    ).bind(sub, id, time, time, `<p>${label}</p>`);
    await db.batch([
      imported('thumb-ordinary', 'head', 'Head label', at(2)),
      imported('thumb-ordinary', 'tail', 'Tail before', at(1)),
      imported('thumb-other', 'tail', 'Other label', at(1)),
      db.prepare("INSERT INTO signals(subscription_id,remote_id,thumb,at) VALUES('thumb-hopper','head',1,?),('thumb-hopper','tail',1,?)").bind(at(2), at(1)),
    ]);
    if (rawEquality) {
      const sql = await db.prepare("SELECT sql FROM sqlite_master WHERE name='change_imported_items_update'").first<string>('sql');
      const alternative = sql?.replaceAll("rtrim(target.origin,'/')=rtrim(source.origin,'/')", 'target.origin=source.origin');
      if (!alternative || alternative === sql) throw new Error('Thumb origin calibration did not alter the native trigger');
      await db.batch([db.prepare('DROP TRIGGER change_imported_items_update'), db.prepare(alternative)]);
    }
    async function page(limit: number, cursor?: string) {
      const query = new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}) });
      const context = createExecutionContext();
      try {
        const response = await app.fetch(new Request(BASE + '/blyg/api/thumbs?' + query, { headers: { cookie } }), env, context);
        const body = await response.json<{ items?: { label: string }[]; page?: { nextCursor: string }; code?: string }>();
        return { status: response.status, labels: body.items?.map(item => item.label) ?? [], cursor: body.page?.nextCursor, code: body.code ?? null };
      } finally { await waitOnExecutionContext(context); }
    }
    const first = await page(1);
    observe('first page', { status: first.status, labels: first.labels, hasCursor: Boolean(first.cursor) });
    await db.prepare("UPDATE imported_items SET content_html='<p>Tail after</p>' WHERE subscription_id=? AND remote_id='tail'")
      .bind(plan.relevant ? 'thumb-ordinary' : 'thumb-other').run();
    const continued = await page(1, first.cursor);
    observe('continuation', { status: continued.status, labels: continued.labels, code: continued.code });
    const fresh = await page(2);
    observe('fresh page', { status: fresh.status, labels: fresh.labels });
  });
}

oracleProperty({
  id: 'thumb-origin-label-generation',
  owns: ['src/read-api.ts#listThumbsOperation', 'src/cursor-page.ts#cursorPage'],
  law: {
    statement: 'For every tested pair of ordinary and hopper subscriptions, a label change for the same normalized origin expires the saved Thumbs cursor; a same-ID edit at a different origin preserves it.',
    authority: 'docs/api.md Thumbs labels and generation-bound cursors; migration 0068 records the existing trailing-slash equivalence.',
    limits: 'Two page entries, two trailing-slash distances, another origin carrying a duplicate remote ID, and local owner HTTP on native D1.',
  },
  histories: thumbOriginHistories,
  model: plan => ({
    continuation: plan.relevant ? { status: 409, labels: [], code: 'cursor-expired' } : { status: 200, labels: ['Tail before'], code: null },
    fresh: { status: 200, labels: ['Head label', plan.relevant ? 'Tail after' : 'Tail before'] },
  }),
  driver: driveThumbOrigin,
  check: (_plan, trace, model) => differs('first page', thumbOriginLaw, trace.find(event => event.checkpoint === 'first page')?.value,
    { status: 200, labels: ['Head label'], hasCursor: true })
    ?? differs('continuation', thumbOriginLaw, trace.find(event => event.checkpoint === 'continuation')?.value, model.continuation)
    ?? differs('fresh page', thumbOriginLaw, trace.find(event => event.checkpoint === 'fresh page')?.value, model.fresh) ?? pass,
  calibrations: [{
    name: 'raw origin equality misses the label change', law: thumbOriginLaw, history: { enumerated: 0 },
    driver: (plan, observe) => driveThumbOrigin(plan, observe, true),
  }],
});
