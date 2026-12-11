// The editor's one discard offer (ROADMAP row 51; law adopted by Venkat,
// session 96): for every editor state, the action bar offers discard exactly
// when the ⋯ menu offers a discard, and runs the same action. Both read this
// one decision, so they cannot drift apart. Owned by
// test-oracles/discard-offer.oracle.test.ts.

/** `draft`: delete a never-published draft. `changes`: restore the published words. */
export type DiscardOffer = 'draft' | 'changes';

export const DISCARD_LABELS: Record<DiscardOffer, string> = { draft: 'discard draft', changes: 'discard changes' };

/**
 * What discarding would do in this state, or null when there is nothing to
 * discard: a draft never published (version 0) is discarded whole; a public
 * item whose working copy differs from its published version (saved `dirty`,
 * or unsaved edits) goes back to the published words. A private or withdrawn
 * item, or a clean public one, offers nothing.
 */
export function discardOffer(state: { version: number; isPublic: boolean; dirty: boolean; edited: boolean }): DiscardOffer | null {
  if (state.version === 0) return 'draft';
  return state.isPublic && (state.dirty || state.edited) ? 'changes' : null;
}
