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
  remoteIds?: number[];
  initialRevision?: 0 | 1;
  // Physical fixture representation only; both zero forms have one logical state.
  missingRevisionRow?: true;
  stale: boolean;
  change: null | { item: number; to: 'private' | 'tainted draft'; when: 'before request' | 'after shelf read' | 'before write'; via?: 'publish route' };
};
export const shelfCeiling = 1000;
export const seesNotebook = (caller: ShelfCaller) => caller === 'owner' || caller === 'private reader' || caller === 'private manager';
export const managesShelf = (caller: ShelfCaller) => caller === 'owner' || caller === 'manager' || caller === 'private manager';
export const hiddenShelfItem = (item: ShelfItem) => item === 'private' || item === 'tainted draft';
export const unresolvedShelfItems: ShelfItem[] = ['withdrawn', 'unknown', 'missing imported', 'unretained tombstone', 'missing subscription'];
const resolves = (item: ShelfItem) => !unresolvedShelfItems.includes(item);
export const shelfLabel = (index: number) => `item-${index}`;
export const scopesFor = (caller: ShelfCaller): string[] => [
  'owner:read',
  ...(caller === 'manager' || caller === 'private manager' ? ['owner:manage'] : []),
  ...(caller === 'private reader' || caller === 'private manager' ? ['owner:private'] : []),
];

export type ShelfView = { status: number; entries: string[] | null; revision: number; protectedMentions: string[] };
export type ShelfReply = {
  status: number;
  code: string | null;
  conflictMessage: string | null;
  entries: string[] | null;
  current: string[] | null;
  revision: number | null;
  protectedMentions: string[];
};
export type ShelfOrder = 'save first' | 'private change first';
export const shelfConflictMessage = 'shelf revision conflict; reload and try again';
export type ShelfExpected = { before: ShelfView; reply: ShelfReply; after: ShelfView; read: ShelfView; retry: ShelfReply; saveBack: ShelfReply; savedBack: ShelfView };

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
  const finalItems = plan.items.map((item, index) => plan.change?.item === index ? plan.change.to : item);
  const overlapping = plan.change !== null && plan.change.when !== 'before request';
  const items = overlapping && order === 'save first' ? plan.items : finalItems;
  const initial = plan.stored.filter(index => resolves(plan.items[index]));
  const existing = plan.stored.filter(index => resolves(items[index]));
  const visible = (entries: number[], states = items) => entries.filter(index => seesNotebook(plan.caller) || !hiddenShelfItem(states[index]));
  // A newly private identity may occur in a save-first reply. Its mentions
  // must agree with that SAME order's stored list, not be discarded as a flag.
  const mentions = (entries: number[]) => seesNotebook(plan.caller) ? [] : entries.filter(index => hiddenShelfItem(plan.items[index]) || hiddenShelfItem(finalItems[index])).map(shelfLabel).sort();
  const before = { status: 200, entries: initial.map(shelfLabel), revision: initialRevision, protectedMentions: [] };
  const readEntries = visible(initial, plan.items);
  const read = { status: 200, entries: readEntries.map(shelfLabel), revision: initialRevision, protectedMentions: mentions(readEntries) };
  const status = !managesShelf(plan.caller) ? 403 : plan.given.length > shelfCeiling ? 400 : plan.stale ? 409 : 200;
  const given = [...new Set(plan.given)].filter(index => resolves(items[index]) && (seesNotebook(plan.caller) || !hiddenShelfItem(items[index])));
  const replacement = seesNotebook(plan.caller) ? given : interleave(existing, given, items);
  const afterItems = status === 200 ? replacement.slice(0, shelfCeiling) : existing;
  const revision = initialRevision + Number(status === 200);
  const returned = visible(afterItems).map(shelfLabel);
  return {
    before, read,
    reply: {
      status, code: status === 403 ? 'forbidden' : status === 400 ? 'invalid-input' : status === 409 ? 'revision-conflict' : null,
      conflictMessage: status === 409 ? shelfConflictMessage : null,
      entries: status === 200 ? returned : null,
      current: status === 409 ? returned : null,
      revision: status === 200 || status === 409 ? revision : null,
      protectedMentions: status === 200 || status === 409 ? mentions(visible(afterItems)) : [],
    },
    after: { status: 200, entries: afterItems.map(shelfLabel), revision, protectedMentions: [] },
    // Replaying the original condition after success must now be stale.
    retry: {
      status: status === 200 ? 409 : status,
      code: status === 403 ? 'forbidden' : status === 400 ? 'invalid-input' : 'revision-conflict',
      conflictMessage: status === 200 || status === 409 ? shelfConflictMessage : null,
      entries: null,
      current: status === 200 || status === 409 ? visible(afterItems, finalItems).map(shelfLabel) : null,
      revision: status === 200 || status === 409 ? revision : null,
      protectedMentions: status === 200 || status === 409 ? mentions(visible(afterItems, finalItems)) : [],
    },
    saveBack: { status: 200, code: null, conflictMessage: null, entries: afterItems.map(shelfLabel), current: null, revision: revision + 1, protectedMentions: [] },
    savedBack: { status: 200, entries: afterItems.map(shelfLabel), revision: revision + 1, protectedMentions: [] },
  };
}

// These five authority classes cover the two independent shelf permissions.
// Other scope combinations remain the REST/MCP permission inventories' domain.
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

export const shelfRacePlans: ShelfPlan[] = (['private', 'tainted draft'] as const).flatMap(to =>
  (['after shelf read', 'before write'] as const).flatMap(when => [[1], [], [1, 0]].map(given => ({
    caller: 'manager', items: ['draft', 'public', 'private'], stored: [0, 1], given, stale: false, change: { item: 0, to, when },
  } as ShelfPlan))));
shelfRacePlans.push(...shelfRacePlans.filter(plan => plan.change?.to === 'private').map(plan => ({ ...plan, change: { ...plan.change!, via: 'publish route' as const } })));

export function shelfPlanName(plan: ShelfPlan): string {
  return `${plan.caller}; ${plan.items.length > 10 ? `size ${plan.items.length}` : plan.items.join('/')}; stored ${plan.stored.length > 4 ? plan.stored.length : plan.stored.join(',')}; ${plan.given.length > 4 ? `given ${plan.given.length}` : `given ${plan.given.join(',') || 'empty'}`}; ${plan.stale ? 'stale' : 'current'}; ${plan.change ? `${plan.change.to} ${plan.change.when}` : 'settled'}${plan.change?.via ? '; publish route' : ''}${plan.initialRevision === 0 ? '; initial revision 0' : ''}${plan.missingRevisionRow ? '; missing revision row' : ''}`;
}
