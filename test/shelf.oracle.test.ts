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
 * Entries retain their strict two-field shape. A visible public identity does
 * not authorize exposing its tainted working copy, including in extra fields.
 * JSON escapes preserve a hidden value's identity for the receiver.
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
 * Confidential bytes vary independently in paired settled worlds. Complete
 * restricted response bodies must remain equal, including excerpts and encoded
 * extra metadata. Controlled host time and entropy stay equal. Two clients
 * submitting the same revision get one winner and one conflict; the loser cannot
 * alter the winner's owner list. Conditional GET compares opaque validators and
 * complete bytes after visibility, availability and no-op replacement events.
 * These are the API's existing privacy, conditional-write and validator promises.
 *
 * A pure rank-based array model predicts every compared observation from the
 * fixture and command. The driver seeds disposable D1 rows, calls createOwnerApi
 * with explicit scopes (or a fixture owner cookie), and compares read, reply,
 * owner list and revision, a stale replay, and the owner's exact save-back.
 * Dormant withdrawn/tombstone members are read while unresolved, then return
 * before or after replacement to distinguish retained from purged membership.
 * Subscription existence varies independently of imported rows. A pending RSS
 * poll completes after a real unsubscribe; it may cancel or recreate an orphan,
 * but the deleted subscription cannot make a subsequent shelf entry resolve.
 * Read authority varies separately from manage/private on delegated callers.
 * Initial revision 0 covers both the migration's present zero row and the
 * absent-row fallback. A written empty shelf starts at revision 1; the same
 * save advances each from its starting revision.
 * Visibility-state construction is fixture setup;
 * generation provenance and token authentication have their own oracles.
 * Limits: five role classes with independent delegated read authority, own and
 * imported references, one replacement with replay/save-back, resolution-return
 * continuations, paired confidential-text worlds, two competing conditional saves,
 * conditional shelf reads and two local D1 scheduling seams. Deployed replica behavior and
 * arbitrary malformed input are not established here.
 */
import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { vi } from 'vitest';
import { Hono } from 'hono';
import { differs, oracleProperty, type Observation } from '@tanstack/oracles';
import { createOwnerApi } from '../src/owner-api.ts';
import { pollSubscription } from '../src/importer/poll.ts';
import { getSubscription } from '../src/importer/store.ts';
import type { FetchResult } from '../src/importer/http.ts';
import { login } from './helpers.ts';
import { withOracleStorage } from './oracle-storage.ts';
import { completed, exactTrace, type Observe } from './network-oracle-observations.ts';
import {
  hiddenShelfItem, managesShelf, scopesFor, seesNotebook, shelfLabel, shelfModel, shelfPlans,
  shelfPlanName, shelfRacePlans, shelfCeiling, type ShelfItem, type ShelfPlan,
  unresolvedShelfItems, shelfExpectedRevision, competingShelfModels, cachedShelfModels, type ShelfReply, type ShelfView, type ShelfOrder,
} from './shelf-oracle-model.ts';

const SUB = 'shelf-oracle-sub';
const id = (index: number) => (index + 1).toString(32).padStart(26, '0');
const marker = (index: number) => `shelf-fixture-words-${index}-end`;
const POLL_ORIGIN = 'https://shelf-oracle.example/';
const imported = (item: ShelfItem) => ['imported', 'other origin', 'retained tombstone', 'missing imported', 'unretained tombstone', 'missing subscription'].includes(item);
// Imported fixtures deliberately collide with an own remote ID and each other.
const entry = (plan: ShelfPlan, index: number) => ({
  sub: plan.items[index] === 'missing subscription' ? `${SUB}-missing` : plan.items[index] === 'other origin' ? `${SUB}-other` : imported(plan.items[index]) ? SUB : '~own',
  remoteId: typeof plan.remoteIds?.[index] === 'string' ? plan.remoteIds[index] as string : id(plan.remoteIds?.[index] as number ?? (imported(plan.items[index]) ? 1 : index)),
});

// These are disposable visibility states, using the same items/imports/shelf
// storage fixtures as shelf.test.ts. Private versions exist independently of
// public versions; a public tainted copy has a clean public version to project.
function fixtureCopy(plan: ShelfPlan, index: number, alternate = false) {
    const item = plan.items[index];
    const confidential = plan.withoutRead ? item === 'draft' || item === 'private' || item.startsWith('tainted') : !seesNotebook(plan.caller) && (hiddenShelfItem(item) || item === 'tainted public');
    return !alternate || !confidential || (plan.privacyItem !== undefined && plan.privacyItem !== index) ? marker(index) : plan.privacyPair === 'equal' ? marker(0) : plan.privacyPair === 'markup' ? `<&hidden-${index}-虹-"&>` : plan.privacyPair === 'length' ? `Q${index}` : `changed-confidential-${index}-abcdefghijklmnopqrstuvwxyz`;
}

