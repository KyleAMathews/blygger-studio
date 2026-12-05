/** Independent ordered-list model for the shelf. The plan contains only fixture
 * facts and commands. It never contains expected answers or production values.
 * Scope names and the ceiling are copied from the contract, not its helpers.
 */
export type ShelfItem = 'public' | 'draft' | 'private' | 'tainted draft' | 'tainted public' | 'withdrawn' | 'unknown' | 'imported' | 'other origin' | 'retained tombstone' | 'missing imported' | 'unretained tombstone' | 'missing subscription';
export type ShelfCaller = 'owner' | 'reader' | 'manager' | 'private reader' | 'private manager';
export type ShelfPlan = {
  caller: ShelfCaller;
  items: ShelfItem[];
  stored: number[];
  given: number[];
  remoteIds?: (number | string)[];
  initialRevision?: number;
  withoutRead?: true;
  // Subscription existence is independent of a retained imported row.
  missingSubscription?: true;
  pollAfterUnsubscribe?: true;
  combinedAdapter?: true;
  privacyPair?: 'letters' | 'markup' | 'length' | 'equal';
  privacyItem?: number;
  competing?: { caller: ShelfCaller; given: number[]; winner: 0 | 1 };
  revalidate?: { event: 'private' | 'tainted draft' | 'withdraw' | 'restore' | 'import unavailable' | 'import return' | 'unsubscribe' | 'noop save' | 'unchanged'; warmCaller?: ShelfCaller };
  restore?: { item: number; when: 'before replacement' | 'after replacement' };
  // Physical fixture representation only; both zero forms have one logical state.
  missingRevisionRow?: true;
  stale: boolean | 'future';
  change: null | { item: number; to: 'private' | 'tainted draft'; when: 'before request' | 'after shelf read' | 'before write'; via?: 'publish route'; copyFrom?: number };
};
export const shelfCeiling = 1000;
export const seesNotebook = (caller: ShelfCaller) => caller === 'owner' || caller === 'private reader' || caller === 'private manager';
export const managesShelf = (caller: ShelfCaller) => caller === 'owner' || caller === 'manager' || caller === 'private manager';
export const hiddenShelfItem = (item: ShelfItem) => item === 'private' || item === 'tainted draft';
export const unresolvedShelfItems: ShelfItem[] = ['withdrawn', 'unknown', 'missing imported', 'unretained tombstone', 'missing subscription'];
const resolves = (item: ShelfItem) => !unresolvedShelfItems.includes(item);
export const shelfLabel = (index: number) => `item-${index}`;
export const scopesFor = (caller: ShelfCaller, withoutRead = false): string[] => [
  ...(!withoutRead ? ['owner:read'] : []),
  ...(caller === 'manager' || caller === 'private manager' ? ['owner:manage'] : []),
  ...(caller === 'private reader' || caller === 'private manager' ? ['owner:private'] : []),
];

export type ShelfView = { status: number; entries: string[] | null; revision: number; protectedMentions: string[]; workingCopies: string[]; entryShape: string[] };
export type ShelfReply = {
  status: number;
  code: string | null;
  conflictMessage: string | null;
  entries: string[] | null;
  current: string[] | null;
  revision: number | null;
  protectedMentions: string[];
  workingCopies: string[];
  entryShape: string[];
};
export type ShelfOrder = 'save first' | 'private change first';
export const shelfConflictMessage = 'shelf revision conflict; reload and try again';
export type ShelfExpected = { before: ShelfView; reply: ShelfReply; after: ShelfView; read: ShelfView; retry: ShelfReply; saveBack: ShelfReply; savedBack: ShelfView; restored?: ShelfView; afterReplay: ShelfView; readableCopies: { read: string[]; reply: string[]; retry: string[] } };
export const shelfExpectedRevision = (plan: ShelfPlan) => plan.stale === 'future' ? (plan.initialRevision ?? 1) + 1 : plan.stale ? (plan.initialRevision === 0 ? 1 : 0) : plan.initialRevision ?? 1;

