// ROADMAP row 182: unsubscribing moves a subscription to a 30-day trash with
// the owner's marks; restoring (or subscribing again) brings them back under
// the same id; the daily tick deletes what is older.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { markRead } from "../../src/importer/read-state.ts";
import { addHopperItem, applyEffect, createHopper, createSubscription, deleteHopper, getSubscription, setSignal } from "../../src/importer/store.ts";
import { listTrash, purgeAfter, purgeExpiredTrash, purgeTrash, restoreSubscription, trashedSource, trashSubscription, TRASH_DAYS } from "../../src/importer/trash.ts";
import type { NormalizedItemDoc } from "../../src/importer/transition.ts";
import { apiJson, login } from "../helpers.ts";

const at = "2026-12-07T00:00:00Z";
const doc = (id: string): NormalizedItemDoc => ({ id, kind: "fragment", version: 1, created: at, updated: at, content_md: "x", content_html: "<p>x</p>", content_hash: "h", author: null, media: [] });
const count = async (table: string, sub: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE subscription_id = ?`).bind(sub).first<{ n: number }>())!.n;

async function followed(host: string) {
  const sub = await createSubscription(env.DB, { kind: "blyg", origin: `https://${host}/`, feedUrl: `https://${host}/feed.xml`, title: host });
  for (const r of ["r1", "r2"]) await applyEffect(env.DB, sub.id, r, { type: "import", doc: doc(r) }, at);
  const hopper = await createHopper(env.DB, `${host} picks`, null);
  await addHopperItem(env.DB, hopper.id, sub.id, "r1");
  await setSignal(env.DB, sub.id, "r1", 1);
  await markRead(env.DB, sub.id, "r2", 1);
  await env.DB.prepare("UPDATE subscriptions SET in_blogroll = 1, background = 1, title = 'Mine', title_auto = 0 WHERE id = ?").bind(sub.id).run();
  return { sub, hopper };
}

describe("unsubscribe trash", () => {
  it("keeps the marks, clears the live rows, and restores both under the same id", async () => {
    const { sub, hopper } = await followed("trash.example");
    await trashSubscription(env.DB, sub.id, "2026-12-07T01:00:00.000Z");
    expect(await getSubscription(env.DB, sub.id)).toBeNull();
    for (const table of ["imported_items", "hopper_items", "signals", "read_state"]) expect(await count(table, sub.id), table).toBe(0);
    const [row] = (await listTrash(env.DB)).filter((t) => t.id === sub.id);
    expect(row).toMatchObject({ title: "Mine", hopper_items: 1, signals: 1, read_marks: 1, trashed_at: "2026-12-07T01:00:00.000Z" });
    expect(purgeAfter(row.trashed_at)).toBe("2027-01-06T01:00:00.000Z");

    const restored = await restoreSubscription(env.DB, sub.id);
    expect(restored).toMatchObject({ ok: true, subscription: { id: sub.id, title: "Mine", title_auto: 0, in_blogroll: 1, background: 1, status: "active", last_poll_at: null } });
    expect(await env.DB.prepare("SELECT hopper_id FROM hopper_items WHERE subscription_id = ?").bind(sub.id).first()).toEqual({ hopper_id: hopper.id });
    expect(await env.DB.prepare("SELECT thumb FROM signals WHERE subscription_id = ?").bind(sub.id).first()).toEqual({ thumb: 1 });
    expect(await env.DB.prepare("SELECT read_version FROM read_state WHERE subscription_id = ? AND remote_id = 'r2'").bind(sub.id).first()).toEqual({ read_version: 1 });
    expect((await listTrash(env.DB)).map((t) => t.id)).not.toContain(sub.id);
    for (const table of ["trash_hopper_items", "trash_signals", "trash_read_state"]) expect(await count(table, sub.id), table).toBe(0);
  });

  it("drops memberships of a hopper deleted meanwhile, and refuses while the source is followed again", async () => {
    const { sub, hopper } = await followed("gone-hopper.example");
    await trashSubscription(env.DB, sub.id);
    await deleteHopper(env.DB, hopper.id);
    const twin = await createSubscription(env.DB, { kind: "blyg", origin: "https://gone-hopper.example/", feedUrl: "https://gone-hopper.example/feed.xml", title: "again" });
    expect(await restoreSubscription(env.DB, sub.id)).toMatchObject({ ok: false, reason: "conflict" });
    await env.DB.prepare("DELETE FROM subscriptions WHERE id = ?").bind(twin.id).run();
    expect(await restoreSubscription(env.DB, sub.id)).toMatchObject({ ok: true });
    expect(await count("hopper_items", sub.id)).toBe(0);
    expect(await restoreSubscription(env.DB, sub.id)).toMatchObject({ ok: false, reason: "not-found" });
  });

  it("finds the trashed copy of a source by origin or feed, and deletes now or after 30 days", async () => {
    const { sub: old } = await followed("old.example");
    const { sub: fresh } = await followed("fresh.example");
    const now = Date.parse("2026-12-07T00:00:00Z");
    await trashSubscription(env.DB, old.id, new Date(now - (TRASH_DAYS + 1) * 86_400_000).toISOString());
    await trashSubscription(env.DB, fresh.id, new Date(now - 86_400_000).toISOString());
    expect((await trashedSource(env.DB, "https://fresh.example/", "https://other/feed"))?.id).toBe(fresh.id);
    expect((await trashedSource(env.DB, "https://other/", "https://fresh.example/feed.xml"))?.id).toBe(fresh.id);
    expect(await purgeExpiredTrash(env.DB, now)).toContain(old.id);
    expect(await count("trash_signals", old.id)).toBe(0);
    expect((await listTrash(env.DB)).map((t) => t.id)).toContain(fresh.id);
    expect(await purgeTrash(env.DB, fresh.id)).toBe(true);
    expect(await purgeTrash(env.DB, fresh.id)).toBe(false);
    expect(await count("trash_read_state", fresh.id)).toBe(0);
  });

  it("is what DELETE /subscriptions/{id} does, and the trash routes list, restore and delete", async () => {
    const cookie = await login();
    const { sub } = await followed("route.example");
    expect((await apiJson(cookie, "DELETE", `/blyg/api/subscriptions/${sub.id}`)).status).toBe(200);
    const listed = await apiJson(cookie, "GET", "/blyg/api/subscription-trash");
    expect(listed.json.items.find((t: { id: string }) => t.id === sub.id)).toMatchObject({ title: "Mine", kept: { hopperItems: 1, signals: 1, readMarks: 1 } });
    expect((await apiJson(cookie, "POST", `/blyg/api/subscription-trash/${sub.id}/restore`)).json).toMatchObject({ id: sub.id, title: "Mine" });
    expect((await apiJson(cookie, "DELETE", `/blyg/api/subscriptions/${sub.id}`)).status).toBe(200);
    expect((await apiJson(cookie, "DELETE", `/blyg/api/subscription-trash/${sub.id}`)).status).toBe(200);
    expect((await apiJson(cookie, "POST", `/blyg/api/subscription-trash/${sub.id}/restore`)).status).toBe(404);
  });
});
