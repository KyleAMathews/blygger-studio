import { deploymentPaths, nowIso } from '../util.ts';
import { success, created, failure, type OperationContext, type OperationInput } from '../operation-types.ts';
import { feedUrl as surfaceFeedUrl, surfaceFromManifest } from "../surface.ts";
import { platformFetchFor } from "./http.ts";
import type { SubscriptionRow, HopperRow } from "../types.ts";
import { subscriptionResource, hopperResource } from "../contract/resources.ts";
// Subscribe-side owner API (cookie auth, JSON) — v0.2-plan.md §4.2. Mounted
// alongside ../api.ts under /api.



import { pollSubscription, reconcileIndex } from "./poll.ts";
import { pollAll } from "./schedule.ts";
import { listSubscriptions } from "./store.ts";
import { markRead, markReadBatch, markUnread, markUnreadBatch, READ_ID_MAX, type ReadMark, type UnreadMark } from "./read-state.ts";
import { resolve } from "./resolve.ts";
import { archiveIds, sameBlygAs, subscriptionHolding } from "./same-blyg.ts";
import { listTrash, purgeAfter, purgeTrash, restoreSubscription, trashedSource, trashSubscription } from "./trash.ts";
import {
  addHopperItem,
  createHopper,
  createSubscription,
  findHopperSubscription,
  findSubscription,
  deleteHopper,
  deleteSignal,
  getHopper,
  getHopperBySlug,
  getSubscription,
  OWN_SUBSCRIPTION,
  removeHopperItem,
  setSignal,
} from "./store.ts";
import { getItem } from "../model.ts";
import { setPlacement, type Placement } from "../background.ts";
import { seesPrivate } from "../private-access.ts";


function titleFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * Two-phase add-by-URL (§2.1/§4.2): without `confirm`, resolves and returns
 * the identity for the owner to confirm (surfacing any site-vs-origin
 * mismatch); with `confirm: true`, actually creates the subscription and
 * starts an initial backfill so the first read isn't empty. The backfill runs
 * after the response: it fetches the whole archive item by item, which held
 * the confirm button for many seconds on a large blyg.
 */
