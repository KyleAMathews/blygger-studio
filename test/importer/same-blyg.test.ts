// ROADMAP row 134: the same blyg under two addresses. Item ids are random, so
// one shared id between two blyg subscriptions means one blyg; hopper and RSS
// rows never count.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { archiveIds, flagSameBlygPairs, sameBlygAs, subscriptionHolding } from "../../src/importer/same-blyg.ts";
import { applyEffect, createSubscription, getSubscription } from "../../src/importer/store.ts";
import type { NormalizedItemDoc } from "../../src/importer/transition.ts";
import { indexBody, makeFixtureFetch } from "./fixtures.ts";

const at = "2026-12-07T00:00:00Z";
const doc = (id: string): NormalizedItemDoc => ({ id, kind: "fragment", version: 1, created: at, updated: at, content_md: "x", content_html: "<p>x</p>", content_hash: "h", author: null, media: [] });
const blyg = (host: string, title = host) => createSubscription(env.DB, { kind: "blyg", origin: `https://${host}/`, feedUrl: `https://${host}/feed.xml`, title });
const flags = async (id: string) => JSON.parse((await getSubscription(env.DB, id))!.flags) as { type: string; detail?: string }[];

describe("the same blyg under two addresses", () => {
  it("reads ids from the archive index, newest last, and nothing from a missing one", async () => {
    const { fetch } = makeFixtureFetch({
      "https://twin.workers.dev/items/index.json": { body: indexBody([{ id: "a", kind: "fragment", version: 1 }, { id: "b", kind: "fragment", version: 2 }]) },
    });
    expect(await archiveIds("https://twin.workers.dev/", null, fetch)).toEqual(["a", "b"]);
    expect(await archiveIds("https://twin.workers.dev/", null, fetch, 1)).toEqual(["b"]);
    expect(await archiveIds("https://nothing.example/", null, fetch)).toEqual([]);
  });

  it("finds the blyg subscription holding an id, and only a blyg's own rows", async () => {
    const held = await blyg("held.example", "Held");
    await applyEffect(env.DB, held.id, "shared-id", { type: "import", doc: doc("shared-id") }, at);
    const rss = await createSubscription(env.DB, { kind: "rss", origin: "https://rss.example/feed", feedUrl: "https://rss.example/feed", title: "R" });
    await applyEffect(env.DB, rss.id, "rss-id", { type: "import", doc: doc("rss-id") }, at);
    expect((await subscriptionHolding(env.DB, ["nope", "shared-id"]))?.id).toBe(held.id);
    expect(await subscriptionHolding(env.DB, ["rss-id"])).toBeNull();
    expect(await subscriptionHolding(env.DB, [])).toBeNull();
    // Past one bound-parameter chunk.
    expect((await subscriptionHolding(env.DB, [...Array.from({ length: 60 }, (_, i) => `x${i}`), "shared-id"]))?.id).toBe(held.id);
    expect(sameBlygAs(held)).toBe("the same blyg as Held (https://held.example/): its items have the same ids");
  });

  it("flags both of an existing pair once, and leaves distinct blygs alone", async () => {
    const custom = await blyg("pair.example", "Pair");
    const dev = await blyg("pair.workers.dev", "Pair");
    const other = await blyg("other.example", "Other");
    for (const sub of [custom, dev]) await applyEffect(env.DB, sub.id, "pair-item", { type: "import", doc: doc("pair-item") }, at);
    await applyEffect(env.DB, other.id, "other-item", { type: "import", doc: doc("other-item") }, at);
    const pairs = await flagSameBlygPairs(env.DB);
    expect(pairs).toContainEqual([custom.id, dev.id].sort() as [string, string]);
    expect(pairs.flat()).not.toContain(other.id);
    await flagSameBlygPairs(env.DB);
    expect(await flags(custom.id)).toEqual([expect.objectContaining({ type: "same-blyg", detail: sameBlygAs(dev) })]);
    expect(await flags(dev.id)).toEqual([expect.objectContaining({ type: "same-blyg", detail: sameBlygAs(custom) })]);
    expect(await flags(other.id)).toEqual([]);
  });
});