// A hidden member at original ordinal p, with h hidden members before it, can
// have at most n+h preceding entries after a caller supplies n visible ones.
// Reserve those ranks, then fill the other ranks from the caller's list. This
// states the ordered-list rule without replaying production's shift/while loop.
function interleave(stored: number[], given: number[], items: ShelfItem[]): number[] {
  const anchors = stored.flatMap((item, position) => hiddenShelfItem(items[item]) ? [{ item, position }] : []);
  const ranks = new Map(anchors.map(({ item, position }, preceding) => [Math.min(position, given.length + preceding), item]));
  return Array.from({ length: anchors.length + given.length }, (_, rank) => {
    const anchor = ranks.get(rank);
    if (anchor !== undefined) return anchor;
    const preceding = [...ranks.keys()].filter(value => value < rank).length;
    return given[rank - preceding];
  });
}

/** Law 8: replace the caller's portion, retaining hidden members as anchors.
 * An overlapping save and private change may take either complete order. The
 * order selects visibility for BOTH the reply and the membership transition;
 * it never chooses an answer independently at each checkpoint.
 */
export function shelfModel(plan: ShelfPlan, order: ShelfOrder = 'private change first'): ShelfExpected {
  const initialRevision = plan.initialRevision ?? 1;
  const restore = (states: ShelfItem[]) => states.map((item, index) => plan.restore?.item === index ? (item === 'withdrawn' ? 'public' : 'imported') : item);
  const beforeSave = plan.restore?.when === 'before replacement' ? restore(plan.items) : plan.items;
  const finalItems = beforeSave.map((item, index) => plan.change?.item === index ? plan.change.to : item);
  const overlapping = plan.change !== null && plan.change.when !== 'before request';
  const items = overlapping && order === 'save first' ? beforeSave : finalItems;
  const resolving = (index: number, states: ShelfItem[]) => resolves(states[index]) && !(plan.missingSubscription && (states[index] === 'imported' || states[index] === 'retained tombstone'));
  const initial = plan.stored.filter(index => resolving(index, plan.items));
  const existing = plan.stored.filter(index => resolving(index, items));
  const visible = (entries: number[], states = items) => entries.filter(index => seesNotebook(plan.caller) || !hiddenShelfItem(states[index]));
  // A newly private identity may occur in a save-first reply. Its mentions
  // must agree with that SAME order's stored list, not be discarded as a flag.
  const mentions = (entries: number[]) => seesNotebook(plan.caller) ? [] : entries.filter(index => hiddenShelfItem(plan.items[index]) || hiddenShelfItem(finalItems[index])).map(shelfLabel).sort();
  const ownerView = (entries: number[], revision: number): ShelfView => ({ status: 200, entries: entries.map(shelfLabel), revision, protectedMentions: [], workingCopies: [], entryShape: [] });
  const before = ownerView(initial, initialRevision);
  const readEntries = visible(initial, plan.items);
  const read: ShelfView = plan.withoutRead && plan.caller !== 'owner'
    ? { status: 403, entries: null, revision: -1, protectedMentions: [], workingCopies: [], entryShape: [] }
    : { status: 200, entries: readEntries.map(shelfLabel), revision: initialRevision, protectedMentions: mentions(readEntries), workingCopies: [], entryShape: [] };
  const status = !managesShelf(plan.caller) ? 403 : plan.given.length > shelfCeiling ? 400 : plan.stale ? 409 : 200;
  const given = [...new Set(plan.given)].filter(index => resolving(index, items) && (seesNotebook(plan.caller) || !hiddenShelfItem(items[index])));
  const replacement = seesNotebook(plan.caller) ? given : interleave(existing, given, items);
  const afterItems = status === 200 ? replacement.slice(0, shelfCeiling) : existing;
  const revision = initialRevision + Number(status === 200);
  const returned = visible(afterItems).map(shelfLabel);
  // Refusal retains dormant membership. Success replaces it, so a later
  // resolution return cannot resurrect an entry that the PUT dropped.
  const membership = status === 200 ? afterItems : plan.stored;
  const laterKinds = plan.restore?.when === 'after replacement' ? restore(finalItems) : finalItems;
  const laterItems = membership.filter(index => resolving(index, laterKinds));
  const after = ownerView(afterItems, revision);
  const restored = plan.restore ? plan.restore.when === 'before replacement'
    ? ownerView(plan.stored.filter(index => resolving(index, beforeSave)), initialRevision)
    : ownerView(laterItems, revision) : undefined;
  // Outer Shelf metadata is open. Visible text may occur there; text that is
  // confidential at this observation may not. The allowed set follows the
  // SAME serial order as membership/receipt, never the final status alone.
  const readableCopies = (states: ShelfItem[]) => states.flatMap((item, index) => {
    const publicText = item !== 'draft' && item !== 'private' && item !== 'tainted draft' && item !== 'tainted public';
    const allowed = plan.withoutRead ? publicText : seesNotebook(plan.caller) || (!hiddenShelfItem(item) && item !== 'tainted public');
    return allowed ? [shelfLabel(index)] : [];
  });
  return {
    before, read,
    reply: {
      status, code: status === 403 ? 'forbidden' : status === 400 ? 'invalid-input' : status === 409 ? 'revision-conflict' : null,
      conflictMessage: status === 409 ? shelfConflictMessage : null,
      entries: status === 200 ? returned : null,
      current: status === 409 ? returned : null,
      revision: status === 200 || status === 409 ? revision : null,
      protectedMentions: status === 200 || status === 409 ? mentions(visible(afterItems)) : [],
      workingCopies: [],
      entryShape: [],
    },
    after, restored, afterReplay: plan.restore?.when === 'after replacement' ? restored! : after,
    readableCopies: { read: plan.withoutRead ? [] : readableCopies(plan.items), reply: readableCopies(items), retry: readableCopies(laterKinds) },
    // Replaying the original condition after success must now be stale.
    retry: {
      status: status === 200 ? 409 : status,
      code: status === 403 ? 'forbidden' : status === 400 ? 'invalid-input' : 'revision-conflict',
      conflictMessage: status === 200 || status === 409 ? shelfConflictMessage : null,
      entries: null,
      current: status === 200 || status === 409 ? visible(laterItems, laterKinds).map(shelfLabel) : null,
      revision: status === 200 || status === 409 ? revision : null,
      protectedMentions: status === 200 || status === 409 ? mentions(visible(laterItems, laterKinds)) : [],
      workingCopies: [],
      entryShape: [],
    },
    saveBack: { status: 200, code: null, conflictMessage: null, entries: laterItems.map(shelfLabel), current: null, revision: revision + 1, protectedMentions: [], workingCopies: [], entryShape: [] },
    savedBack: ownerView(laterItems, revision + 1),
  };
}

