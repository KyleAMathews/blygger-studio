// The Updates page's split, shared by the studio and the stale-threads oracle.
// Its own module, because src/freshness.ts carries server code the browser bundle must not.

/** The Updates page's two lists, each in the list's order: threads a republish would fail on, and threads a refresh would re-bake. */
export function splitStale<T extends { blocking: number }>(items: readonly T[]): { needsYou: T[]; staleNow: T[] } {
  return { needsYou: items.filter((t) => t.blocking > 0), staleNow: items.filter((t) => t.blocking === 0) };
}
