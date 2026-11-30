/**
 * This oracle owns the shelf's ordered replacement and notebook visibility,
 * checked through GET/PUT /api/shelf and the owner's read after each command.
 * It owns the shelf handlers in api.ts and the storage operations in shelf.ts.
 *
 * ```ts
 * PUT /api/shelf { entries: [X], expectedRevision } // → [X] to a restricted token; the owner still sees existing private members
 * PUT /api/shelf { entries: [], expectedRevision }  // → keeps existing private members for a restricted token
 * PUT /api/shelf { entries: [], expectedRevision }  // → empty shelf for the owner or a manager with owner:private
 * PUT /api/shelf { entries: [X], expectedRevision } // → 409 and the filtered current list when the revision is stale
 * PUT /api/shelf { entries: [X], expectedRevision: 0 } // → revision 1 on the first successful save
 * ```
 * Why does an empty list sometimes leave saved items? The token replaces only
 * the portion it can see. Existing hidden members are anchors; caller entries
 * fill the remaining positions in caller order. Short lists close unused
 * positions, and overflow beyond 1,000 drops the caller's tail. Hidden means a
 * private item or private-tainted draft, not a public item's hidden working copy.
 * Caller references that do not resolve are dropped before ranks are assigned;
 * an unknown or withdrawn entry cannot take a visible slot from a hidden one.
 * The 1,000-entry request limit applies before deduplication. A stale reply
 * retains its documented conflict message as well as its code and current list.
 *
 * For every settled shelf command, a manager replaces its visible portion,
 * hidden members retain their places, the owner/private manager replaces the
 * whole list, and a refused command leaves the shelf and its revision unchanged.
 * Reads, successful responses and conflict bodies omit hidden identities for
 * restricted callers. Decision by Kyle Mathews (GitHub KyleAMathews),
 * 2026-11-30: retain merging when the shelf contains private items; the token
 * manages its visible portion. The ordering and ceiling are law 8 of
 * sealed-content-build-plan §1 0f; conditional revision is docs/api.md, Shelf.
 *
 * For every overlapping shelf save and private change, the complete reply and
 * committed list match either complete ordering: save first, or private change
 * first. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30. Choosing
 * an order independently for each observation would admit a mixed result.
 * The driver delivers a fixture event after a shelf read or before mutation;
 * a combined operation receives the event before that operation. No timer,
 * fabricated answer, provider service or production binding sets the schedule.
 * Private changes also run through POST /items/{id}/publish, including the
 * read-then-publish-then-save history. Its receipt and the later shelf trace
 * witness the real route; SQL events separately isolate the two D1 seams.
 *
 * A pure rank-based array model predicts every compared observation from the
 * fixture and command. The driver seeds disposable D1 rows, calls createOwnerApi
 * with explicit scopes (or a fixture owner cookie), and compares read, reply,
 * owner list and revision, a stale replay, and the owner's exact save-back.
 * Initial revision 0 covers both the migration's present zero row and the
 * absent-row fallback. A written empty shelf starts at revision 1; the same
 * save advances each from its starting revision.
 * Visibility-state construction is fixture setup;
 * generation provenance and token authentication have their own oracles.
 * Limits: five authority classes, own and imported references, one replacement
 * with replay/save-back and two local D1 scheduling seams. Deployed replica behavior and
 * arbitrary malformed input are not established here.
 */
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { Hono } from 'hono';
import { oracleProperty, type Observation } from '@tanstack/oracles';
import { createOwnerApi } from '../src/owner-api.ts';
import { login } from './helpers.ts';
import { withOracleStorage } from './oracle-storage.ts';
import { completed, exactTrace, type Observe } from './network-oracle-observations.ts';
import {
  hiddenShelfItem, scopesFor, seesNotebook, shelfLabel, shelfModel, shelfPlans,
  shelfPlanName, shelfRacePlans, shelfCeiling, type ShelfItem, type ShelfPlan,
  unresolvedShelfItems, type ShelfReply, type ShelfView, type ShelfOrder,
} from './shelf-oracle-model.ts';