// Conditional revision composes the same replacement law twice. The loser
// sees the winner's full owner membership, never its filtered receipt.
export function competingShelfModels(plan: ShelfPlan) {
  const competitor = { ...plan, caller: plan.competing!.caller, given: plan.competing!.given };
  const writers = [plan, competitor];
  const winning = writers[plan.competing!.winner], losing = writers[1 - plan.competing!.winner];
  const winner = shelfModel(winning);
  const stored = winner.after.entries!.map(label => Number(label.slice(5)));
  const continuation = { ...losing, stored, initialRevision: winner.after.revision };
  return { writers, winner, loser: shelfModel({ ...continuation, stale: true }), next: shelfModel({ ...continuation, stale: false }) };
}

// Validators name representations, not change counters. A visibility change
// can alter a restricted read while leaving the owner's representation equal.
export function cachedShelfModels(plan: ShelfPlan) {
  const event = plan.revalidate!.event;
  const items = plan.items.map((item, index): ShelfItem => index !== 0 ? item : event === 'private' || event === 'tainted draft' ? event : event === 'withdraw' ? 'withdrawn' : event === 'restore' ? 'public' : event === 'import unavailable' ? 'unretained tombstone' : event === 'import return' ? 'imported' : item);
  const current = { ...plan, items, initialRevision: (plan.initialRevision ?? 1) + Number(event === 'noop save'), ...(event === 'unsubscribe' ? { missingSubscription: true as const } : {}) };
  return { warm: shelfModel({ ...plan, caller: plan.revalidate!.warmCaller ?? plan.caller, withoutRead: undefined }).read, current: shelfModel(current).read, readableCopies: shelfModel(current).readableCopies.read };
}