const createSubscriptionOperation = async (context: OperationContext, input: OperationInput) => {
  const body = (input.body as { url: string; confirm?: boolean; title?: string; backfill?: boolean; wholeBlyg?: boolean });
  if (!body.url.trim()) return failure('invalid-input', { error: "url required" });

  // §12.1 step 7, hopper match (spec 0.4 §16.12 rule 4), runs whatever this
  // node's hopper_feeds setting says: that setting is the publish side only.
  const result = await resolve(body.url.trim(), platformFetchFor(context.env));
  if (result.kind === "failure") {
    return failure('unprocessable', { error: "could not resolve this URL to a blyg or a feed", tried: result.tried });
  }

  // A hopper subscription (§12.1 step 7, §12.2): a list at an origin, kept
  // apart from a subscription to the whole blyg, which the owner may choose
  // instead (`wholeBlyg`). Its entries are L0 rows (§16.12 rule 6).
  if (result.kind === "blyg" && result.hopper && !body.wholeBlyg) {
    const hopper = result.hopper;
    const existingHopper = await findHopperSubscription(context.env.DB, result.origin, hopper.feed);
    if (existingHopper) return failure('conflict', { error: `already subscribed to ${existingHopper.title || existingHopper.origin}` });
    const blygTitle = typeof result.manifest.title === "string" ? result.manifest.title : titleFromUrl(result.origin);
    const hopperTitle = `${hopper.title} — ${blygTitle}`;
    if (!body.confirm) {
      return success({ needsConfirm: true, kind: "hopper", origin: result.origin, feedUrl: hopper.feed, title: hopperTitle, hopper: { title: hopper.title, page: hopper.page, feedUrl: hopper.feed }, blygTitle, siteMismatch: result.siteMismatch });
    }
    const title = body.title?.trim() || undefined;
    const trashed = await trashedSource(context.env.DB, result.origin, hopper.feed, hopper.feed);
    const restored = trashed ? await restoreSubscription(context.env.DB, trashed.id, title) : null;
    if (restored?.ok) {
      if (body.backfill !== false) context.defer(pollSubscription(context.env.DB, restored.subscription, platformFetchFor(context.env)).catch(() => {}));
      return created(subscriptionResource(restored.subscription), `${deploymentPaths(context.env.MOUNT).api}/subscriptions/${restored.subscription.id}`);
    }
    // §16.12 rule 5: origin is the blyg's identity origin, hopper_feed the
    // list at it (resolved absolute). `surface` records where the manifest
    // lives, as for a blyg, so the daily "still listed?" check reads it there.
    const sub = await createSubscription(context.env.DB, {
      kind: "rss",
      origin: result.origin,
      feedUrl: hopper.feed,
      title: title ?? hopperTitle,
      titleAuto: title === undefined || title === hopperTitle,
      surface: surfaceFromManifest(result.origin, result.manifestUrl, result.manifest),
      hopperFeed: hopper.feed,
    });
    if (body.backfill !== false) context.defer(pollSubscription(context.env.DB, sub, platformFetchFor(context.env)).catch(() => {}));
    return created(subscriptionResource(sub), `${deploymentPaths(context.env.MOUNT).api}/subscriptions/${sub.id}`);
  }

  // One subscription per source: a second one imports every item twice, and
  // then any reference to those ids is ambiguous between the two (stub refuses).
  // §6.1: the manifest says where the surface lives; absent keys are the defaults.
  const surface = result.kind === "blyg" ? surfaceFromManifest(result.origin, result.manifestUrl, result.manifest) : null;
  const feedUrl = result.kind === "blyg" ? surfaceFeedUrl(result.origin, surface) : result.feedUrl;
  const identity = result.kind === "blyg" ? result.origin : result.feedUrl;
  const existing = await findSubscription(context.env.DB, identity, feedUrl);
  if (existing) return failure('conflict', { error: `already subscribed to ${existing.title || existing.origin}` });
  // The same blyg at another address (ROADMAP row 134): its items' ids are
  // already held. An unreadable index refuses nothing; the daily flag catches it.
  if (result.kind === "blyg") {
    const twin = await subscriptionHolding(context.env.DB, await archiveIds(result.origin, surface, platformFetchFor(context.env)));
    if (twin) return failure('conflict', { error: `already subscribed: this is ${sameBlygAs(twin)}` });
  }

  if (!body.confirm) {
    if (result.kind === "blyg") {
      return success({
        needsConfirm: true,
        kind: "blyg",
        origin: result.origin,
        title: typeof result.manifest.title === "string" ? result.manifest.title : titleFromUrl(result.origin),
        siteMismatch: result.siteMismatch,
      });
    }
    return success({ needsConfirm: true, kind: "rss", feedUrl: result.feedUrl, title: titleFromUrl(result.feedUrl) });
  }

  const title = body.title?.trim() || undefined;
  // Subscribing again to a source in the trash restores it, marks and all (row 182).
  const trashed = await trashedSource(context.env.DB, identity, feedUrl);
  if (trashed) {
    const restored = await restoreSubscription(context.env.DB, trashed.id, title);
    if (restored.ok) {
      if (body.backfill !== false) context.defer(pollSubscription(context.env.DB, restored.subscription, platformFetchFor(context.env)).catch(() => {}));
      return created(subscriptionResource(restored.subscription), `${deploymentPaths(context.env.MOUNT).api}/subscriptions/${restored.subscription.id}`);
    }
  }
  // The confirm dialog offers the source's own name; sending it back unchanged
  // keeps the subscription following the source. Anything else is the owner's.
  const sourceTitle = result.kind === "blyg" ? (typeof result.manifest.title === "string" ? result.manifest.title : titleFromUrl(result.origin)) : titleFromUrl(result.feedUrl);
  const titleAuto = title === undefined || title === sourceTitle.trim();
  const sub =
    result.kind === "blyg"
      ? await createSubscription(context.env.DB, { kind: "blyg", origin: result.origin, feedUrl, title: title ?? sourceTitle, titleAuto, surface })
      : await createSubscription(context.env.DB, { kind: "rss", origin: result.feedUrl, feedUrl: result.feedUrl, title: title ?? sourceTitle, titleAuto });
  // Initial backfill (§3.2 step 4 / plan §7 open decision #2: import the full
  // archive on first subscribe) — a fresh subscription's null
  // last_index_sync_at makes the very first pollSubscription() call reconcile
  // unconditionally, which also bootstraps newest_guid/etag for future gap
  // detection (§3.2) in one pass, for both kinds uniformly. If waitUntil cuts
  // it short, the null last_poll_at and last_index_sync_at make the next
  // scheduled poll due and reconcile again, so the backfill completes there.
  // `backfill: false` (bulk imports, e.g. OPML) skips it: isDue() treats a
  // null last_poll_at as due, so the next quarter-hour tick imports it instead.
  if (body.backfill !== false) context.defer(pollSubscription(context.env.DB, sub, platformFetchFor(context.env)).catch(() => {}));
  return created(subscriptionResource(sub), `${deploymentPaths(context.env.MOUNT).api}/subscriptions/${sub.id}`);
};