const SUB = 'shelf-oracle-sub';
const id = (index: number) => (index + 1).toString(32).padStart(26, '0');
const marker = (index: number) => `shelf-fixture-words-${index}`;
const imported = (item: ShelfItem) => ['imported', 'other origin', 'retained tombstone', 'missing imported', 'unretained tombstone', 'missing subscription'].includes(item);
// Imported fixtures deliberately collide with an own remote ID and each other.
const entry = (plan: ShelfPlan, index: number) => ({
  sub: plan.items[index] === 'missing subscription' ? `${SUB}-missing` : plan.items[index] === 'other origin' ? `${SUB}-other` : imported(plan.items[index]) ? SUB : '~own',
  remoteId: id(plan.remoteIds?.[index] ?? (imported(plan.items[index]) ? 1 : index)),
});

// These are disposable visibility states, using the same items/imports/shelf
// storage fixtures as shelf.test.ts. Private versions exist independently of
// public versions; a public tainted copy has a clean public version to project.
async function seed(plan: ShelfPlan) {
  const db = env.DB, at = '2026-11-30T00:00:00.000Z';
  const statements: D1PreparedStatement[] = [
    db.prepare('DELETE FROM shelf'),
    plan.missingRevisionRow ? db.prepare('DELETE FROM shelf_revision') :
      db.prepare('INSERT INTO shelf_revision(id, revision) VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision').bind(plan.initialRevision ?? 1),
    db.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,title,created) VALUES(?,'blyg','https://shelf.example/','https://shelf.example/feed.xml','Shelf fixture',?)").bind(SUB, at),
    db.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,title,created) VALUES(?,'blyg','https://other-shelf.example/','https://other-shelf.example/feed.xml','Other shelf fixture',?)").bind(`${SUB}-other`, at),
  ];
  plan.items.forEach((item, index) => {
    if (item === 'unknown' || item === 'missing imported' || item === 'missing subscription') return;
    if (imported(item)) {
      statements.push(db.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,observed_at,content_md,content_html,pinned_version_retained) VALUES(?,?,'fragment',?,1,?,?,?,?)")
        .bind(entry(plan, index).sub, entry(plan, index).remoteId, item === 'retained tombstone' || item === 'unretained tombstone' ? 'tombstone' : 'current', at, marker(index), `<p>${marker(index)}</p>`, item === 'retained tombstone' ? 1 : null));
      return;
    }
    const status = item === 'tainted draft' ? 'draft' : item === 'tainted public' ? 'public' : item;
    const version = status === 'public' || status === 'withdrawn' ? 1 : 0;
    statements.push(db.prepare("INSERT INTO items(id,kind,status,created,updated,version,content_md,private_taint) VALUES(?,'fragment',?,?,?,?,?,?)")
      .bind(id(index), status, at, at, version, marker(index), item.startsWith('tainted') ? 1 : 0));
    if (version) statements.push(db.prepare('INSERT INTO versions(item_id,version,content_md,content_hash,published_at,content_html) VALUES(?,1,?,?,?,?)')
      .bind(id(index), item === 'tainted public' ? 'public fixture words' : marker(index), '0'.repeat(64), at, '<p>public fixture words</p>'));
    if (status === 'private') statements.push(db.prepare('INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES(?,1,?,?,?)')
      .bind(id(index), marker(index), `<p>${marker(index)}</p>`, at));
  });
  plan.stored.forEach((index, position) => statements.push(db.prepare('INSERT INTO shelf(subscription_id,remote_id,position) VALUES(?,?,?)')
    .bind(entry(plan, index).sub, entry(plan, index).remoteId, position)));
  await db.batch(statements);
}

/** Inject a fixture event at a real D1 boundary. Native statements and returned
 * rows remain untouched; a fresh implementation can combine admission with
 * mutation in its batch. The seam then occurs before that combined operation.
 */