// Role names distinguish manage/private. Delegated read authority varies
// separately below; route admission alone is not a successful write witness.
const callers: ShelfCaller[] = ['owner', 'reader', 'manager', 'private reader', 'private manager'];
const members: ShelfItem[] = ['public', 'draft', 'private', 'tainted draft', 'tainted public', 'imported', 'retained tombstone'];
export const shelfPlans: ShelfPlan[] = callers.flatMap(caller => members.flatMap(member =>
  [[0, 1], [1, 0]].flatMap(stored => [[1, 0, 1], [1], [], [2, 1, 0, 1]].map(given => ({ caller, items: [member, 'public', 'private'], stored, given, stale: false, change: null } as ShelfPlan)))));
// Retain separated/trailing anchors and references whose remote IDs collide
// across origins. These are semantic dimensions, not additional case branches.
for (const caller of callers) {
  for (const given of [[], [2], [2, 2, 1], [4, 2, 1, 4]]) shelfPlans.push({ caller, items: ['private', 'draft', 'public', 'tainted draft', 'public'], stored: [0, 1, 2, 3], given, stale: false, change: null });
  for (const own of ['public', 'private', 'tainted draft'] as ShelfItem[]) shelfPlans.push({ caller, items: [own, 'imported', 'other origin'], remoteIds: [0, 0, 0], stored: [0, 1, 2], given: [2, 0, 1, 2], stale: false, change: null });
}
for (const caller of ['owner', 'private manager'] as ShelfCaller[]) {
  for (const member of ['public', 'private', 'tainted draft'] as ShelfItem[]) shelfPlans.push({ caller, items: [member, 'public', 'private'], stored: [0, 1], given: [0, 1], stale: false, change: null });
}
// Stale responses must filter the current list as well as successful responses.
shelfPlans.push(...callers.flatMap(caller => (['public', 'private', 'tainted draft'] as ShelfItem[]).map(member => ({
  caller, items: [member, 'public', 'private'], stored: [0, 1], given: [1], stale: true, change: null,
} as ShelfPlan))));
// The old read-then-private-then-write regression remains, now under the same
// independent model as all the other histories.
shelfPlans.push({ caller: 'manager', items: ['draft', 'public', 'private'], stored: [0, 1], given: [1, 0], stale: false, change: { item: 0, to: 'private', when: 'before request' } });
shelfPlans.push({ caller: 'manager', items: ['draft', 'public', 'private'], stored: [0, 1], given: [1, 0], stale: false, change: { item: 0, to: 'private', when: 'before request', via: 'publish route' } });
for (const caller of ['owner', 'manager', 'private manager'] as ShelfCaller[]) {
  const items: ShelfItem[] = Array.from({ length: shelfCeiling + 2 }, (_, index) => index === 0 ? 'private' : index === 1 ? 'tainted draft' : 'public');
  shelfPlans.push({ caller, items, stored: Array.from({ length: shelfCeiling }, (_, index) => index), given: Array.from({ length: shelfCeiling }, (_, index) => shelfCeiling + 1 - index), stale: false, change: null });
}
shelfPlans.push({ caller: 'owner', items: Array.from({ length: shelfCeiling + 1 }, () => 'public'), stored: [0, 1], given: Array.from({ length: shelfCeiling + 1 }, (_, index) => index), stale: false, change: null });

