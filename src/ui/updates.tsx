// The updates tab: published threads whose quotes have fallen behind their
// sources, stalest first. It replaced a warning banner at the top of compose
// (0.23.0), which read as a to-do list and invited a republish per alert: a
// flood of trivial versions. The norm this page sets instead is batching:
// refresh an item when it has drifted far enough, and in order of drift. The
// order is the server's (`behind`, the versions the stale quotes have missed),
// so a future maintenance agent and this page read the same queue.
//
// 0.77.0 (blygger-spec docs/quote-refresh-plan.md §5): counts first, then the
// threads a republish would fail on ("needs you"), then the ones a refresh
// would re-bake ("stale now"). The counts come in the same response as the
// list. Run history and flags come with the refresh daemon.
import { useSyncExternalStore } from 'react';
import { useLiveQuery } from '@tanstack/react-db';
import { Link } from '@tanstack/react-router';
import type { StaleSummary, ThreadFreshness } from '../../sdk/dist/browser.js';
import { renderMarkdown } from '../markdown.ts';
import { withoutComments } from '../comments.ts';
import { extractDirectives } from '../directives.ts';
import { previewFromHtml } from '../preview.ts';
import { staleSummaryStore, staleThreadItemsView } from './data.ts';
import { splitStale } from '../stale-split.ts';
import { Failure, useChrome } from './components.tsx';

export const UPDATES_NOTE =
  'Threads whose quotes have fallen behind their sources, in descending order of staleness. Refresh them in batches as they drift; automatic refreshing is planned.';

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** "3 versions behind · 2 stale quotes · 1 needs editing", leaving out zeros. */
export function stalenessLine(t: Pick<ThreadFreshness, 'behind' | 'stale' | 'blocking'>): string {
  return [
    t.behind ? `${plural(t.behind, 'version')} behind` : '',
    t.stale ? plural(t.stale, 'stale quote') : '',
    t.blocking ? `${t.blocking} ${t.blocking === 1 ? 'needs' : 'need'} editing` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "329 threads, 222 quotes: 195 current · 20 refreshable · 3 passage removed …", leaving out zeros. */
export function summaryLine(s: StaleSummary): string {
  const parts = [
    `${s.current} current`,
    s.refreshable ? `${s.refreshable} refreshable` : '',
    s.retained ? `${s.retained} on a retained pin` : '',
    s.passageMissing ? `${s.passageMissing} passage removed` : '',
    s.unresolvable ? `${s.unresolvable} source gone` : '',
  ].filter(Boolean);
  return `${plural(s.threads, 'thread')}, ${plural(s.quotes, 'quote')}: ${parts.join(' · ')}`;
}

/** What blocks a republish, quote by quote: "passage removed", or the resolver's reason. */
const blockers = (t: ThreadFreshness) =>
  t.quotes.filter((q) => q.status === 'passage-missing' || q.status === 'unresolvable')
    .map((q) => (q.status === 'passage-missing' ? 'quoted passage removed' : q.reason ?? 'source gone'));

export function UpdatesPage() {
  useChrome({ framed: false });
  const result = useLiveQuery(staleThreadItemsView);
  const summary = useSyncExternalStore(staleSummaryStore.subscribe, staleSummaryStore.get);
  const { needsYou, staleNow } = splitStale((result.data ?? []).map((row) => ({ ...row, blocking: row.freshness.blocking })));
  const error = result.isLoadingError || result.isCrashed || result.isSyncError
    ? new Error('Could not check quoted snapshots.') : undefined;
  const label = ({ freshness, item }: NonNullable<typeof result.data>[number]) => {
    if (!item) return freshness.id.slice(0, 8);
    const p = previewFromHtml(
      renderMarkdown(extractDirectives(withoutComments(item.contentMd)).withoutDirectives),
    );
    return p.title || p.body || freshness.id.slice(0, 8);
  };
  return (
    <>
      <h2 className="view-h">updates</h2>
      <p className="view-sub updates-note">{UPDATES_NOTE}</p>
      <Failure error={error} />
      {summary && (
        <p className="updates-summary" data-affected={summary.affected}>
          {summaryLine(summary)}
        </p>
      )}
      {result.isLoading ? (
        <p className="h-hint">Checking quotes…</p>
      ) : result.data?.length ? (
        <>
          {needsYou.length > 0 && (
            <section className="updates-needs-you">
              <h3 className="updates-h">needs you</h3>
              <p className="h-hint">A republish of these would fail until the thread is edited.</p>
              <ul className="nav-list">
                {needsYou.map((row) => (
                  <li key={row.freshness.id}>
                    <Link to="/edit/$id" params={{ id: row.freshness.id }} hash="snapshots">
                      <span className="ml">
                        {label(row)}
                        <span className="md">{blockers(row.freshness).join(' · ')}</span>
                      </span>
                      <span className="chev" aria-hidden="true">›</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {staleNow.length > 0 && (
            <section className="updates-stale-now">
              <h3 className="updates-h">stale now</h3>
              <ul className="nav-list updates-list">
                {staleNow.map((row) => {
                  const t = row.freshness;
                  return (
                    <li key={t.id} data-behind={t.behind}>
                      <Link to="/edit/$id" params={{ id: t.id }} hash="snapshots">
                        <span className="ml">
                          {label(row)}
                          <span className="md">{stalenessLine(t)}</span>
                        </span>
                        <span className="chev" aria-hidden="true">
                          ›
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      ) : result.isReady && !error ? (
        <p className="h-hint">Nothing is stale right now.</p>
      ) : null}
    </>
  );
}