const updateSubscriptionOperation = async (context: OperationContext, input: OperationInput) => {
  const sub = await getSubscription(context.env.DB, input.path.id);
  if (!sub) return failure('not-found', { error: "not found" });
  const body = (input.body as { inBlogroll?: boolean; title?: string | null; paused?: boolean; background?: boolean });
  const assignments: string[] = [], values: (string | number)[] = [];
  // A name of the owner's own stops the refresh; null hands it back to the source.
  if (typeof body.title === "string") { assignments.push("title = ?", "title_auto = 0"); values.push(body.title); }
  if (body.title === null) assignments.push("title_auto = 1", "last_index_sync_at = NULL");
  if (body.inBlogroll !== undefined) { assignments.push("in_blogroll = ?"); values.push(body.inBlogroll ? 1 : 0); }
  if (body.paused !== undefined) { assignments.push("status = ?"); values.push(body.paused ? "paused" : "active"); }
  if (body.background !== undefined) { assignments.push("background = ?"); values.push(body.background ? 1 : 0); }
  if (!assignments.length) return success(subscriptionResource(sub));
  const fresh = await context.env.DB.prepare(`UPDATE subscriptions SET ${assignments.join(", ")} WHERE id = ? RETURNING *`).bind(...values, sub.id).first<SubscriptionRow>();
  return fresh ? success(subscriptionResource(fresh)) : failure('not-found', { error: "subscription no longer exists" });
};

/** Poll every subscription that is not paused, in the background; answers at once with how many. */
const pollAllSubscriptionsOperation = async (context: OperationContext, input: OperationInput) => {
  const polling = (await listSubscriptions(context.env.DB)).filter((s) => s.status !== "paused").length;
  context.defer(pollAll(context.env.DB, platformFetchFor(context.env)).catch(() => {}));
  return success({ polling });
};

/** Force an index reconciliation right now, regardless of the periodic schedule. */
const resyncSubscriptionOperation = async (context: OperationContext, input: OperationInput) => {
  const sub = await getSubscription(context.env.DB, input.path.id);
  if (!sub) return failure('not-found', { error: "not found" });
  if (sub.kind !== "blyg") return failure('conflict', { error: "resync only applies to blyg subscriptions" });
  const result = await reconcileIndex(context.env.DB, sub, platformFetchFor(context.env));
  return success({ ok: result.ok, changed: result.changed });
};

const deleteSubscriptionOperation = async (context: OperationContext, input: OperationInput) => {
  const sub = await getSubscription(context.env.DB, input.path.id);
  if (!sub) return failure('not-found', { error: "not found" });
  await trashSubscription(context.env.DB, sub.id);
  return success({ ok: true });
};

// --- Hoppers + signals (task 10, §3.4/§4.2) ---

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "hopper"
  );
}

/** Slugify, then disambiguate against every other hopper's slug (`exceptId` lets a rename keep its own). */
async function uniqueSlug(db: D1Database, name: string, exceptId?: string): Promise<string> {
  const base = slugify(name);
  let slug = base;
  for (let i = 2; ; i++) {
    const clash = await getHopperBySlug(db, slug);
    if (!clash || clash.id === exceptId) return slug;
    slug = `${base}-${i}`;
  }
}

const createHopperOperation = async (context: OperationContext, input: OperationInput) => {
  const body = (input.body as { name: string });
  if (!body.name.trim()) return failure('invalid-input', { error: "name required" });
  const hopper = await createHopper(context.env.DB, body.name.trim(), await uniqueSlug(context.env.DB, body.name.trim()));
  return created(hopperResource(hopper), `${deploymentPaths(context.env.MOUNT).api}/hoppers/${hopper.id}`);
};

