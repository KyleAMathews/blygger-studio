/** The editor's discard offer (ROADMAP row 51). The ⋯ menu and the action bar
 * both render `discardOffer`, and both run the one `runDiscard` it selects, so
 * this oracle checks the decision against an independent statement of when
 * each discard exists; the shared call is what makes the two surfaces agree.
 *
 * ```ts
 * discardOffer({ version: 0, … }) // → 'draft' ("discard draft")
 * discardOffer({ version: 3, isPublic: true, dirty or edited }) // → 'changes'
 * discardOffer({ version: 3, isPublic: false, … }) // → null: private or withdrawn
 * ```
 */
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { DISCARD_LABELS, discardOffer } from '../src/ui/discard-offer.ts';

type Status = 'draft' | 'public' | 'private' | 'withdrawn';
type State = { status: Status; version: number; dirty: boolean; edited: boolean };
const name = (s: State) => `${s.status}${s.dirty ? ' dirty' : ''}${s.edited ? ' edited' : ''}`;
// A draft is version 0; the others have published at least once.
const legal = fc.oneof(
  fc.record({ status: fc.constant<Status>('draft'), version: fc.constant(0), dirty: fc.boolean(), edited: fc.boolean() }),
  fc.record({ status: fc.constantFrom<Status>('public', 'private', 'withdrawn'), version: fc.integer({ min: 1, max: 9 }), dirty: fc.boolean(), edited: fc.boolean() }),
);
// Every status with every pair of change flags; versions vary in generated histories.
const corners: State[] = (['draft', 'public', 'private', 'withdrawn'] as const).flatMap((status) =>
  [false, true].flatMap((dirty) => [false, true].map((edited) => ({ status, version: status === 'draft' ? 0 : 2, dirty, edited }))));
const law = 'one discard offer';

oracleProperty({
  id: 'editor-discard-offer', owns: ['src/ui/discard-offer.ts#discardOffer', 'src/ui/discard-offer.ts#DISCARD_LABELS'],
  law: {
    statement: 'For every editor state, the action bar offers discard exactly when the ⋯ menu offers a discard, and runs the same action: a never-published draft offers "discard draft"; a public item whose working copy differs from its published version, saved or not, offers "discard changes"; nothing else offers a discard.',
    authority: 'Venkat (repository owner), session 96, 2026-12-07: adopted the law proposed on PR #224. The cases are the ⋯ menu conditions before the action-bar button existed (src/ui/authoring.tsx at ad0ed14).',
    limits: 'The decision and its labels. That both surfaces call it, and that the button and menu row render it, is structural in Editor and covered by e2e/parity.spec.ts; no browser lane.',
  },
  histories: {
    arbitrary: legal, runs: 100, fixedSeeds: [20261207],
    states: corners.map(name),
    constructed: corners.map((s) => ({ name: name(s), enters: [name(s)], build: () => s })),
  },
  model: (s: State) => {
    const offer = s.version === 0 ? 'draft' : s.status === 'public' && (s.dirty || s.edited) ? 'changes' : null;
    return { offer, label: offer === 'draft' ? 'discard draft' : offer === 'changes' ? 'discard changes' : null };
  },
  reached: (s: State) => [name(s)],
  driver: async (s: State, observe) => {
    const offer = discardOffer({ version: s.version, isPublic: s.status === 'public', dirty: s.dirty, edited: s.edited });
    observe('offer', { offer, label: offer ? DISCARD_LABELS[offer] : null });
  },
  check: (_s, trace, expected) => differs('offer', law, trace.map((o) => o.value), [expected]) ?? pass,
  calibrations: [
    { name: 'unsaved edits forgotten', law, history: { constructed: 'public edited' }, corrupt: (trace) => trace.map((o) => ({ ...o, value: { offer: null, label: null } })) },
    { name: 'private item offers changes', law, history: { constructed: 'private dirty edited' }, corrupt: (trace) => trace.map((o) => ({ ...o, value: { offer: 'changes', label: 'discard changes' } })) },
    { name: 'draft mislabelled', law, history: { constructed: 'draft' }, corrupt: (trace) => trace.map((o) => ({ ...o, value: { offer: 'draft', label: 'discard changes' } })) },
  ],
});