// A present zero row (the migration's initial state) and no revision row both
// read as logical revision 0. A written empty shelf at revision 1 has the same
// membership but a different next receipt. All use replay and owner save-back.
for (const caller of callers) {
  for (const initialRevision of [0, 1] as const) {
    for (const given of [[], [1, 0, 1]]) shelfPlans.push({ caller, items: ['private', 'public', 'draft'], stored: [], given, initialRevision, stale: false, change: null });
  }
  for (const given of [[], [1, 0, 1]]) shelfPlans.push({ caller, items: ['private', 'public', 'draft'], stored: [], given, initialRevision: 0, stale: true, change: null });
}
// Pair every present-zero history with its missing-row fallback. Row presence
// changes setup, never the independent prediction of a public result.
shelfPlans.push(...shelfPlans.filter(plan => plan.initialRevision === 0).map(plan => ({ ...plan, missingRevisionRow: true as const })));

// Quietly dropped references take no visible slot before hidden ranks are
// assigned. A bad prefix can expose the difference; a bad tail is its neighbor.
for (const caller of callers) {
  for (const unresolved of unresolvedShelfItems) {
    for (const stored of [[0, 1], [1, 0], [0, 1, 3]]) {
      for (const given of [[2, 0], [0, 2], [2, 2, 0, 3]]) shelfPlans.push({ caller, items: ['public', 'private', unresolved, 'draft'], stored, given, stale: false, change: null });
    }
  }
}
// The limit applies to the submitted list, before deduplication: the same
// single identity is valid at 1,000 repetitions and invalid at 1,001.
for (const caller of ['owner', 'manager'] as ShelfCaller[]) {
  for (const count of [shelfCeiling, shelfCeiling + 1]) shelfPlans.push({ caller, items: ['public', 'private'], stored: [0, 1], given: Array.from({ length: count }, () => 0), stale: false, change: null });
}

// Several distinct posts can share one subscription. Tuple identity, repeats
// and the hidden rank must remain independent of that shared origin.
for (const caller of callers) {
  for (const neighbor of ['imported', 'retained tombstone'] as ShelfItem[]) {
    for (const given of [[2, 1, 2], [1, 2, 1], []]) shelfPlans.push({ caller, items: ['private', 'imported', neighbor, 'public'], remoteIds: [0, 1, 2, 3], stored: [1, 0, 2], given, stale: false, change: null });
  }
}
// A dormant row keeps its place until PUT. Returning before that command
// restores its rank; returning after success cannot resurrect purged membership.
for (const caller of callers) {
  for (const dormant of ['withdrawn', 'unretained tombstone'] as ShelfItem[]) {
    for (const stored of [[2, 0, 1], [0, 2, 1], [0, 1, 2]]) {
      for (const when of [null, 'before replacement', 'after replacement'] as const) shelfPlans.push({ caller, items: ['public', 'private', dormant, 'public'], remoteIds: [0, 1, 2, 3], stored, given: [3, 0], stale: false, change: null, ...(when ? { restore: { item: 2, when } } : {}) });
    }
  }
  for (const stale of [false, true, 'future'] as const) shelfPlans.push({ caller, items: ['private', 'public', 'draft'], stored: [0, 1], given: [2, 1, 2], initialRevision: 7, stale, change: null });
}
// Storage refusal must retain dormant membership too, not only guard-level
// permission refusal. A return after stale PUT distinguishes that state.
shelfPlans.push(...shelfPlans.filter(plan => plan.restore?.when === 'after replacement' && managesShelf(plan.caller)).flatMap(plan => [true, 'future'].map(stale => ({ ...plan, stale: stale as true | 'future' }))));
for (const caller of ['reader', 'manager', 'private reader', 'private manager'] as ShelfCaller[]) {
  for (const workingCopy of ['draft', 'tainted draft'] as ShelfItem[]) {
    for (const stale of [false, true]) shelfPlans.push({ caller, items: ['private', 'public', workingCopy], stored: [0, 1, 2], given: [1], withoutRead: true, stale, change: null });
  }
}
// A full physical shelf can contain dormant rows. Normalization precedes
// rank allocation; ten retained anchors still count toward merged overflow.
for (const caller of ['owner', 'manager', 'private manager'] as ShelfCaller[]) {
  for (const dormant of ['withdrawn', 'unretained tombstone'] as ShelfItem[]) {
    const items: ShelfItem[] = Array.from({ length: 2000 }, (_, index) => index === 0 ? dormant : index === 999 || (index > 0 && index < 1000 && index % 100 === 0) ? 'private' : 'public');
    shelfPlans.push({ caller, items, remoteIds: items.map((_, index) => index), stored: Array.from({ length: 1000 }, (_, index) => index), given: [0, 0, ...Array.from({ length: 998 }, (_, index) => 1000 + index)], stale: false, change: null });
  }
}
// A retained import row does not establish a subscription. The real poll
// continuation may recreate a row after unsubscribe; either producer outcome
// must leave the deleted subscription ineligible for a shelf replacement.
for (const caller of callers) {
  for (const held of ['imported', 'retained tombstone'] as ShelfItem[]) {
    for (const stored of [[0, 1], [2, 0, 1]]) shelfPlans.push({ caller, items: ['public', 'private', held], stored, given: [2, 0], missingSubscription: true, stale: false, change: null });
  }
}
export const shelfPollRemoteId = 'l0-ba74da82a9fe27a62b0b0855bacebcfb'; // Fixture origin + NUL + RSS guid, SHA-256 prefix.
for (const caller of ['owner', 'manager', 'private manager'] as ShelfCaller[]) shelfPlans.push({ caller, items: ['public', 'private', 'imported'], remoteIds: [0, 1, shelfPollRemoteId], stored: [0, 1], given: [2, 0], missingSubscription: true, pollAfterUnsubscribe: true, stale: false, change: null });