const updateHopperOperation = async (context: OperationContext, input: OperationInput) => {
  const hopper = await getHopper(context.env.DB, input.path.id);
  if (!hopper) return failure('not-found', { error: "not found" });
  const body = (input.body as { public?: boolean; name?: string; description?: string });
  // An empty description clears it; an absent one leaves it alone.
  const description = body.description === undefined ? undefined : body.description.trim() || null;

  // Compute the rename before freezing the public URL. Apply both in one SQL update.
  const slug = body.name === undefined || hopper.slug_frozen ? hopper.slug : await uniqueSlug(context.env.DB, body.name, hopper.id);
  const fresh = await context.env.DB.prepare("UPDATE hoppers SET name = COALESCE(?, name), slug = ?, public = COALESCE(?, public), slug_frozen = MAX(slug_frozen, ?), description = CASE WHEN ? THEN ? ELSE description END WHERE id = ? AND slug_frozen = ? AND slug IS ? RETURNING *")
    .bind(body.name ?? null, slug, body.public === undefined ? null : Number(body.public), Number(body.public === true), description === undefined ? 0 : 1, description ?? null, hopper.id, hopper.slug_frozen, hopper.slug).first<HopperRow>();
  return fresh ? success(hopperResource(fresh)) : failure('conflict', { error: "hopper changed while applying the patch; reload and try again" });
};

const deleteHopperOperation = async (context: OperationContext, input: OperationInput) => {
  const hopper = await getHopper(context.env.DB, input.path.id);
  if (!hopper) return failure('not-found', { error: "not found" });
  await deleteHopper(context.env.DB, hopper.id);
  return success({ ok: true });
};

const addHopperItemOperation = async (context: OperationContext, input: OperationInput) => {
  const hopper = await getHopper(context.env.DB, input.path.id);
  if (!hopper) return failure('not-found', { error: "hopper not found" });
  // One of the owner's own items: any that exists; the public page shows only published ones.
  if (input.path.sub === OWN_SUBSCRIPTION) {
    // A hidden item reaches here as an id no item has (operation-runner.ts), so it answers as an unknown one.
    if (!(await getItem(context.env.DB, input.path.remoteId))) return failure('not-found', { error: "item not found" });
    await addHopperItem(context.env.DB, hopper.id, OWN_SUBSCRIPTION, input.path.remoteId);
    return success({ ok: true });
  }
  const sub = await getSubscription(context.env.DB, input.path.sub);
  if (!sub) return failure('not-found', { error: "subscription not found" });
  await addHopperItem(context.env.DB, hopper.id, sub.id, input.path.remoteId);
  return success({ ok: true });
};

const removeHopperItemOperation = async (context: OperationContext, input: OperationInput) => {
  const hopper = await getHopper(context.env.DB, input.path.id);
  if (!hopper) return failure('not-found', { error: "hopper not found" });
  await removeHopperItem(context.env.DB, hopper.id, input.path.sub, input.path.remoteId);
  return success({ ok: true });
};

const setSignalOperation = async (context: OperationContext, input: OperationInput) => {
  const sub = await getSubscription(context.env.DB, input.path.sub);
  if (!sub) return failure('not-found', { error: "subscription not found" });
  const body = (input.body as { thumb: 1 | -1 });
  await setSignal(context.env.DB, sub.id, input.path.remoteId, body.thumb);
  return success({ ok: true });
};

const deleteSignalOperation = async (context: OperationContext, input: OperationInput) => {
  await deleteSignal(context.env.DB, input.path.sub, input.path.remoteId);
  return success({ ok: true });
};

// Read state (read-state.ts). An unknown subscription or item is 200 with
// `stored: false`, never 404: clients take a 404 here to mean the server
// keeps no read state, and turn sync off.
const markReadOperation = async (context: OperationContext, input: OperationInput) => {
  const sub = input.path.sub, remoteId = input.path.remoteId;
  if (sub.length > READ_ID_MAX || remoteId.length > READ_ID_MAX) return failure('invalid-input', { error: "id too long" });
  const { version, readAt } = (input.body as { version: number; readAt?: string });
  const result = await markRead(context.env.DB, sub, remoteId, version, readAt);
  return success({ ok: true, stored: result.stored, readVersion: result.read_version });
};

