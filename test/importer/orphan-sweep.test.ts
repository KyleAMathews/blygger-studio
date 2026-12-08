// ROADMAP row 147 (studio#171): the daily sweep removes imported rows whose
// subscription is gone, and nothing else: the owner's own items in hoppers use
// a sentinel subscription that has no row, and live subscriptions keep theirs.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { addHopperItem, applyEffect, createHopper, createSubscription, OWN_SUBSCRIPTION, sweepOrphanedImports } from '../../src/importer/store.ts';
import type { NormalizedItemDoc } from '../../src/importer/transition.ts';

const at = '2026-12-07T00:00:00Z';
const doc = (id: string): NormalizedItemDoc => ({ id, kind: 'fragment', version: 1, created: at, updated: at, content_md: 'x', content_html: '<p>x</p>', content_hash: 'h', author: null, media: [] });
const count = async (table: string, sub: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE subscription_id = ?`).bind(sub).first<{ n: number }>())!.n;

describe('orphan sweep', () => {
  it('removes rows of a deleted subscription and keeps live and own rows', async () => {
    const live = await createSubscription(env.DB, { kind: 'blyg', origin: 'https://live.example/', feedUrl: 'https://live.example/feed.xml', title: 'Live' });
    const dead = await createSubscription(env.DB, { kind: 'blyg', origin: 'https://dead.example/', feedUrl: 'https://dead.example/feed.xml', title: 'Dead' });
    for (const sub of [live.id, dead.id]) await applyEffect(env.DB, sub, 'r1', { type: 'import', doc: doc('r1') }, at);
    const hopper = await createHopper(env.DB, 'Keep', null);
    await addHopperItem(env.DB, hopper.id, dead.id, 'r1');
    await addHopperItem(env.DB, hopper.id, live.id, 'r1');
    await addHopperItem(env.DB, hopper.id, OWN_SUBSCRIPTION, 'my-item');
    // What older builds left behind: the subscription row gone, its imports kept.
    await env.DB.prepare('DELETE FROM subscriptions WHERE id = ?').bind(dead.id).run();

    expect(await sweepOrphanedImports(env.DB)).toEqual([dead.id]);
    expect(await count('imported_items', dead.id)).toBe(0);
    expect(await count('hopper_items', dead.id)).toBe(0);
    expect(await count('imported_items', live.id)).toBe(1);
    expect(await count('hopper_items', live.id)).toBe(1);
    expect(await count('hopper_items', OWN_SUBSCRIPTION)).toBe(1);
    expect(await sweepOrphanedImports(env.DB)).toEqual([]);
  });

  it('works through a backlog a few ids per tick', async () => {
    for (const n of [1, 2, 3]) await applyEffect(env.DB, `gone-${n}`, 'r', { type: 'import', doc: doc('r') }, at);
    expect(await sweepOrphanedImports(env.DB, 2)).toHaveLength(2);
    expect(await sweepOrphanedImports(env.DB, 2)).toHaveLength(1);
  });
});