async function seed(plan: ShelfPlan, alternate = false) {
  const copy = (index: number) => fixtureCopy(plan, index, alternate);
  const db = env.DB, at = '2026-11-30T00:00:00.000Z';
  const statements: D1PreparedStatement[] = [
    db.prepare('DELETE FROM shelf'),
    plan.missingRevisionRow ? db.prepare('DELETE FROM shelf_revision') :
      db.prepare('INSERT INTO shelf_revision(id, revision) VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET revision = excluded.revision').bind(plan.initialRevision ?? 1),
    ...(!plan.missingSubscription || plan.pollAfterUnsubscribe ? [db.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,title,created) VALUES(?,?,?,?, 'Shelf fixture',?)").bind(SUB, plan.pollAfterUnsubscribe ? 'rss' : 'blyg', POLL_ORIGIN, `${POLL_ORIGIN}feed.xml`, at)] : []),
    db.prepare("INSERT INTO subscriptions(id,kind,origin,feed_url,title,created) VALUES(?,'blyg','https://other-shelf.example/','https://other-shelf.example/feed.xml','Other shelf fixture',?)").bind(`${SUB}-other`, at),
  ];
  plan.items.forEach((item, index) => {
    if (item === 'unknown' || item === 'missing imported' || item === 'missing subscription') return;
    if (imported(item)) {
      if (plan.pollAfterUnsubscribe && entry(plan, index).sub === SUB) return;
      statements.push(db.prepare("INSERT INTO imported_items(subscription_id,remote_id,kind,state,version,observed_at,content_md,content_html,pinned_version_retained) VALUES(?,?,'fragment',?,1,?,?,?,?)")
        .bind(entry(plan, index).sub, entry(plan, index).remoteId, item === 'retained tombstone' || item === 'unretained tombstone' ? 'tombstone' : 'current', at, marker(index), `<p>${marker(index)}</p>`, item === 'retained tombstone' ? 1 : null));
      return;
    }
    const status = item === 'tainted draft' ? 'draft' : item === 'tainted public' ? 'public' : item;
    const version = status === 'public' || status === 'withdrawn' ? 1 : 0;
    statements.push(db.prepare("INSERT INTO items(id,kind,status,created,updated,version,content_md,private_taint) VALUES(?,'fragment',?,?,?,?,?,?)")
      .bind(id(index), status, at, at, version, copy(index), item.startsWith('tainted') ? 1 : 0));
    if (version) statements.push(db.prepare('INSERT INTO versions(item_id,version,content_md,content_hash,published_at,content_html) VALUES(?,1,?,?,?,?)')
      .bind(id(index), item === 'tainted public' ? 'public fixture words' : marker(index), '0'.repeat(64), at, '<p>public fixture words</p>'));
    if (status === 'private') statements.push(db.prepare('INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES(?,1,?,?,?)')
      .bind(id(index), copy(index), `<p>${copy(index)}</p>`, at));
  });
  plan.stored.forEach((index, position) => statements.push(db.prepare('INSERT INTO shelf(subscription_id,remote_id,position) VALUES(?,?,?)')
    .bind(entry(plan, index).sub, entry(plan, index).remoteId, position)));
  await db.batch(statements);
}

/** Inject a fixture event at a real D1 boundary. Native statements and returned
 * rows remain untouched; a fresh implementation can combine admission with
 * mutation in its batch. The seam then occurs before that combined operation.
 */
function scheduledDb(db: D1Database, plan: ShelfPlan, change: () => Promise<void>, beforeWrite?: () => Promise<void>) {
  let paused = false;
  let entered = false;
  let boundary: string | null = null;
  const statements = new WeakMap<D1PreparedStatement, { native: D1PreparedStatement; sql: string }>();
  const writes = (sql: string) => /\b(?:DELETE FROM|INSERT INTO|UPDATE)\s+shelf(?:_revision)?\b/i.test(sql);
  const reads = (sql: string) => /\bFROM\s+shelf\b/i.test(sql);
  const event = async (at: string) => { if (!entered) { entered = true; boundary = at; await change(); } };
  async function execute<T>(sql: readonly string[], operation: () => T | Promise<T>): Promise<T> {
    const writing = sql.some(writes);
    if (writing && beforeWrite && !paused) { paused = true; await beforeWrite(); }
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

type Answer = { status: number; text: string; body: Record<string, any> | null; etag?: string | null; cache?: string | null };
function receiver(cookie: string, plan?: ShelfPlan) {
  const app = new Hono().route('/api', createOwnerApi(plan?.caller !== 'owner' && plan ? { scope: scopesFor(plan.caller, plan.withoutRead), clientId: 'shelf-oracle', userId: 'owner' } : undefined));
  return async (method: string, body?: unknown, database = env.DB, path = '/shelf', etag?: string | null): Promise<Answer> => {
    const ctx = createExecutionContext();
    const response = await app.fetch(new Request(`https://example.com/api${path}`, {
      method, headers: { cookie, 'Content-Type': 'application/json', ...(etag ? { 'If-None-Match': etag } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), { ...env, DB: database, API_READ_LIMIT: '100000', API_WRITE_LIMIT: '100000', API_DELEGATED_READ_LIMIT: '100000', API_DELEGATED_WRITE_LIMIT: '100000' }, ctx);
    await waitOnExecutionContext(ctx);
    const text = await response.text();
    return { status: response.status, text, etag: response.headers.get('etag'), cache: response.headers.get('cache-control'), body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };
}

function labels(plan: ShelfPlan, entries: unknown): string[] | null {
  if (!Array.isArray(entries)) return null;
  const identities = new Map<string, number>();
  plan.items.forEach((_, index) => {
    const ref = entry(plan, index), key = JSON.stringify([ref.sub, ref.remoteId]);
    if (!identities.has(key)) identities.set(key, index);
  });
  return entries.map(value => {
    const index = identities.get(JSON.stringify([value?.sub, value?.remoteId]));
    return index !== undefined ? shelfLabel(index) : JSON.stringify(value);
  });
}
function protectedMentions(plan: ShelfPlan, answer: Answer, owner = false, notebookAllowed = seesNotebook(plan.caller)) {
  if (owner || notebookAllowed) return [];
  const items = plan.items.map((item, index) => plan.change?.item === index ? plan.change.to : item);
  // JSON escapes do not hide a value from the receiver. Search decoded keys
  // and values; keep raw text for a non-JSON error body.
  const text = answer.body === null ? answer.text : JSON.stringify(answer.body);
  // A remoteId alone is not an identity. Count occurrences inside qualified,
  // visible imported references separately, so a public import sharing a
  // hidden own ID remains legal while an extra debug field naming it is seen.
  const qualifiedImports = (value: unknown, remoteId: string): number => {
    if (!value || typeof value !== 'object') return 0;
    if (Array.isArray(value)) return value.reduce((n, child) => n + qualifiedImports(child, remoteId), 0);
    const object = value as Record<string, unknown>;
    const allowed = object.remoteId === remoteId && plan.items.some((item, index) => imported(item) && entry(plan, index).sub === object.sub && entry(plan, index).remoteId === remoteId);
    return Number(allowed) + Object.values(object).reduce<number>((n, child) => n + qualifiedImports(child, remoteId), 0);
  };
  return items.flatMap((item, index) => {
    const hiddenIdentity = hiddenShelfItem(item) || hiddenShelfItem(plan.items[index]);
    if (!hiddenIdentity) return [];
    const raw = text.split(id(index)).length - 1;
    if (!raw) return [];
    return raw > qualifiedImports(answer.body, id(index)) ? [shelfLabel(index)] : [];
  }).sort();
}
function workingCopies(plan: ShelfPlan, answer: Answer, owner = false): string[] {
  if (owner || (seesNotebook(plan.caller) && !plan.withoutRead)) return [];
  const text = answer.body === null ? answer.text : JSON.stringify(answer.body);
  const found = new Set<number>();
  for (const match of text.matchAll(/shelf-fixture-words-(\d+)-end/g)) {
    const index = Number(match[1]);
    if (index < plan.items.length && match[0] === marker(index)) found.add(index);
  }
  return [...found].sort((a, b) => a - b).map(shelfLabel);
}
function taintMark(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => (key.replaceAll('_', '').toLowerCase().endsWith('privatetaint') && (child === 1 || child === true || child === '1')) || taintMark(child));
}
// The contract's ShelfEntry is strict. Identity labels alone erase extra keys.
const entryShape = (entries: unknown): string[] => !Array.isArray(entries) ? [] : entries.flatMap((value, index) =>
  value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === 'remoteId,sub' ? [] : [`entry ${index}`]);
const privateSignals = (plan: ShelfPlan, answer: Answer, owner = false, notebookAllowed = seesNotebook(plan.caller)) => [...protectedMentions(plan, answer, owner, notebookAllowed), ...(!owner && !(seesNotebook(plan.caller) && !plan.withoutRead) && taintMark(answer.body) ? ['notebook taint mark'] : [])].sort();
const view = (plan: ShelfPlan, answer: Answer, owner = false): ShelfView => ({ status: answer.status, entries: labels(plan, answer.body?.entries), revision: answer.body?.revision ?? -1, protectedMentions: privateSignals(plan, answer, owner, seesNotebook(plan.caller) && !plan.withoutRead), workingCopies: workingCopies(plan, answer, owner), entryShape: entryShape(answer.body?.entries) });
function reply(plan: ShelfPlan, answer: Answer, owner = false): ShelfReply {
  return {
    status: answer.status, code: answer.body?.code ?? null,
    conflictMessage: answer.status === 409 ? answer.body?.message ?? null : null,
    entries: labels(plan, answer.body?.entries), current: labels(plan, answer.body?.details?.current?.entries),
    revision: answer.body?.revision ?? answer.body?.details?.current?.revision ?? null, protectedMentions: privateSignals(plan, answer, owner, seesNotebook(plan.caller) && (!plan.withoutRead || managesShelf(plan.caller))), workingCopies: workingCopies(plan, answer, owner),
    entryShape: [...entryShape(answer.body?.entries), ...entryShape(answer.body?.details?.current?.entries)],
  };
}

// These calibrations change HTTP-shaped data before the real extraction.
function changedAnswer(answer: Answer, body: Record<string, unknown>, escaped = false): Answer {
  let text = JSON.stringify(body);
  if (escaped) text = text.replaceAll(id(0), [...id(0)].map(character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));
  return { ...answer, text, body: JSON.parse(text) };
}

async function drive(plan: ShelfPlan, observe: Observe, corrupt?: (checkpoint: string, answer: Answer) => Answer, alternate = false, capture?: (checkpoint: string, answer: Answer) => void) {
  if (plan.competing) return driveCompeting(plan, observe);
  if (plan.revalidate) return driveCache(plan, observe, corrupt);
  const answerAt = (checkpoint: string, answer: Answer) => { const received = corrupt?.(checkpoint, answer) ?? answer; capture?.(checkpoint, received); return received; };
  await withOracleStorage(async () => {
    await seed(plan, alternate);
    const cookie = await login(), owner = receiver(cookie), caller = receiver(cookie, plan);
    if (plan.pollAfterUnsubscribe) {
      const sub = (await getSubscription(env.DB, SUB))!;
      let enter!: () => void, release!: (value: FetchResult) => void;
      const entered = new Promise<void>(resolve => { enter = resolve; });
      const fetched = new Promise<FetchResult>(resolve => { release = resolve; });
      const polling = pollSubscription(env.DB, sub, () => { enter(); return fetched; });
      await entered;
      try {
        const removed = await owner('DELETE', undefined, env.DB, `/subscriptions/${SUB}`);
        observe('unsubscribe receipt', { status: removed.status });
      } finally {
        release({ ok: true, status: 200, url: sub.feed_url, headers: new Headers(), text: async () => '<rss version="2.0"><channel><title>Shelf RSS</title><link>https://shelf-oracle.example/</link><description>Shelf fixture</description><item><guid>shelf-orphan</guid><title>Shelf item</title><link>https://shelf-oracle.example/item</link><description>Fixture text</description></item></channel></rss>' });
        await polling;
      }
      const orphan = await env.DB.prepare('SELECT 1 FROM imported_items WHERE subscription_id = ? LIMIT 1').bind(SUB).first();
      observe('poll completed after unsubscribe', { orphan: orphan !== null });
    }
    observe('owner before', view(plan, await owner('GET'), true));
    const read = await caller('GET');
    observe('caller read', view(plan, answerAt('caller read', read)));
    const restore = async () => {
      const index = plan.restore!.item;
      if (plan.items[index] === 'withdrawn') await env.DB.prepare("UPDATE items SET status = 'public' WHERE id = ?").bind(id(index)).run();
      else await env.DB.prepare("UPDATE imported_items SET state = 'current' WHERE subscription_id = ? AND remote_id = ?").bind(entry(plan, index).sub, entry(plan, index).remoteId).run();
      const restored = await owner('GET');
      observe('owner after resolution return', view(plan, restored, true));
      return restored;
    };
    if (plan.restore?.when === 'before replacement') await restore();
    const change = async () => {
      if (!plan.change) return;
      const db = env.DB, index = plan.change.item;
      if (plan.change.via === 'publish route') {
        const item = await owner('GET', undefined, env.DB, `/items/${id(index)}`);
        const published = await owner('POST', { visibility: 'private', expectedRevision: item.body?.revision }, env.DB, `/items/${id(index)}/publish`);
        observe('private publish receipt', { status: published.status, privateVersion: published.body?.privateVersion ?? null });
        return;
      }
      const text = marker(plan.change.copyFrom ?? index);
      if (plan.change.to === 'private') await db.batch([
        db.prepare("UPDATE items SET status = 'private', content_md = ?, private_taint = ?, revision = revision + 1 WHERE id = ?").bind(text, Number(plan.change.copyFrom !== undefined), id(index)),
        db.prepare('INSERT INTO private_versions(item_id,version,content_md,content_html,published_at) VALUES(?,1,?,?,?)').bind(id(index), text, `<p>${text}</p>`, '2026-11-30T00:00:00.000Z'),
      ]);
      else await db.prepare('UPDATE items SET private_taint = 1, content_md = ?, revision = revision + 1 WHERE id = ?').bind(text, id(index)).run();
    };
    if (plan.change?.when === 'before request') await change();
    const scheduled = scheduledDb(env.DB, plan, change);
    // This fixture batch witnesses the adapter's fallback with real native
    // results. It is not an alternate implementation of the shelf operation.
    if (plan.combinedAdapter) {
      const result = await scheduled.database.batch([
        scheduled.database.prepare('SELECT subscription_id AS sub, remote_id AS remoteId FROM shelf ORDER BY position'),
        scheduled.database.prepare('UPDATE shelf SET position = position WHERE 0'),
      ]);
      observe('combined adapter return', { entries: labels(plan, result[0].results), changed: result[1].meta.changes });
    }
    const expectedRevision = shelfExpectedRevision(plan);
    const received = await caller('PUT', { entries: plan.given.map(index => entry(plan, index)), expectedRevision }, scheduled.database);
    const answer = answerAt('replacement reply', received);
    observe('write seam', scheduled.seam());
    observe('replacement reply', reply(plan, answer));
    let after = await owner('GET');
    observe('owner after', view(plan, after, true));
    if (plan.restore?.when === 'after replacement') after = await restore();
    observe('stale replay', reply(plan, answerAt('stale replay', await caller('PUT', { entries: plan.given.map(index => entry(plan, index)), expectedRevision }))));
    observe('owner after replay', view(plan, await owner('GET'), true));
    observe('owner save-back', reply(plan, await owner('PUT', { entries: after.body?.entries, expectedRevision: after.body?.revision }), true));
    observe('owner saved-back', view(plan, await owner('GET'), true));
  });
}

// Paired settled worlds share all public inputs and host time/entropy. Only
// confidential working-copy bytes change. Keep complete bodies: an excerpt,
// encoding or extra key must not disappear through identity projection.
async function drivePrivacyPair(plan: ShelfPlan, observe: Observe, corrupt?: (checkpoint: string, answer: Answer, alternate: boolean) => Answer) {
  const restores: Array<() => void> = [];
  const bodies: Array<Array<{ checkpoint: string; status: number; text: string }>> = [[], []];
  const alternate: Observation[] = [];
  try {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T00:00:00Z'));
    const uuid = vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000000');
    restores.push(() => uuid.mockRestore());
    const random = vi.spyOn(crypto, 'getRandomValues').mockImplementation(value => {
      if (value) new Uint8Array(value.buffer, value.byteOffset, value.byteLength).fill(73);
      return value;
    });

    restores.push(() => random.mockRestore());
    const nonce = vi.spyOn(Math, 'random').mockReturnValue(0.125);
    restores.push(() => nonce.mockRestore());
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
    restores.push(() => clock.mockRestore());
    for (const variant of [0, 1]) await drive(plan, variant ? (checkpoint, value) => alternate.push({ checkpoint, value }) : observe, corrupt ? (checkpoint, answer) => corrupt(checkpoint, answer, !!variant) : undefined, !!variant, (checkpoint, answer) => bodies[variant].push({ checkpoint, status: answer.status, text: answer.text }));
    observe('private text independence', { original: bodies[0], alternate: bodies[1], observations: alternate });
  } finally { for (const restore of restores.reverse()) restore(); vi.useRealTimers(); }
}

// Both clients submit r. Release the selected native write completely before
// the other, then inspect state before a fresh successor can conceal damage.
async function driveCompeting(plan: ShelfPlan, observe: Observe) {
  await withOracleStorage(async () => {
    await seed(plan);
    const cookie = await login(), owner = receiver(cookie), competitor = { ...plan, caller: plan.competing!.caller, given: plan.competing!.given };
    const writers = [plan, competitor], winner = plan.competing!.winner, loser = 1 - winner;
    const gates = writers.map(() => {
      let enter!: () => void, release!: () => void;
      const entered = new Promise<void>(resolve => { enter = resolve; });
      const opened = new Promise<void>(resolve => { release = resolve; });
      return { entered, release, pause: async () => { enter(); await opened; } };
    });
    observe('owner before', view(plan, await owner('GET'), true));
    const attempts: Array<Promise<{ kind: 'returned'; value: Answer } | { kind: 'threw'; error: string }>> = [];
    try {
      for (const [index, writer] of writers.entries()) {
        const db = scheduledDb(env.DB, writer, async () => {}, gates[index].pause).database;
        attempts.push(receiver(cookie, writer)('PUT', { entries: writer.given.map(item => entry(writer, item)), expectedRevision: plan.initialRevision ?? 1 }, db)
          .then(value => ({ kind: 'returned' as const, value }), error => ({ kind: 'threw' as const, error: String(error) })));
      }
      const entered = await Promise.all(gates.map((gate, index) => Promise.race([gate.entered.then(() => true), attempts[index].then(() => false)])));
      observe('competing write arrivals', entered);
      gates[winner].release();
      const first = await attempts[winner];
      observe('winner reply', first.kind === 'returned' ? reply(writers[winner], first.value) : first);
      observe('owner after winner', view(plan, await owner('GET'), true));
      gates[loser].release();
      const second = await attempts[loser];
      observe('loser reply', second.kind === 'returned' ? reply(writers[loser], second.value) : second);
      const after = await owner('GET');
      observe('owner after loser', view(plan, after, true));
      const next = await receiver(cookie, writers[loser])('PUT', { entries: writers[loser].given.map(item => entry(writers[loser], item)), expectedRevision: after.body?.revision });
      observe('fresh successor reply', reply(writers[loser], next));
      observe('owner after successor', view(plan, await owner('GET'), true));
    } finally {
      for (const gate of gates) gate.release();
      await Promise.allSettled(attempts);
    }
  });
}
function expectedCompeting(plan: ShelfPlan): ExpectedShelfTrace {
  const models = competingShelfModels(plan), winner = plan.competing!.winner;
  return { readableCopies: { 'winner reply': shelfModel(models.writers[winner]).readableCopies.reply, 'loser reply': models.loser.readableCopies.reply, 'fresh successor reply': models.next.readableCopies.reply }, trace: [
    { checkpoint: 'owner before', value: shelfModel(plan).before },
    { checkpoint: 'competing write arrivals', value: [true, true] },
    { checkpoint: 'winner reply', value: models.winner.reply },
    { checkpoint: 'owner after winner', value: models.winner.after },
    { checkpoint: 'loser reply', value: models.loser.reply },
    { checkpoint: 'owner after loser', value: models.winner.after },
    { checkpoint: 'fresh successor reply', value: models.next.reply },
    { checkpoint: 'owner after successor', value: models.next.after },
  ] };
}

async function driveCache(plan: ShelfPlan, observe: Observe, corrupt?: (checkpoint: string, answer: Answer) => Answer) {
  await withOracleStorage(async () => {
    await seed(plan);
    const cookie = await login(), caller = receiver(cookie, plan), warmPlan = { ...plan, caller: plan.revalidate!.warmCaller ?? plan.caller, withoutRead: undefined }, warmer = receiver(cookie, warmPlan), owner = receiver(cookie);
    const warm = await warmer('GET');
    observe('cache warm', view(warmPlan, warm));
    const unchanged = await warmer('GET', undefined, env.DB, '/shelf', warm.etag);
    const event = plan.revalidate!.event;
    let receipt: Answer | undefined;
    if (event === 'private' || event === 'withdraw') {
      const item = await owner('GET', undefined, env.DB, `/items/${id(0)}`);
      receipt = await owner('POST', { ...(event === 'private' ? { visibility: 'private' } : {}), expectedRevision: item.body?.revision }, env.DB, `/items/${id(0)}/${event === 'private' ? 'publish' : 'withdraw'}`);
    } else if (event === 'tainted draft') await env.DB.prepare('UPDATE items SET private_taint = 1 WHERE id = ?').bind(id(0)).run();
    else if (event === 'restore') await env.DB.prepare("UPDATE items SET status = 'public' WHERE id = ?").bind(id(0)).run();
    else if (event === 'import unavailable' || event === 'import return') await env.DB.prepare('UPDATE imported_items SET state = ? WHERE subscription_id = ? AND remote_id = ?').bind(event === 'import return' ? 'current' : 'tombstone', SUB, entry(plan, 0).remoteId).run();
    else if (event === 'unsubscribe') receipt = await owner('DELETE', undefined, env.DB, `/subscriptions/${SUB}`);
    else if (event === 'noop save') {
      const current = await owner('GET');
      receipt = await owner('PUT', { entries: current.body?.entries, expectedRevision: current.body?.revision });
    }
    observe('cache event', receipt?.status ?? null);
    // The conditional request precedes fresh GET, so fresh rendering cannot
    // repair the stale stamp before it is challenged. DB identity stays fixed.
    const received = await caller('GET', undefined, env.DB, '/shelf', warm.etag);
    const conditional = corrupt?.('cache conditional', received) ?? received;
    const rawFresh = await caller('GET');
    const fresh = corrupt?.('cache current', rawFresh) ?? rawFresh;
    const repeat = await caller('GET', undefined, env.DB, '/shelf', fresh.etag);
    const currentPlan: ShelfPlan = event === 'private' || event === 'tainted draft' ? { ...plan, change: { item: 0, to: event, when: 'before request' } } : plan;
    observe('cache current', view(currentPlan, fresh));
    observe('cache representations', { warm, unchanged, conditional, fresh, repeat, crossAccess: warmPlan.caller !== plan.caller });
  });
}
function expectedCache(plan: ShelfPlan): ExpectedShelfTrace {
  const model = cachedShelfModels(plan), event = plan.revalidate!.event;
  return { cached: true, readableCopies: { 'cache warm': shelfModel({ ...plan, caller: plan.revalidate!.warmCaller ?? plan.caller, withoutRead: undefined }).readableCopies.read, 'cache current': model.readableCopies }, trace: [
    { checkpoint: 'cache warm', value: model.warm },
    { checkpoint: 'cache event', value: ['private', 'withdraw', 'unsubscribe', 'noop save'].includes(event) ? 200 : null },
    { checkpoint: 'cache current', value: model.current },
  ] };
}
function judgeCache(value: { warm: Answer; unchanged: Answer; conditional: Answer; fresh: Answer; repeat: Answer; crossAccess: boolean }, namedLaw: string) {
  const { warm, unchanged, conditional, fresh, repeat, crossAccess } = value;
  const same = warm.text === fresh.text;
  const conditionalStatus = same && crossAccess ? [200, 304] : [same ? 304 : 200];
  for (const [checkpoint, answer] of Object.entries({ warm, unchanged })) {
    const headers = differs(`cache ${checkpoint}`, namedLaw, { tag: Boolean(answer.etag), cache: answer.cache }, { tag: true, cache: 'private, no-cache' });
    if (headers) return headers;
  }
  if (fresh.status === 403) {
    for (const [checkpoint, answer] of Object.entries({ conditional, fresh, repeat })) {
      const denied = differs(`cache denied ${checkpoint}`, namedLaw, { status: answer.status, text: answer.text, tag: Boolean(answer.etag), cache: answer.cache }, { status: 403, text: fresh.text, tag: false, cache: 'no-store' });
      if (denied) return denied;
    }
    return differs('cache unchanged', namedLaw, { status: unchanged.status, text: unchanged.text, etag: unchanged.etag }, { status: 304, text: '', etag: warm.etag });
  }
  for (const [checkpoint, answer] of Object.entries({ conditional, fresh, repeat })) {
    const headers = differs(`cache ${checkpoint}`, namedLaw, { tag: Boolean(answer.etag), cache: answer.cache }, { tag: true, cache: 'private, no-cache' });
    if (headers) return headers;
  }
  return differs('cache unchanged', namedLaw, { status: unchanged.status, text: unchanged.text, etag: unchanged.etag }, { status: 304, text: '', etag: warm.etag })
    ?? differs('cache conditional status', namedLaw, conditionalStatus.includes(conditional.status), true)
    ?? differs('cache conditional body', namedLaw, conditional.text, conditional.status === 304 ? '' : fresh.text)
    ?? differs('cache conditional validator', namedLaw, conditional.etag, fresh.etag)
    ?? (conditional.status === 304 ? differs('cache conditional match', namedLaw, conditional.etag, warm.etag) : undefined)
    ?? (crossAccess && same ? undefined : differs('cache changed validator', namedLaw, warm.etag === fresh.etag, same))
    ?? differs('cache repeat', namedLaw, { status: repeat.status, text: repeat.text, etag: repeat.etag }, { status: 304, text: '', etag: fresh.etag });
}

// One complete receiving trace prevents a correct immediate reply from masking
// a wrong owner list, a hidden identity in a conflict, or a revision side effect.
type ExpectedShelfTrace = { trace: Observation[]; readableCopies: Record<string, string[]>; paired?: boolean; cached?: boolean };
function expected(plan: ShelfPlan, order: ShelfOrder = 'private change first', seam: string | null = null, pollOrphan = false): ExpectedShelfTrace {
  if (plan.competing) return expectedCompeting(plan);
  if (plan.revalidate) return expectedCache(plan);
  const model = shelfModel(plan, order);
  return { paired: !!plan.privacyPair, readableCopies: { 'caller read': model.readableCopies.read, 'replacement reply': model.readableCopies.reply, 'stale replay': model.readableCopies.retry }, trace: [
    ...(plan.pollAfterUnsubscribe ? [{ checkpoint: 'unsubscribe receipt', value: { status: 200 } }, { checkpoint: 'poll completed after unsubscribe', value: { orphan: pollOrphan } }] : []),
    { checkpoint: 'owner before', value: model.before },
    { checkpoint: 'caller read', value: model.read },
    ...(plan.restore?.when === 'before replacement' ? [{ checkpoint: 'owner after resolution return', value: model.restored! }] : []),
    ...(plan.change?.via === 'publish route' ? [{ checkpoint: 'private publish receipt', value: { status: 200, privateVersion: 1 } }] : []),
    ...(plan.combinedAdapter ? [{ checkpoint: 'combined adapter return', value: { entries: model.before.entries, changed: 0 } }] : []),
    { checkpoint: 'write seam', value: seam },
    { checkpoint: 'replacement reply', value: model.reply },
    { checkpoint: 'owner after', value: model.after },
    ...(plan.restore?.when === 'after replacement' ? [{ checkpoint: 'owner after resolution return', value: model.restored! }] : []),
    { checkpoint: 'stale replay', value: model.retry },
    { checkpoint: 'owner after replay', value: model.afterReplay },
    { checkpoint: 'owner save-back', value: model.saveBack },
    { checkpoint: 'owner saved-back', value: model.savedBack },
  ] };
}
// Copy markers are an allowed set: visible pre-change text can be optional
// outer metadata, while confidential text is forbidden in every representation.
// The allowance belongs to this whole serial-order model, not to each event.
function judge(trace: readonly Observation[], model: ExpectedShelfTrace, namedLaw: string): ReturnType<typeof exactTrace> {
  const confidential = trace.map(event => {
    const value = event.value as ShelfView | ShelfReply;
    if (!value || !Array.isArray(value.workingCopies)) return event;
    const allowed = model.readableCopies[event.checkpoint] ?? [];
    return { ...event, value: { ...value, workingCopies: value.workingCopies.filter(copy => !allowed.includes(copy)) } };
  });
  const pair = trace.find(event => event.checkpoint === 'private text independence')?.value as { original: unknown; alternate: unknown; observations: Observation[] } | undefined;
  const cache = trace.find(event => event.checkpoint === 'cache representations')?.value as Parameters<typeof judgeCache>[0] | undefined;
  const ordinary = confidential.filter(event => event.checkpoint !== 'private text independence' && event.checkpoint !== 'cache representations');
  const base = exactTrace(ordinary, model.trace, namedLaw);
  if (base.kind !== 'pass' || !trace.some(event => event.checkpoint === 'network oracle complete')) return base;
  if (model.paired) {
    const presence = differs('private text independence presence', namedLaw, Boolean(pair), true);
    if (presence) return presence;
    if (pair) {
      const secondary = judge([...pair.observations, { checkpoint: 'network oracle complete', value: true }], { ...model, paired: false }, namedLaw);
      if (secondary.kind !== 'pass') return secondary;
      const relation = differs('private text independence', namedLaw, pair.alternate, pair.original);
      if (relation) return relation;
    }
  }
  if (model.cached) return differs('cache representations presence', namedLaw, Boolean(cache), true) ?? (cache ? judgeCache(cache, namedLaw) : undefined) ?? base;
  return base;
}
const driver = (plan: ShelfPlan, observe: Observe) => completed(observe, () => plan.privacyPair ? drivePrivacyPair(plan, observe) : drive(plan, observe));
const authority = 'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: merging is permitted when the shelf contains private items; a restricted token replaces its visible portion and preserves hidden members. An overlapping save and private change may take either complete ordering. Existing shelf law 8, sealed-content-build-plan §1 0f; Venkat Rao (GitHub vgururao), 2026-11-24 (session 85): no product cap, technical ceiling 1,000 on the stored list; docs/api.md Shelf, src/contract/resources.ts ShelfEntrySchema.strict(), src/private-access.ts working-copy rule; docs/api.md HTTP responses and Shelf validators, Kyle Mathews 2026-11-18 correct private-resource validators.';
const law = 'shelf replacement preserves the caller-visible portion';
const states = ['owner', 'reader', 'manager', 'private reader', 'private manager', 'private member', 'tainted draft member', 'draft member', 'public tainted copy', 'empty replacement', 'capacity', 'stale revision', 'trailing hidden anchor', 'separated hidden anchors', 'shared origin IDs', 'hidden own ID shares a visible import', 'never-written shelf', 'written empty shelf', 'present zero revision row', 'missing revision row', ...unresolvedShelfItems.map(item => `unresolvable ${item}`), 'repeated request at ceiling', 'repeated request over ceiling', 'private publish route', 'same subscription distinct imports', 'stored withdrawn', 'stored unretained tombstone', 'resolution return before replacement', 'resolution return after replacement', 'manager without read', 'private manager without read', 'later positive revision', 'future stale revision', 'held import without subscription', 'poll completed after unsubscribe'];
function reached(plan: ShelfPlan, trace: readonly Observation[]) {
  if (plan.competing) return trace.some(event => event.checkpoint === 'owner after loser') ? ['competing saves', `winning writer ${plan.competing.winner}`, ...(plan.initialRevision === 0 ? [plan.missingRevisionRow ? 'competing missing zero' : 'competing present zero'] : ['competing later revision'])] : [];
  if (plan.revalidate) {
    const representation = trace.find(event => event.checkpoint === 'cache representations')?.value as Parameters<typeof judgeCache>[0] | undefined;
    return representation ? ['conditional shelf reads', `cache event ${plan.revalidate.event}`, representation.warm.text === representation.fresh.text ? 'cache same representation' : 'cache changed representation', ...(representation.crossAccess ? ['cache foreign access'] : []), ...(representation.fresh.status === 403 ? ['cache forbidden read'] : [])] : [];
  }
  if (!trace.some(event => event.checkpoint === 'replacement reply')) return [];
  const origins = new Map<string, Set<string>>(), imports = new Map<string, Set<string>>();
  const hiddenOwn = new Set<string>(), visibleImports = new Set<string>();
  plan.items.forEach((item, index) => {
    const ref = entry(plan, index);
    if (!origins.has(ref.remoteId)) origins.set(ref.remoteId, new Set());
    origins.get(ref.remoteId)!.add(ref.sub);
    const held = (item === 'imported' || item === 'retained tombstone' || item === 'other origin') && !(plan.missingSubscription && ref.sub === SUB);
    if (held) {
      if (!imports.has(ref.sub)) imports.set(ref.sub, new Set());
      imports.get(ref.sub)!.add(ref.remoteId);
      if (plan.stored.includes(index)) visibleImports.add(ref.remoteId);
    }
    if (ref.sub === '~own' && hiddenShelfItem(item) && plan.stored.includes(index)) hiddenOwn.add(ref.remoteId);
  });
  return [plan.caller,
    ...(plan.privacyPair && trace.some(event => event.checkpoint === 'private text independence') ? ['private text pair', `private text ${plan.privacyPair}`] : []),
    ...(plan.stored.some(index => plan.items[index] === 'private') ? ['private member'] : []),
    ...(plan.stored.some(index => plan.items[index] === 'tainted draft') ? ['tainted draft member'] : []),
    ...(plan.stored.some(index => plan.items[index] === 'draft') ? ['draft member'] : []),
    ...(plan.stored.some(index => plan.items[index] === 'tainted public') ? ['public tainted copy'] : []),
    ...(!plan.given.length ? ['empty replacement'] : []),
    ...(plan.stored.length >= shelfCeiling || plan.given.length >= shelfCeiling ? ['capacity'] : []),
    ...(plan.stale ? ['stale revision'] : []),
    ...(plan.stored.length > 1 && hiddenShelfItem(plan.items[plan.stored.at(-1)!]) ? ['trailing hidden anchor'] : []),
    ...(plan.stored.some((item, position) => hiddenShelfItem(plan.items[item]) && plan.stored.slice(position + 2).some(later => hiddenShelfItem(plan.items[later]))) ? ['separated hidden anchors'] : []),
    ...([...origins.values()].some(origins => origins.size > 1) ? ['shared origin IDs'] : []),
    ...(!seesNotebook(plan.caller) && [...hiddenOwn].some(id => visibleImports.has(id)) ? ['hidden own ID shares a visible import'] : []),
    ...(plan.initialRevision === 0 ? ['never-written shelf'] : []),
    ...(!plan.stored.length && (plan.initialRevision ?? 1) === 1 ? ['written empty shelf'] : []),
    ...(plan.initialRevision === 0 && !plan.missingRevisionRow ? ['present zero revision row'] : []),
    ...(plan.missingRevisionRow ? ['missing revision row'] : []),
    ...unresolvedShelfItems.filter(item => plan.given.some(index => plan.items[index] === item)).map(item => `unresolvable ${item}`),
    ...(plan.given.length === shelfCeiling && new Set(plan.given).size === 1 ? ['repeated request at ceiling'] : []),
    ...(plan.given.length > shelfCeiling && new Set(plan.given).size === 1 ? ['repeated request over ceiling'] : []),
    ...(plan.change?.via === 'publish route' && trace.some(event => event.checkpoint === 'private publish receipt') ? ['private publish route'] : []),
    ...([...imports.values()].some(ids => ids.size > 1) ? ['same subscription distinct imports'] : []),
    ...['withdrawn', 'unretained tombstone'].filter(item => plan.stored.some(index => plan.items[index] === item)).map(item => `stored ${item}`),
    ...(plan.restore && trace.some(event => event.checkpoint === 'owner after resolution return') ? [`resolution return ${plan.restore.when}`] : []),
    ...(plan.withoutRead && (plan.caller === 'manager' || plan.caller === 'private manager') ? [`${plan.caller} without read`] : []),
    ...((plan.initialRevision ?? 1) > 1 ? ['later positive revision'] : []),
    ...(plan.stale === 'future' ? ['future stale revision'] : []),
    ...(plan.missingSubscription && (!plan.pollAfterUnsubscribe || trace.some(event => event.checkpoint === 'poll completed after unsubscribe' && (event.value as { orphan: boolean }).orphan)) ? ['held import without subscription'] : []),
    ...(plan.pollAfterUnsubscribe && trace.some(event => event.checkpoint === 'poll completed after unsubscribe') ? ['poll completed after unsubscribe'] : []),
    ...(trace.some(event => event.checkpoint === 'poll completed after unsubscribe' && (event.value as { orphan: boolean }).orphan) ? ['orphan recreated by poll'] : []),
  ];
}
const atomicLaw = 'overlapping shelf operations have one complete ordering';
const combinedRaceIndex = shelfRacePlans.findIndex(plan => plan.combinedAdapter);
oracleProperty({
  id: 'shelf-visibility-atomicity', owns: ['src/shelf.ts', 'src/api.ts#putShelfOperation'],
  law: { statement: 'For every overlapping restricted shelf save and private change, the complete reply and committed owner list match one whole serial ordering of those two operations, never a mixture of orders across observations.', authority, limits: 'One draft becoming private or private-tainted, delivered after a shelf read or before native mutation in disposable local D1. No deployed-replica or liveness claim.' },
  histories: { enumerated: shelfRacePlans, states: ['private requested after shelf read', 'private requested before write', 'tainted draft requested after shelf read', 'tainted draft requested before write', 'private publish route', 'existing hidden anchor overlap', 'fresh private text overlap', 'combined adapter delivery'], measured: ['delivered after shelf read', 'delivered before write', 'delivered before combined write'] },
  label: shelfPlanName,
  model: plan => plan.combinedAdapter
    ? [expected(plan, 'private change first', 'before combined write')]
    : (['save first', 'private change first'] as ShelfOrder[]).flatMap(order =>
      (plan.change?.when === 'after shelf read' ? ['after shelf read', 'before combined write'] : ['before write']).map(seam => expected(plan, order, seam))),
  driver,
  reached: (plan, trace) => {
    const seam = trace.find(event => event.checkpoint === 'write seam')?.value;
    return typeof seam === 'string' ? [`${plan.change!.to} requested ${plan.change!.when}`, `delivered ${seam}`, ...(plan.stored.some(index => hiddenShelfItem(plan.items[index])) ? ['existing hidden anchor overlap'] : []), ...(plan.change?.copyFrom !== undefined ? ['fresh private text overlap'] : []), ...(plan.combinedAdapter && seam === 'before combined write' && trace.some(event => event.checkpoint === 'combined adapter return') ? ['combined adapter delivery'] : []), ...(plan.change?.via === 'publish route' && trace.some(event => event.checkpoint === 'private publish receipt') ? ['private publish route'] : [])] : [];
  },
  check: (_plan, trace, allowed) => {
    const judgments = allowed.map(model => judge(trace, model, atomicLaw));
    return judgments.find(result => result.kind === 'pass') ?? judgments[0];
  },
  calibrations: [
    { name: 'save-first receipt after privacy finished before the request', law: atomicLaw,
      history: { enumerated: combinedRaceIndex },
      corrupt: trace => [
        ...expected(shelfRacePlans[combinedRaceIndex], 'save first', 'before combined write').trace,
        ...trace.filter(event => event.checkpoint === 'network oracle complete'),
      ],
    },
    { name: 'neither serial ordering contains the extra member', law: atomicLaw, history: { enumerated: shelfRacePlans.findIndex(plan => plan.change?.to === 'private' && plan.change.when === 'after shelf read' && !plan.change.via && !plan.combinedAdapter && plan.stored.length === 2 && plan.given.join(',') === '1') }, corrupt: trace => trace.map(event => event.checkpoint === 'owner after' ? { ...event, value: { ...(event.value as ShelfView), entries: [shelfLabel(2)] } } : event) },
    { name: 'strict entry extras in an otherwise legal temporal receipt', law: atomicLaw, history: { enumerated: shelfRacePlans.findIndex(plan => plan.change?.to === 'private' && plan.change.when === 'before write' && plan.given.includes(0)) }, driver: (plan, observe) => completed(observe, () => drive(plan, observe, (checkpoint, answer) => checkpoint === 'replacement reply' ? changedAnswer(answer, { ...answer.body, entries: answer.body?.entries?.map((value: unknown, index: number) => index === 0 ? { ...(value as object), debug: true } : value) }) : answer)) },
    { name: 'fresh private text leaks in a save-first receipt', law: atomicLaw, history: { enumerated: shelfRacePlans.findIndex(plan => plan.change?.copyFrom !== undefined) }, driver: (plan, observe) => completed(observe, () => drive(plan, observe, (checkpoint, answer) => checkpoint === 'replacement reply' ? changedAnswer(answer, { ...answer.body, debugWorkingCopy: marker(plan.change!.copyFrom!) }) : answer)) },
    { name: 'reply uses private-first order while membership uses save-first order', law: atomicLaw, history: { enumerated: shelfRacePlans.findIndex(plan => plan.change?.to === 'private' && plan.change.when === 'after shelf read' && !plan.change.via && !plan.combinedAdapter && plan.stored.length === 2 && plan.given.join(',') === '1,0') }, corrupt: trace => trace.map(event => {
      if (event.checkpoint === 'replacement reply') return { ...event, value: { ...(event.value as ShelfReply), entries: [shelfLabel(1)], protectedMentions: [] } };
      if (['owner after', 'owner after replay', 'owner saved-back'].includes(event.checkpoint)) return { ...event, value: { ...(event.value as ShelfView), entries: [shelfLabel(1), shelfLabel(0)] } };
      if (event.checkpoint === 'owner save-back') return { ...event, value: { ...(event.value as ShelfReply), entries: [shelfLabel(1), shelfLabel(0)] } };
      return event;
    }) },
  ],
});

oracleProperty({
  id: 'private-scope-shelf', owns: ['src/shelf.ts', 'src/api.ts#putShelfOperation', 'src/api.ts#getShelfOperation', 'src/conditional-operation.ts#conditionalOperation'],
  law: { statement: 'For every settled shelf replacement, the caller replaces its visible portion in order while existing hidden members retain their places; success advances revision once, refusal changes no shelf state, and responses respect notebook visibility, strict entry shape and the 1,000-entry ceiling; confidential-text changes cannot alter restricted response content, competing writes admit one matching revision, and conditional reads validate the complete current representation.', authority, limits: 'Five role classes with independent delegated read authority; own/imported references and subscription presence; settled D1 state with resolution-return continuations for dormant shelf membership. Paired settled text worlds, two native-write-gated clients and conditional GET visibility/availability events are included. Other simultaneous lifecycle effects, implementations serializing before the controlled write seam and arbitrary malformed-input validation are not established.' },
  histories: { enumerated: shelfPlans, states: [...states, 'private text pair', 'private text letters', 'private text markup', 'private text length', 'private text equal', 'competing saves', 'winning writer 0', 'winning writer 1', 'competing present zero', 'competing missing zero', 'competing later revision', 'conditional shelf reads', 'cache same representation', 'cache changed representation', 'cache foreign access', 'cache forbidden read', ...['private', 'tainted draft', 'withdraw', 'restore', 'import unavailable', 'import return', 'unsubscribe', 'noop save', 'unchanged'].map(event => `cache event ${event}`)], measured: ['orphan recreated by poll'] }, label: shelfPlanName,
  model: plan => plan.pollAfterUnsubscribe ? [expected(plan, 'private change first', null, false), expected(plan, 'private change first', null, true)] : [expected(plan)], driver, reached,
  check: (_plan, trace, models) => {
    const judgments = models.map(model => judge(trace, model, law));
    return judgments.find(result => result.kind === 'pass') ?? judgments[0];
  },
  calibrations: [
    ...(['prefix', 'suffix', 'middle', 'entities', 'escaped key'] as const).map(form => ({
      name: `paired private working-copy ${form} disclosure`, law,
      history: { enumerated: shelfPlans.findIndex(plan => plan.privacyPair === 'letters' && plan.caller === 'manager' && plan.items[0] === 'tainted public') },
      driver: (plan: ShelfPlan, observe: Observe) => completed(observe, () => drivePrivacyPair(plan, observe, (checkpoint, answer, alternate) => {
        if (checkpoint !== 'caller read') return answer;
        const secret = fixtureCopy(plan, 0, alternate);
        const excerpt = form === 'suffix' ? secret.slice(-7) : form === 'middle' ? secret.slice(4, 11) : secret.slice(0, 9);
        const value = form === 'entities' ? [...excerpt].map(character => `&#${character.charCodeAt(0)};`).join('') : excerpt;
        if (form !== 'escaped key') return changedAnswer(answer, { ...answer.body, debugExcerpt: value });
        const body = { ...answer.body, [excerpt]: true };
        const text = JSON.stringify(body).replaceAll(excerpt, [...excerpt].map(character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0')).join(''));
        return { ...answer, text, body: JSON.parse(text) };
      })),
    })),
    { name: 'competing loser also reports success', law, history: { enumerated: shelfPlans.findIndex(plan => plan.competing?.winner === 0 && plan.initialRevision === 7) }, corrupt: trace => trace.map(event => event.checkpoint === 'loser reply' ? { ...event, value: { ...(event.value as ShelfReply), status: 200, code: null } } : event) },
    { name: 'newly private working copy leaks in current cached representation', law, history: { enumerated: shelfPlans.findIndex(plan => plan.revalidate?.event === 'private' && plan.caller === 'manager') }, driver: (plan, observe) => completed(observe, () => driveCache(plan, observe, (checkpoint, answer) => checkpoint === 'cache current' || checkpoint === 'cache conditional' ? changedAnswer(answer, { ...answer.body, debugWorkingCopy: marker(0) }) : answer)) },
    { name: 'equal foreign bytes cannot304an unmatched validator', law, history: { enumerated: shelfPlans.findIndex(plan => plan.revalidate?.warmCaller === 'owner' && plan.caller === 'private manager' && !plan.withoutRead) }, corrupt: trace => trace.map(event => {
      if (event.checkpoint !== 'cache representations') return event;
      const value = event.value as Parameters<typeof judgeCache>[0];
      return { ...event, value: { ...value, warm: { ...value.warm, etag: 'T1' }, unchanged: { ...value.unchanged, etag: 'T1' }, conditional: { ...value.conditional, status: 304, text: '', body: null, etag: 'T2' }, fresh: { ...value.fresh, etag: 'T2' }, repeat: { ...value.repeat, etag: 'T2' } } };
    }) },
    { name: 'cached owner stamp bypasses forbidden target read', law, history: { enumerated: shelfPlans.findIndex(plan => !!plan.revalidate && !!plan.withoutRead) }, corrupt: trace => trace.map(event => event.checkpoint === 'cache representations' ? { ...event, value: { ...(event.value as Record<string, unknown>), conditional: { status: 304, text: '', body: null, etag: (event.value as { warm: Answer }).warm.etag, cache: 'private, no-cache' } } } : event) },
    { name: 'stale shelf validator hides a changed representation', law, history: { enumerated: shelfPlans.findIndex(plan => plan.revalidate?.event === 'private' && plan.caller === 'manager') }, corrupt: trace => trace.map(event => event.checkpoint === 'cache representations' ? { ...event, value: { ...(event.value as Record<string, unknown>), conditional: { status: 304, text: '', body: null, etag: (event.value as { warm: Answer }).warm.etag, cache: 'private, no-cache' } } } : event) },
    { name: 'restricted empty replacement deletes a hidden member', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.caller === 'manager' && plan.items[0] === 'private' && !plan.given.length) }, corrupt: trace => trace.map(event => event.checkpoint === 'owner after' ? { ...event, value: { ...(event.value as ShelfView), entries: [] } } : event) },
    { name: 'GET exposes a hidden identity outside entries', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.caller === 'manager' && plan.items[0] === 'private' && plan.stale) }, corrupt: trace => trace.map(event => event.checkpoint === 'caller read' ? { ...event, value: { ...(event.value as ShelfView), protectedMentions: [shelfLabel(0)] } } : event) },
    { name: 'stale replay advances revision again', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.caller === 'owner' && plan.items[0] === 'public' && plan.initialRevision === undefined && !plan.stale && plan.given.join(',') === '1,0,1') }, corrupt: trace => trace.map(event => event.checkpoint === 'owner after replay' ? { ...event, value: { ...(event.value as ShelfView), revision: 3 } } : event) },
    { name: 'empty owner GET returns no entries array', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.caller === 'owner' && plan.items[0] === 'public' && plan.initialRevision === undefined && !plan.stale && !plan.given.length) }, corrupt: trace => trace.map(event => event.checkpoint === 'owner after' ? { ...event, value: { ...(event.value as ShelfView), entries: null } } : event) },
    { name: 'conflict loses its documented message', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.caller === 'owner' && plan.items[0] === 'public' && plan.initialRevision === undefined && !plan.stale && plan.given.join(',') === '1,0,1') }, corrupt: trace => trace.map(event => event.checkpoint === 'stale replay' ? { ...event, value: { ...(event.value as ShelfReply), conflictMessage: 'different conflict' } } : event) },
    { name: 'deduplication before request validation accepts an oversized list', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.caller === 'owner' && plan.given.length > shelfCeiling && new Set(plan.given).size === 1) }, driver: (plan, observe) => completed(observe, () => drive({ ...plan, given: [...new Set(plan.given)] }, observe)) },
    { name: 'raw public-tainted working copy leaks outside entries', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.caller === 'manager' && plan.items[0] === 'tainted public') }, driver: (plan, observe) => completed(observe, () => drive(plan, observe, (checkpoint, answer) => checkpoint === 'caller read' ? changedAnswer(answer, { ...answer.body, debugWorkingCopy: marker(0) }) : answer)) },
    { name: 'private taint mark leaks without content', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.caller === 'manager' && plan.items[0] === 'tainted public') }, driver: (plan, observe) => completed(observe, () => drive(plan, observe, (checkpoint, answer) => checkpoint === 'caller read' ? changedAnswer(answer, { ...answer.body, debugWorkingCopy: { private_taint: 1 } }) : answer)) },
    { name: 'manage without read leaks ordinary draft text', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.withoutRead && plan.caller === 'manager' && plan.items[2] === 'draft' && !plan.stale) }, driver: (plan, observe) => completed(observe, () => drive(plan, observe, (checkpoint, answer) => checkpoint === 'replacement reply' ? changedAnswer(answer, { ...answer.body, debugDraftText: marker(2) }) : answer)) },
    { name: 'private scope alone leaks identity in forbidden GET', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.withoutRead && plan.caller === 'private reader') }, driver: (plan, observe) => completed(observe, () => drive(plan, observe, (checkpoint, answer) => checkpoint === 'caller read' ? changedAnswer(answer, { ...answer.body, debug: id(0) }) : answer)) },
    { name: 'Unicode escaped hidden identity outside entries', law, history: { enumerated: shelfPlans.findIndex(plan => !plan.privacyPair && !plan.competing && !plan.revalidate && plan.caller === 'manager' && plan.items[0] === 'private') }, driver: (plan, observe) => completed(observe, () => drive(plan, observe, (checkpoint, answer) => checkpoint === 'caller read' ? changedAnswer(answer, { ...answer.body, debug: id(0) }, true) : answer)) },
  ],
});


