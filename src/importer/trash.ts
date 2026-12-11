// Unsubscribe trash (ROADMAP row 182, migration 0070). Unsubscribing moves the
// subscription and the owner's own marks on its items (hopper memberships,
// thumbs, read state) into shadow tables for TRASH_DAYS, then runs the usual
// cascade, so nothing live refers to it and every reading query stays as it
// was. Restoring copies the marks back under the same subscription id and
// polls, which re-imports the items from the source; the marks then key them
// again. The copies are INSERT … SELECT on the server, so a blyg with thousands
// of read marks never sends them as one bound value.
import type { SubscriptionRow } from "../types.ts";
import { nowIso } from "../util.ts";
import { findHopperSubscription, findSubscription, getSubscription, subscriptionCascade } from "./store.ts";

export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface TrashRow {
  id: string;
  kind: "blyg" | "rss";
  origin: string;
  feed_url: string;
  hopper_feed: string | null;
  title: string;
  title_auto: number;
  status: string;
  in_blogroll: number;
  surface: string | null;
  background: number;
  created: string;
  trashed_at: string;
}

/** The trash, newest first, with how much of each source's marks it holds. */
export async function listTrash(db: D1Database): Promise<(TrashRow & { hopper_items: number; signals: number; read_marks: number })[]> {
  return (
    await db
      .prepare(`SELECT t.*,
        (SELECT COUNT(*) FROM trash_hopper_items h WHERE h.subscription_id = t.id) AS hopper_items,
        (SELECT COUNT(*) FROM trash_signals s WHERE s.subscription_id = t.id) AS signals,
        (SELECT COUNT(*) FROM trash_read_state r WHERE r.subscription_id = t.id AND r.read_version IS NOT NULL) AS read_marks
        FROM subscription_trash t ORDER BY t.trashed_at DESC, t.id`)
      .all<TrashRow & { hopper_items: number; signals: number; read_marks: number }>()
  ).results;
}

export async function getTrash(db: D1Database, id: string): Promise<TrashRow | null> {
  return db.prepare("SELECT * FROM subscription_trash WHERE id = ?").bind(id).first<TrashRow>();
}

/** The day the daily tick deletes a row trashed at `trashedAt`. */
export function purgeAfter(trashedAt: string): string {
  return new Date(Date.parse(trashedAt) + TRASH_DAYS * DAY_MS).toISOString();
}

const dropTrash = (db: D1Database, id: string) => [
  db.prepare("DELETE FROM trash_hopper_items WHERE subscription_id = ?").bind(id),
  db.prepare("DELETE FROM trash_signals WHERE subscription_id = ?").bind(id),
  db.prepare("DELETE FROM trash_read_state WHERE subscription_id = ?").bind(id),
  db.prepare("DELETE FROM subscription_trash WHERE id = ?").bind(id),
];

/** Unsubscribe: copy into the trash, then the cascade, in one batch. */
export async function trashSubscription(db: D1Database, id: string, now = nowIso()): Promise<void> {
  await db.batch([
    // A source trashed twice keeps only its latest copy.
    ...dropTrash(db, id),
    db.prepare(`INSERT INTO subscription_trash (id, kind, origin, feed_url, hopper_feed, title, title_auto, status, in_blogroll, surface, background, created, trashed_at)
      SELECT id, kind, origin, feed_url, hopper_feed, title, title_auto, status, in_blogroll, surface, background, created, ? FROM subscriptions WHERE id = ?`).bind(now, id),
    db.prepare("INSERT INTO trash_hopper_items (hopper_id, subscription_id, remote_id, added_at) SELECT hopper_id, subscription_id, remote_id, added_at FROM hopper_items WHERE subscription_id = ?").bind(id),
    db.prepare("INSERT INTO trash_signals (subscription_id, remote_id, thumb, at) SELECT subscription_id, remote_id, thumb, at FROM signals WHERE subscription_id = ?").bind(id),
    db.prepare("INSERT INTO trash_read_state (subscription_id, remote_id, read_version, updated, unread_at) SELECT subscription_id, remote_id, read_version, updated, unread_at FROM read_state WHERE subscription_id = ?").bind(id),
    ...subscriptionCascade(db, id),
  ]);
}