// The owner's choice of Background or Foreground for one reading entry
// (src/background.ts). Only an entry the reader can show may be placed: an own
// published, withdrawn or (to a caller who sees private) private item, or an
// item held under that subscription. A private item the caller cannot see is
// unknown (law 1).
const setReadingPlacementOperation = async (context: OperationContext, input: OperationInput) => {
  const { source, sub, id, placement } = input.body as { source: "own" | "imported"; sub?: string; id: string; placement: Placement | null };
  const db = context.env.DB;
  const held = source === "own"
    ? await db.prepare(`SELECT 1 FROM items WHERE id = ? AND status IN ('public', 'withdrawn'${seesPrivate(context.access) ? ", 'private'" : ''})`).bind(id).first()
    : sub ? await db.prepare("SELECT 1 FROM imported_items WHERE subscription_id = ? AND remote_id = ?").bind(sub, id).first() : null;
  if (!held) return failure('not-found', { error: source === "imported" && !sub ? "an imported entry needs its sub" : "no reading entry with that id" });
  const key = source === "own" ? "" : sub!;
  await setPlacement(db, source, key, id, placement, nowIso());
  return success({ source, sub: key, id, placement });
};

// The whole list is validated before anything is written, and the writes are
// one batch: one request, one transaction, one unit of the write budget.
const markReadBatchOperation = async (context: OperationContext, input: OperationInput) => {
  const { items: entries } = input.body as { items: { sub: string; remoteId: string; version: number; readAt?: string }[] };
  const items: ReadMark[] = entries.map(row => ({ sub: row.sub, remote_id: row.remoteId, version: row.version, read_at: row.readAt }));
  await markReadBatch(context.env.DB, items);
  return success({ ok: true, received: items.length });
};

// Clearing leaves a tombstone (unread_at) and always answers the same body:
// whether or not a row was held, nothing is read now. Idempotent, never 404.
const markUnreadOperation = async (context: OperationContext, input: OperationInput) => {
  const sub = input.path.sub, remoteId = input.path.remoteId;
  if (sub.length > READ_ID_MAX || remoteId.length > READ_ID_MAX) return failure('invalid-input', { error: "id too long" });
  await markUnread(context.env.DB, sub, remoteId);
  return success({ ok: true, stored: false as const, readVersion: null });
};

// Same validation and budget shape as the read batch.
const markUnreadBatchOperation = async (context: OperationContext, input: OperationInput) => {
  const { items: entries } = input.body as { items: { sub: string; remoteId: string }[] };
  const items: UnreadMark[] = entries.map(row => ({ sub: row.sub, remote_id: row.remoteId }));
  await markUnreadBatch(context.env.DB, items);
  return success({ ok: true, received: items.length });
};

const listSubscriptionTrashOperation = async (context: OperationContext) => success({
  items: (await listTrash(context.env.DB)).map((row) => ({
    id: row.id, kind: row.kind, origin: row.origin, feedUrl: row.feed_url, hopperFeedUrl: row.hopper_feed, title: row.title,
    trashedAt: row.trashed_at, purgeAfter: purgeAfter(row.trashed_at),
    kept: { hopperItems: row.hopper_items, signals: row.signals, readMarks: row.read_marks },
  })),
});

/** Restore from the trash and re-import, as a fresh subscribe's backfill does. */
const restoreSubscriptionOperation = async (context: OperationContext, input: OperationInput) => {
  const result = await restoreSubscription(context.env.DB, input.path.id);
  if (!result.ok) return failure(result.reason, { error: result.error });
  context.defer(pollSubscription(context.env.DB, result.subscription, platformFetchFor(context.env)).catch(() => {}));
  return success(subscriptionResource(result.subscription));
};

const purgeSubscriptionTrashOperation = async (context: OperationContext, input: OperationInput) =>
  (await purgeTrash(context.env.DB, input.path.id)) ? success({ ok: true }) : failure('not-found', { error: "not in the trash" });

export const importOperations = {
  listSubscriptionTrash: listSubscriptionTrashOperation,
  restoreSubscription: restoreSubscriptionOperation,
  purgeSubscriptionTrash: purgeSubscriptionTrashOperation,
  createSubscription: createSubscriptionOperation,
  updateSubscription: updateSubscriptionOperation,
  pollAllSubscriptions: pollAllSubscriptionsOperation,
  resyncSubscription: resyncSubscriptionOperation,
  deleteSubscription: deleteSubscriptionOperation,
  createHopper: createHopperOperation,
  updateHopper: updateHopperOperation,
  deleteHopper: deleteHopperOperation,
  addHopperItem: addHopperItemOperation,
  removeHopperItem: removeHopperItemOperation,
  setSignal: setSignalOperation,
  deleteSignal: deleteSignalOperation,
  setReadingPlacement: setReadingPlacementOperation,
  markRead: markReadOperation,
  markReadBatch: markReadBatchOperation,
  markUnread: markUnreadOperation,
  markUnreadBatch: markUnreadBatchOperation,
};
