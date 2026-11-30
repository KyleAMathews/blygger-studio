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
 * thumbs, names and imported hopper IDs. It never reads revisions, cursor bytes,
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
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { ImportedReadingEntrySchema } from '../src/contract/routes.ts';
import { makeApp } from '../src/index.ts';
import { BASE, login } from './helpers.ts';
import { measureD1 } from '../test-oracles/d1-work.ts';
import { withOracleStorage } from './oracle-storage.ts';

const operations = ['listInteractions', 'listThumbs', 'search', 'listImportedReading', 'listHoppers'] as const;
type Operation = typeof operations[number];
const actions = ['private-insert', 'private-html', 'private-delete', 'hidden-toggle', 'hidden-rename', 'own-membership', 'import-body', 'import-toggle', 'catalog-toggle', 'import-move', 'import-private', 'import-membership', 'membership-move', 'catalog-edit', 'interaction-edit', 'thumb-edit', 'signal-toggle', 'read'] as const;
type Action = typeof actions[number];
type History = { count: number; width: number; actions: Action[]; subscriptionSearch?: boolean };
type Plan = History & { operation: Operation };
type Observe = (checkpoint: string, value: unknown) => void;
type Visible = { id: string; text?: string | null; kind?: string; thumb?: number | null; hoppers?: string[] };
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
      case 'listInteractions': return { id: String(i + 1), text: i === 0 && (!held || !exists) ? null : text[i], kind: i === 0 ? kind : 'quote' };
      case 'listThumbs': return { id: `r${i}`, text: i === 0 && (!held || !exists) ? null : text[i], thumb: i === 0 ? thumb : 1 };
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
      case 'listInteractions': return { id: String(row.id), text: row.label as string | null, kind: row.kind as string };
      case 'listThumbs': return { id: row.remoteId as string, text: row.label as string | null, thumb: row.thumb as number };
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