function scheduledDb(db: D1Database, plan: ShelfPlan, change: () => Promise<void>) {
  let entered = false;
  let boundary: string | null = null;
  const statements = new WeakMap<D1PreparedStatement, { native: D1PreparedStatement; sql: string }>();
  const writes = (sql: string) => /\b(?:DELETE FROM|INSERT INTO|UPDATE)\s+shelf\b/i.test(sql);
  const reads = (sql: string) => /\bFROM\s+shelf\b/i.test(sql);
  const event = async (at: string) => { if (!entered) { entered = true; boundary = at; await change(); } };
  async function execute<T>(sql: readonly string[], operation: () => T | Promise<T>): Promise<T> {
    const writing = sql.some(writes);
    if (writing && plan.change?.when !== 'before request' && plan.change !== null) await event(plan.change.when === 'before write' ? 'before write' : 'before combined write');
    const result = await operation();
    if (plan.change?.when === 'after shelf read' && sql.some(reads) && !writing) await event('after shelf read');
    return result;
  }
  const wrap = (native: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const proxy = new Proxy(native, { get(target, key) {
      if (key === 'bind') return (...args: unknown[]) => wrap(target.bind(...args), sql);
      const value = Reflect.get(target, key);
      if (key === 'all' || key === 'first' || key === 'run' || key === 'raw') return (...args: unknown[]) => execute([sql], () => Reflect.apply(value, target, args));
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    statements.set(proxy, { native, sql }); return proxy;
  };
  const database = new Proxy(db, { get(target, key) {
    if (key === 'prepare') return (sql: string) => wrap(target.prepare(sql), sql);
    if (key === 'batch') return async (batch: D1PreparedStatement[]) => {
      const sql = batch.map(statement => statements.get(statement)?.sql ?? '');
      return execute(sql, () => target.batch(batch.map(statement => statements.get(statement)?.native ?? statement)));
    };
    const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
  } });
  return { database, seam: () => boundary };
}

type Answer = { status: number; text: string; body: Record<string, any> | null };
function receiver(cookie: string, plan?: ShelfPlan) {
  const app = new Hono().route('/api', createOwnerApi(plan?.caller !== 'owner' && plan ? { scope: scopesFor(plan.caller), clientId: 'shelf-oracle', userId: 'owner' } : undefined));
  return async (method: string, body?: unknown, database = env.DB, path = '/shelf'): Promise<Answer> => {
    const ctx = createExecutionContext();
    const response = await app.fetch(new Request(`https://example.com/api${path}`, {
      method, headers: { cookie, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), { ...env, DB: database, API_READ_LIMIT: '100000', API_WRITE_LIMIT: '100000', API_DELEGATED_READ_LIMIT: '100000', API_DELEGATED_WRITE_LIMIT: '100000' }, ctx);
    await waitOnExecutionContext(ctx);
    const text = await response.text();
    return { status: response.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };
}

function labels(plan: ShelfPlan, entries: unknown): string[] | null {
  if (!Array.isArray(entries)) return null;
  return entries.map(value => {
    const index = plan.items.findIndex((_, index) => value?.remoteId === entry(plan, index).remoteId && value?.sub === entry(plan, index).sub);
    return index >= 0 ? shelfLabel(index) : JSON.stringify(value);
  });
}
function protectedMentions(plan: ShelfPlan, answer: Answer, owner = false) {
  const items = plan.items.map((item, index) => plan.change?.item === index ? plan.change.to : item);
  // A remoteId alone is not an identity. Count occurrences inside qualified,
  // visible imported references separately, so a public import sharing a
  // hidden own ID remains legal while an extra debug field naming it is seen.
  const qualifiedImports = (value: unknown, remoteId: string): number => {
    if (!value || typeof value !== 'object') return 0;
    if (Array.isArray(value)) return value.reduce((n, child) => n + qualifiedImports(child, remoteId), 0);
    const object = value as Record<string, unknown>;
    const allowed = plan.items.some((item, index) => imported(item) && entry(plan, index).sub === object.sub && entry(plan, index).remoteId === remoteId && object.remoteId === remoteId);
    return Number(allowed) + Object.values(object).reduce<number>((n, child) => n + qualifiedImports(child, remoteId), 0);
  };
  return owner || seesNotebook(plan.caller) ? [] : items.flatMap((item, index) => {
    if (!hiddenShelfItem(item) && !hiddenShelfItem(plan.items[index])) return [];
    const raw = answer.text.split(id(index)).length - 1;
    return raw > qualifiedImports(answer.body, id(index)) || answer.text.includes(marker(index)) ? [shelfLabel(index)] : [];
  }).sort();
}
const view = (plan: ShelfPlan, answer: Answer, owner = false): ShelfView => ({ status: answer.status, entries: labels(plan, answer.body?.entries), revision: answer.body?.revision ?? -1, protectedMentions: protectedMentions(plan, answer, owner) });
function reply(plan: ShelfPlan, answer: Answer, owner = false): ShelfReply {
  return {
    status: answer.status, code: answer.body?.code ?? null,
    conflictMessage: answer.status === 409 ? answer.body?.message ?? null : null,
    entries: labels(plan, answer.body?.entries), current: labels(plan, answer.body?.details?.current?.entries),
    revision: answer.body?.revision ?? answer.body?.details?.current?.revision ?? null, protectedMentions: protectedMentions(plan, answer, owner),
  };
}

async function drive(plan: ShelfPlan, observe: Observe) {
  await withOracleStorage(async () => {
    await seed(plan);
    const cookie = await login(), owner = receiver(cookie), caller = receiver(cookie, plan);
    observe('owner before', view(plan, await owner('GET'), true));
    observe('caller read', view(plan, await caller('GET')));
    const change = async () => {
      if (!plan.change) return;
      const db = env.DB, index = plan.change.item;
      if (plan.change.via === 'publish route') {
        const item = await owner('GET', undefined, env.DB, `/items/${id(index)}`);
        const published = await owner('POST', { visibility: 'private', expectedRevision: item.body?.revision }, env.DB, `/items/${id(index)}/publish`);
        observe('private publish receipt', { status: published.status, privateVersion: published.body?.privateVersion ?? null });
        return;
      }
      if (plan.change.to === 'private') await db.batch([
        db.prepare("UPDATE items SET status = 'private', revision = revision + 1 WHERE id = ?").bind(id(index)),
        db.prepare('INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES(?,1,?,?,?)').bind(id(index), marker(index), `<p>${marker(index)}</p>`, '2026-11-30T00:00:00.000Z'),
      ]);
      else await db.prepare('UPDATE items SET private_taint = 1, revision = revision + 1 WHERE id = ?').bind(id(index)).run();
    };
    if (plan.change?.when === 'before request') await change();
    const scheduled = scheduledDb(env.DB, plan, change);
    const initialRevision = plan.initialRevision ?? 1;
    const expectedRevision = plan.stale ? (initialRevision === 0 ? 1 : 0) : initialRevision;
    const answer = await caller('PUT', { entries: plan.given.map(index => entry(plan, index)), expectedRevision }, scheduled.database);
    observe('write seam', scheduled.seam());
    observe('replacement reply', reply(plan, answer));
    const after = await owner('GET');
    observe('owner after', view(plan, after, true));
    observe('stale replay', reply(plan, await caller('PUT', { entries: plan.given.map(index => entry(plan, index)), expectedRevision })));
    observe('owner after replay', view(plan, await owner('GET'), true));
    observe('owner save-back', reply(plan, await owner('PUT', { entries: after.body?.entries, expectedRevision: after.body?.revision }), true));
    observe('owner saved-back', view(plan, await owner('GET'), true));
  });
}

// One complete receiving trace prevents a correct immediate reply from masking
// a wrong owner list, a hidden identity in a conflict, or a revision side effect.
function expected(plan: ShelfPlan, order: ShelfOrder = 'private change first', seam: string | null = null): Observation[] {
  const model = shelfModel(plan, order);
  return [
    { checkpoint: 'owner before', value: model.before },
    { checkpoint: 'caller read', value: model.read },
    ...(plan.change?.via === 'publish route' ? [{ checkpoint: 'private publish receipt', value: { status: 200, privateVersion: 1 } }] : []),
    { checkpoint: 'write seam', value: seam },
    { checkpoint: 'replacement reply', value: model.reply },
    { checkpoint: 'owner after', value: model.after },
    { checkpoint: 'stale replay', value: model.retry },
    { checkpoint: 'owner after replay', value: model.after },
    { checkpoint: 'owner save-back', value: model.saveBack },
    { checkpoint: 'owner saved-back', value: model.savedBack },
  ];
}
const driver = (plan: ShelfPlan, observe: Observe) => completed(observe, () => drive(plan, observe));
const authority = 'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: merging is permitted when the shelf contains private items; a restricted token replaces its visible portion and preserves hidden members. An overlapping save and private change may take either complete ordering. Existing shelf law 8, sealed-content-build-plan §1 0f; Venkat Rao (GitHub vgururao), 2026-11-24 (session 85): no product cap, technical ceiling 1,000 on the stored list; docs/api.md Shelf.';
const law = 'shelf replacement preserves the caller-visible portion';
const states = ['owner', 'reader', 'manager', 'private reader', 'private manager', 'private member', 'tainted draft member', 'draft member', 'public tainted copy', 'empty replacement', 'capacity', 'stale revision', 'trailing hidden anchor', 'separated hidden anchors', 'shared origin IDs', 'never-written shelf', 'written empty shelf', 'present zero revision row', 'missing revision row', ...unresolvedShelfItems.map(item => `unresolvable ${item}`), 'repeated request at ceiling', 'repeated request over ceiling', 'private publish route'];
function reached(plan: ShelfPlan, trace: readonly Observation[]) {
  if (!trace.some(event => event.checkpoint === 'replacement reply')) return [];
  return [plan.caller,
    ...(plan.items[0] === 'private' ? ['private member'] : []),
    ...(plan.items[0] === 'tainted draft' ? ['tainted draft member'] : []),
    ...(plan.items[0] === 'draft' ? ['draft member'] : []),
    ...(plan.items[0] === 'tainted public' ? ['public tainted copy'] : []),
    ...(!plan.given.length ? ['empty replacement'] : []),
    ...(plan.stored.length >= shelfCeiling || plan.given.length >= shelfCeiling ? ['capacity'] : []),
    ...(plan.stale ? ['stale revision'] : []),
    ...(plan.stored.length > 1 && hiddenShelfItem(plan.items[plan.stored.at(-1)!]) ? ['trailing hidden anchor'] : []),
    ...(plan.stored.some((item, position) => hiddenShelfItem(plan.items[item]) && plan.stored.slice(position + 2).some(later => hiddenShelfItem(plan.items[later]))) ? ['separated hidden anchors'] : []),
    ...(plan.remoteIds ? ['shared origin IDs'] : []),
    ...(plan.initialRevision === 0 ? ['never-written shelf'] : []),
    ...(!plan.stored.length && (plan.initialRevision ?? 1) === 1 ? ['written empty shelf'] : []),
    ...(plan.initialRevision === 0 && !plan.missingRevisionRow ? ['present zero revision row'] : []),
    ...(plan.missingRevisionRow ? ['missing revision row'] : []),
    ...unresolvedShelfItems.filter(item => plan.given.some(index => plan.items[index] === item)).map(item => `unresolvable ${item}`),
    ...(plan.given.length === shelfCeiling && new Set(plan.given).size === 1 ? ['repeated request at ceiling'] : []),
    ...(plan.given.length > shelfCeiling && new Set(plan.given).size === 1 ? ['repeated request over ceiling'] : []),
    ...(plan.change?.via === 'publish route' && trace.some(event => event.checkpoint === 'private publish receipt') ? ['private publish route'] : []),
  ];
}
oracleProperty({
  id: 'private-scope-shelf', owns: ['src/shelf.ts', 'src/api.ts#putShelfOperation', 'src/api.ts#getShelfOperation'],
  law: { statement: 'For every settled shelf replacement, the caller replaces its visible portion in order while existing hidden members retain their places; success advances revision once, refusal changes no shelf state, and every returned list respects notebook visibility and the 1,000-entry ceiling.', authority, limits: 'Five authority classes; own and imported references, including ones dropped because they do not resolve; settled D1 state. Other item lifecycle changes and arbitrary malformed-input validation are separate contracts.' },
  histories: { enumerated: shelfPlans, states }, label: shelfPlanName, model: plan => expected(plan), driver, reached,
  check: (_plan, trace, model) => exactTrace(trace, model, law),
  calibrations: [
    { name: 'restricted empty replacement deletes a hidden member', law, history: { enumerated: shelfPlans.findIndex(plan => plan.caller === 'manager' && plan.items[0] === 'private' && !plan.given.length) }, corrupt: trace => trace.map(event => event.checkpoint === 'owner after' ? { ...event, value: { status: 200, entries: [], revision: 2, protectedMentions: [] } } : event) },
    { name: 'GET exposes a hidden identity outside entries', law, history: { enumerated: shelfPlans.findIndex(plan => plan.caller === 'manager' && plan.items[0] === 'private' && plan.stale) }, corrupt: trace => trace.map(event => event.checkpoint === 'caller read' ? { ...event, value: { ...(event.value as ShelfView), protectedMentions: [shelfLabel(0)] } } : event) },
    { name: 'stale replay advances revision again', law, history: { enumerated: 0 }, corrupt: trace => trace.map(event => event.checkpoint === 'owner after replay' ? { ...event, value: { ...(event.value as ShelfView), revision: 3 } } : event) },
    { name: 'empty owner GET returns no entries array', law, history: { enumerated: 2 }, corrupt: trace => trace.map(event => event.checkpoint === 'owner after' ? { ...event, value: { ...(event.value as ShelfView), entries: null } } : event) },
    { name: 'conflict loses its documented message', law, history: { enumerated: 0 }, corrupt: trace => trace.map(event => event.checkpoint === 'stale replay' ? { ...event, value: { ...(event.value as ShelfReply), conflictMessage: 'different conflict' } } : event) },
    { name: 'deduplication before request validation accepts an oversized list', law, history: { enumerated: shelfPlans.findIndex(plan => plan.caller === 'owner' && plan.given.length > shelfCeiling && new Set(plan.given).size === 1) }, driver: (plan, observe) => completed(observe, () => drive({ ...plan, given: [...new Set(plan.given)] }, observe)) },
  ],
});
const atomicLaw = 'overlapping shelf operations have one complete ordering';
oracleProperty({
  id: 'shelf-visibility-atomicity', owns: ['src/shelf.ts', 'src/api.ts#putShelfOperation'],
  law: { statement: 'For every overlapping restricted shelf save and private change, the complete reply and committed owner list match one whole serial ordering of those two operations, never a mixture of orders across observations.', authority, limits: 'One draft becoming private or private-tainted, delivered after a shelf read or before native mutation in disposable local D1. No deployed-replica or liveness claim.' },
  histories: { enumerated: shelfRacePlans, states: ['private after shelf read', 'private before write', 'tainted draft after shelf read', 'tainted draft before write', 'private publish route'] },
  label: shelfPlanName,
  model: plan => (['save first', 'private change first'] as ShelfOrder[]).flatMap(order =>
    (plan.change?.when === 'after shelf read' ? ['after shelf read', 'before combined write'] : ['before write']).map(seam => expected(plan, order, seam))),
  driver,
  reached: (plan, trace) => trace.some(event => event.checkpoint === 'write seam' && event.value !== null) ? [`${plan.change!.to} ${plan.change!.when}`, ...(plan.change?.via === 'publish route' && trace.some(event => event.checkpoint === 'private publish receipt') ? ['private publish route'] : [])] : [],
  check: (_plan, trace, allowed) => {
    const judgments = allowed.map(model => exactTrace(trace, model, atomicLaw));
    return judgments.find(result => result.kind === 'pass') ?? judgments[0];
  },
  calibrations: [
    { name: 'neither serial ordering contains the extra member', law: atomicLaw, history: { enumerated: 0 }, corrupt: trace => trace.map(event => event.checkpoint === 'owner after' ? { ...event, value: { status: 200, entries: [shelfLabel(2)], revision: 2, protectedMentions: [] } } : event) },
    { name: 'reply uses private-first order while membership uses save-first order', law: atomicLaw, history: { enumerated: 2 }, corrupt: trace => trace.map(event => {
      if (event.checkpoint === 'replacement reply') return { ...event, value: { ...(event.value as ShelfReply), entries: [shelfLabel(1)], protectedMentions: [] } };
      if (['owner after', 'owner after replay', 'owner saved-back'].includes(event.checkpoint)) return { ...event, value: { ...(event.value as ShelfView), entries: [shelfLabel(1), shelfLabel(0)] } };
      if (event.checkpoint === 'owner save-back') return { ...event, value: { ...(event.value as ShelfReply), entries: [shelfLabel(1), shelfLabel(0)] } };
      return event;
    }) },
  ],
});