// Vary only confidential bytes in a paired world. Visible text and public
// snapshots stay fixed; excerpts and encodings need not contain a full token.
for (const privacyPair of ['letters', 'markup', 'length'] as const) {
  for (const caller of ['reader', 'manager'] as ShelfCaller[]) {
    for (const secret of ['private', 'tainted draft', 'tainted public'] as ShelfItem[]) shelfPlans.push({ caller, items: [secret, 'public', 'private'], stored: [0, 1], given: [1], stale: false, change: null, privacyPair });
  }
  for (const caller of ['manager', 'private manager'] as ShelfCaller[]) shelfPlans.push({ caller, items: ['draft', 'public', 'private'], stored: [0, 1], given: [1], withoutRead: true, stale: false, change: null, privacyPair });
}
for (const [caller, competitor] of [['manager', 'owner'], ['owner', 'manager'], ['manager', 'private manager'], ['manager', 'manager']] as Array<[ShelfCaller, ShelfCaller]>) {
  for (const winner of [0, 1] as const) for (const revision of ['zero', 'missing zero', 'later'] as const) for (const listForm of ['primary empty', 'contender empty', 'both nonempty'] as const) shelfPlans.push({ caller, items: ['public', 'private', 'public'], stored: revision === 'later' ? [0, 1] : [], given: listForm === 'primary empty' ? [] : [2, 0, 2], stale: false, change: null, initialRevision: revision === 'later' ? 7 : 0, ...(revision === 'missing zero' ? { missingRevisionRow: true as const } : {}), competing: { caller: competitor, given: listForm === 'contender empty' ? [] : [0, 2, 2], winner } });
}
for (const caller of callers) {
  for (const event of ['private', 'tainted draft', 'withdraw', 'restore', 'import unavailable', 'import return', 'unsubscribe', 'noop save', 'unchanged'] as const) {
    const first: ShelfItem = event === 'restore' ? 'withdrawn' : event === 'withdraw' ? 'public' : event === 'import unavailable' || event === 'unsubscribe' ? 'imported' : event === 'import return' ? 'unretained tombstone' : 'draft';
    shelfPlans.push({ caller, items: [first, 'public', 'private'], remoteIds: [0, 1, 2], stored: [0, 1, 2], given: [], stale: false, change: null, revalidate: { event } });
  }
}
for (const [warmCaller, caller] of [['owner', 'reader'], ['reader', 'owner'], ['reader', 'manager'], ['manager', 'reader']] as Array<[ShelfCaller, ShelfCaller]>) shelfPlans.push({ caller, items: ['private', 'public', 'private'], stored: [0, 1], given: [], stale: false, change: null, revalidate: { event: 'unchanged', warmCaller } });