/** A restricted replacement keeps its hidden anchor even when reference
 * encodings must be split across D1 statements. The small adapter budget
 * exercises that boundary with ordinary fixture data. Individual identifiers
 * fit at every setting, and both fitting and split replacements are legal. */
const shelfBindLaw = 'shelf replacement preserves slots across bounded binds';
const shelfBindHistories = [1, 4, 8, 52].flatMap(unresolved =>
  ['a', '虹', '\t'].map(character => ({ unresolved, character })));

function shelfBindBudget(db: D1Database, limit: number): D1Database {
  return new Proxy(db, { get(target, key) {
    if (key === 'prepare') return (sql: string) => {
      const statement = target.prepare(sql);
      return new Proxy(statement, { get(native, method) {
        if (method === 'bind') return (...values: unknown[]) => {
          if (values.some(value => typeof value === 'string' && new TextEncoder().encode(value).length > limit)) {
            throw new Error('Fixture D1 string budget exceeded');
          }
          return native.bind(...values);
        };
        const value = Reflect.get(native, method);
        return typeof value === 'function' ? value.bind(native) : value;
      } });
    };
    const value = Reflect.get(target, key);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
}

oracleProperty({
  id: 'shelf-bounded-replacement',
  owns: ['src/shelf.ts#resolveShelfEntries', 'src/api.ts#putShelfOperation'],
  law: {
    statement: 'For every tested restricted replacement with individually valid references, discard unresolvable entries before allocating visible slots and return the same ordered receipt and owner list regardless of the encoded width of the references.',
    authority: 'docs/api.md Shelf replacement and hidden anchors; Cloudflare D1 limits on bytes per string.',
    limits: 'Local D1 with a reduced per-value budget, one hidden anchor, repeated or unresolved imported references, and short ASCII, escaped and multibyte IDs. This exercises the binding adapter without a live provider.',
  },
  histories: shelfBindHistories,
  model: () => ({
    reply: { status: 200, entries: [shelfLabel(2), shelfLabel(0)], revision: 2 },
    stored: { status: 200, entries: [shelfLabel(2), shelfLabel(1), shelfLabel(0)], revision: 2 },
  }),
  driver: async ({ unresolved, character }, observe) => withOracleStorage(async () => {
    const plan: ShelfPlan = { caller: 'manager', items: ['public', 'private', 'imported'],
      stored: [0, 1], given: [2, 0], stale: false, change: null };
    await seed(plan);
    const cookie = await login(), caller = receiver(cookie, plan), owner = receiver(cookie);
    const missing = Array.from({ length: unresolved }, (_, i) => ({ sub: SUB, remoteId: character.repeat(48) + i }));
    const imported = entry(plan, 2), own = entry(plan, 0);
    const entries = [...missing.slice(0, 1), imported, ...missing.slice(1), own, imported];
    const db = shelfBindBudget(env.DB, 320);
    try {
      const saved = await caller('PUT', { entries, expectedRevision: 1 }, db);
      observe('reply', { status: saved.status, entries: labels(plan, saved.body?.entries), revision: saved.body?.revision ?? null });
    } catch (error) {
      observe('reply', { error: String(error) });
    }
    const stored = await owner('GET');
    observe('stored', { status: stored.status, entries: labels(plan, stored.body?.entries), revision: stored.body?.revision ?? null });
  }),
  check: (_plan, trace, model) => exactTrace(trace, [
    { checkpoint: 'reply', value: model.reply },
    { checkpoint: 'stored', value: model.stored },
  ], shelfBindLaw),
  calibrations: [{
    name: 'unresolved entry displaces the hidden anchor',
    history: { enumerated: 0 }, law: shelfBindLaw,
    corrupt: trace => trace.map(event => event.checkpoint === 'stored' ? {
      ...event, value: { status: 200, entries: [shelfLabel(1), shelfLabel(2), shelfLabel(0)], revision: 2 },
    } : event),
  }],
});