export type RestoreResult = { ok: true; subscription: SubscriptionRow } | { ok: false; reason: "not-found" | "conflict"; error: string };

/**
 * Bring a trashed subscription back under its own id, with its marks. The poll
 * state starts empty, so the next poll (the caller's) re-imports the archive.
 * A hopper deleted meanwhile takes its memberships with it. Refused while a
 * live subscription follows the same source.
 */
export async function restoreSubscription(db: D1Database, id: string, title?: string): Promise<RestoreResult> {
  const row = await getTrash(db, id);
  if (!row) return { ok: false, reason: "not-found", error: "not in the trash" };
  const live = row.hopper_feed ? await findHopperSubscription(db, row.origin, row.hopper_feed) : await findSubscription(db, row.origin, row.feed_url);
  if (live) return { ok: false, reason: "conflict", error: `already subscribed to ${live.title || live.origin}` };
  const named = title?.trim();
  await db.batch([
    db.prepare(`INSERT INTO subscriptions (id, kind, origin, feed_url, title, status, fail_count, in_blogroll, flags, created, title_auto, surface, hopper_feed, background)
      SELECT id, kind, origin, feed_url, COALESCE(?, title), CASE status WHEN 'paused' THEN 'paused' ELSE 'active' END, 0, in_blogroll, '[]', created,
        CASE WHEN ? IS NULL THEN title_auto ELSE 0 END, surface, hopper_feed, background
      FROM subscription_trash WHERE id = ?`).bind(named || null, named || null, id),
    db.prepare(`INSERT OR IGNORE INTO hopper_items (hopper_id, subscription_id, remote_id, added_at)
      SELECT t.hopper_id, t.subscription_id, t.remote_id, t.added_at FROM trash_hopper_items t
      WHERE t.subscription_id = ? AND EXISTS (SELECT 1 FROM hoppers h WHERE h.id = t.hopper_id)`).bind(id),
    db.prepare("INSERT OR IGNORE INTO signals (subscription_id, remote_id, thumb, at) SELECT subscription_id, remote_id, thumb, at FROM trash_signals WHERE subscription_id = ?").bind(id),
    db.prepare("INSERT OR IGNORE INTO read_state (subscription_id, remote_id, read_version, updated, unread_at) SELECT subscription_id, remote_id, read_version, updated, unread_at FROM trash_read_state WHERE subscription_id = ?").bind(id),
    ...dropTrash(db, id),
  ]);
  return { ok: true, subscription: (await getSubscription(db, id))! };
}

/** The trashed copy of this source, if any: subscribing again restores it. */
export async function trashedSource(db: D1Database, origin: string, feedUrl: string, hopperFeed?: string): Promise<TrashRow | null> {
  return hopperFeed
    ? db.prepare("SELECT * FROM subscription_trash WHERE origin = ? AND hopper_feed = ? ORDER BY trashed_at DESC LIMIT 1").bind(origin, hopperFeed).first<TrashRow>()
    : db.prepare("SELECT * FROM subscription_trash WHERE hopper_feed IS NULL AND (origin = ? OR feed_url = ? OR origin = ?) ORDER BY trashed_at DESC LIMIT 1").bind(origin, feedUrl, feedUrl).first<TrashRow>();
}

/** Delete one trashed subscription for good ("delete now"). False when it was not there. */
export async function purgeTrash(db: D1Database, id: string): Promise<boolean> {
  if (!(await getTrash(db, id))) return false;
  await db.batch(dropTrash(db, id));
  return true;
}

/** The daily tick: delete what has been in the trash longer than TRASH_DAYS. */
export async function purgeExpiredTrash(db: D1Database, now = Date.now()): Promise<string[]> {
  const cutoff = new Date(now - TRASH_DAYS * DAY_MS).toISOString();
  const ids = (await db.prepare("SELECT id FROM subscription_trash WHERE trashed_at < ? LIMIT 50").bind(cutoff).all<{ id: string }>()).results.map((r) => r.id);
  for (const id of ids) await db.batch(dropTrash(db, id));
  return ids;
}