shelfPlans.push(...shelfPlans.filter(plan => plan.privacyPair).map(plan => ({ ...plan, privacyItem: 0 })));
for (const caller of ['reader', 'manager'] as ShelfCaller[]) shelfPlans.push({ caller, items: ['private', 'public', 'private'], stored: [0, 1], given: [1], stale: false, change: null, privacyPair: 'equal', privacyItem: 2 });
for (const [warmCaller, caller] of [['private reader', 'reader'], ['reader', 'private manager'], ['private manager', 'manager'], ['owner', 'private manager']] as Array<[ShelfCaller, ShelfCaller]>) shelfPlans.push({ caller, items: ['private', 'public', 'private'], stored: [0, 1], given: [], stale: false, change: null, revalidate: { event: 'unchanged', warmCaller } });
for (const caller of ['manager', 'private reader'] as ShelfCaller[]) shelfPlans.push({ caller, withoutRead: true, items: ['private', 'public', 'private'], stored: [0, 1], given: [], stale: false, change: null, revalidate: { event: 'unchanged', warmCaller: 'owner' } });

export const shelfRacePlans: ShelfPlan[] = (['private', 'tainted draft'] as const).flatMap(to =>
  (['after shelf read', 'before write'] as const).flatMap(when => [[1], [], [1, 0]].map(given => ({
    caller: 'manager', items: ['draft', 'public', 'private'], stored: [0, 1], given, stale: false, change: { item: 0, to, when },
  } as ShelfPlan))));
shelfRacePlans.push(...shelfRacePlans.filter(plan => plan.change?.to === 'private').map(plan => ({ ...plan, change: { ...plan.change!, via: 'publish route' as const } })));
// The same visibility race must work while another hidden anchor already
// exists. Its rank varies independently from the changing draft's position.
shelfRacePlans.push(...shelfRacePlans.flatMap(plan => [[2, 0, 1], [0, 2, 1], [0, 1, 2]].map(stored => ({ ...plan, stored }))));
shelfRacePlans.push(...shelfRacePlans.filter(plan => !plan.change?.via && plan.change?.when === 'before write' && plan.given.includes(0) && plan.stored.includes(2)).map(plan => ({ ...plan, change: { ...plan.change!, copyFrom: 2 } })));
shelfRacePlans.push({ ...shelfRacePlans.find(plan => !plan.change?.via && plan.change?.to === 'private' && plan.change.when === 'after shelf read' && plan.given.includes(0) && plan.stored.length === 2)!, combinedAdapter: true });

// Witnesses lead each enumeration to keep mutation checks cheap. Unmutated
// passes still run every history; this changes only their execution order.
function prioritize(plans: ShelfPlan[], witnesses: Array<(plan: ShelfPlan) => boolean>) {
  const front = new Set<ShelfPlan>();
  for (const witness of witnesses) {
    const plan = plans.find(witness);
    if (!plan) throw new Error('A prioritized shelf witness was not constructed');
    front.add(plan);
  }
  plans.splice(0, plans.length, ...front, ...plans.filter(plan => !front.has(plan)));
}
prioritize(shelfPlans, [
  p => p.caller === 'owner' && p.initialRevision === 0 && !p.given.length && !p.missingRevisionRow && !p.stale,
  p => p.caller === 'owner' && p.initialRevision === 0 && !p.given.length && !!p.missingRevisionRow && !p.stale,
  p => p.caller === 'manager' && p.items[0] === 'private' && !p.given.length && !p.stale,
  p => p.caller === 'reader' && p.items[0] === 'private' && p.items[1] === 'imported' && p.items[2] === 'other origin',
  p => p.caller === 'reader' && p.items[0] === 'tainted public',
  p => p.caller === 'owner' && p.items[1] === 'imported' && p.items[2] === 'imported' && p.given.length === 3,
  p => p.caller === 'owner' && p.items[2] === 'withdrawn' && p.stored.includes(2) && !p.restore,
  p => p.caller === 'owner' && p.items[2] === 'unretained tombstone' && p.stored.includes(2) && !p.restore,
  p => p.caller === 'manager' && p.items[2] === 'withdrawn' && !p.stored.includes(2),
  p => p.caller === 'owner' && p.restore?.when === 'after replacement' && !p.stale,
  p => p.caller === 'owner' && p.restore?.when === 'after replacement' && p.stale === true,
  p => p.caller === 'manager' && !!p.withoutRead && p.items[2] === 'draft' && !p.stale,
  p => p.caller === 'owner' && !!p.missingSubscription && !p.pollAfterUnsubscribe && !p.stored.includes(2),
]);
prioritize(shelfRacePlans, [
  p => p.change?.to === 'private' && p.change.when === 'before write' && p.given.includes(0) && p.stored.length === 2,
  p => p.change?.to === 'private' && p.change.when === 'before write' && p.given.includes(0) && p.stored.join(',') === '0,2,1' && p.change.copyFrom === undefined,
  p => p.change?.copyFrom !== undefined,
]);

prioritize(shelfPlans, [
  p => p.privacyPair === 'letters' && p.caller === 'manager' && p.items[0] === 'tainted public' && p.privacyItem === undefined,
  p => p.privacyPair === 'equal' && p.caller === 'manager',
  p => p.competing?.winner === 0 && p.caller === 'manager' && p.competing.caller === 'owner' && p.initialRevision === 7,
  p => p.revalidate?.event === 'private' && p.caller === 'manager',
  p => p.revalidate?.warmCaller === 'private reader' && p.caller === 'reader',
  p => p.revalidate?.warmCaller === 'owner' && p.caller === 'manager' && !!p.withoutRead,
]);

export function shelfPlanName(plan: ShelfPlan): string {
  return `${plan.privacyPair ? `privacy pair ${plan.privacyPair}, item ${plan.privacyItem ?? 'all'}; ` : ''}${plan.competing ? `competing ${plan.competing.caller}, given ${plan.competing.given.join(',') || 'empty'}, winner ${plan.competing.winner}; ` : ''}${plan.revalidate ? `cache ${plan.revalidate.event}, warm ${plan.revalidate.warmCaller ?? plan.caller}; ` : ''}${plan.caller}${plan.withoutRead ? ' without read' : ''}; ${plan.items.length > 10 ? `size ${plan.items.length}, first ${plan.items[0]}` : plan.items.join('/')}; stored ${plan.stored.length > 4 ? plan.stored.length : plan.stored.join(',')}; ${plan.given.length > 4 ? `given ${plan.given.length}` : `given ${plan.given.join(',') || 'empty'}`}; ${plan.stale ? `stale${plan.stale === 'future' ? ' future' : ''}` : 'current'}; ${plan.change ? `${plan.change.to} ${plan.change.when}` : 'settled'}${plan.change?.via ? '; publish route' : ''}${plan.change?.copyFrom !== undefined ? '; fresh private text' : ''}${plan.combinedAdapter ? '; combined adapter witness' : ''}${plan.initialRevision !== undefined ? `; initial revision ${plan.initialRevision}` : ''}${plan.missingRevisionRow ? '; missing revision row' : ''}${plan.missingSubscription ? '; absent subscription' : ''}${plan.pollAfterUnsubscribe ? '; pending poll' : ''}${plan.restore ? `; resolution return ${plan.restore.when}` : ''}`;
}
