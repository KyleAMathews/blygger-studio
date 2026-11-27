# CI oracle coverage and reliability

This change starts from upstream/main `956dee3`. The fork's origin/main was
`9296b14`; it did not contain the reported oracles. The user approved the
upstream base. Existing Check lanes and the complete formatting aggregate stay
in place. OAuth and dependency workflow policy remains with the dependency lane.

## PR mutation selection (#188)

`pr-oracle-gaps.ts` computes the merge base and added-side diff ranges. It uses
`analyze()` and TypeScript-resolved ownership from the installed oracle pin,
then sends explicit `--only` IDs to the supported runners. The installed
`--diff-base` sets `inDiff` while evaluating mutants; it does not select them.
The planner does not rely on that annotation.

The default selects operator sites on changed lines in changed `src/` files.
Each runtime shard has at most 25 sites and retains all its selected owners.
Worker and formatting use Node 22.18.0. Studio uses Node 24.19.0 and four
contexts, matching its existing native SQLite lane. All use their existing
receiving runners. A mutant
may run in several runtimes; any registered kill satisfies its combined owners.
Browser-receiving sites without a registered operator transport are listed in
the plan and block the aggregate as incomplete execution. Static call-tree
ownership alone cannot establish transport; formatting accepts only the five
sources supplied by its browser bridge. They are not ownership warnings.
The existing authored browser campaigns remain separate.

The plan names every selected ID and owner. Receipts bind to the plan digest,
checkout commit and run attempt. The aggregate rejects missing, duplicate, extra or stale
shards, missing or extra mutant IDs, failed or skipped owner baselines,
nondeterminism, provisional results, timeouts and setup failures. A nonzero
runner exit remains a failure, including cleanup errors. Capture output is
created under `os.tmpdir()` and copied into artifacts only after execution.

The summary also names unowned code, changed lines without an owner, deletion-only
hunks and deleted files, lines without operator sites, and unsupported browser transport. Artifacts and plans bind to the run attempt;
rerun the complete PR gap lane rather than mixing earlier-attempt evidence.

Selection and enforcement have different consequences:

- Changed lines keep a small campaign but omit unchanged branches in a changed
  function, indirect effects of import edits, and the removed side of deletions.
  `plan <base> <out> function` selects all operator sites in the affected units;
  this costs more and can expose existing gaps outside the edited lines. The
  same probe selects 158 runtime executions in eight shards. Arrow and nested
  initializers are included even when they start after column zero. Deletion-only
  hunks remain explicit review warnings; removed code has no current sites.
- The user chose warning-level gap and ownership enforcement. Execution integrity blocks.
  Blocking survivors would prevent new unprotected behavior but also block on
  existing gaps in touched units. Blocking every ownership warning would also
  block module/import lines and newly unowned code. Neither stricter policy is
  silently adopted here.

Probe against the last release's hopper change (`aa84919...956dee3`): 61 Worker
sites across three shards and one Studio site, plus explicit ownership warnings.
The Studio shard ran both owners (97 baseline tests in each pass), executed only
`client.ts:M2`, and reported its survivor. This is warning-path evidence, not
proof that the hopper change has no gaps.

## Formatting reach repair

The supported replay is:

```sh
npm run test:formatting -- --oracle workflows --seed -1321030585 \
  --only authored:workflow-cancel-inserts --out <fresh-temp-directory>
```

On unchanged code it fails `editor-browser-workflows > random seed: generated`
with `trackerFragmentBoundary-cancel`, matching the
[reported failure](https://github.com/blygger/blygger-studio/issues/73#issuecomment-7205988206).
The baseline is provisional and the cancel-insertion control is blocked. This is
an undeclared reach state, not a timeout or a source/caret mismatch.

Cancellation and invalid submission replace the generated clipboard URL with
invalid text. Files retain native paste, and full/inspect do not insert links.
The reach function now classifies tracker boundaries only for link-capable
receiving paths. The other paths keep arbitrary tracker-shaped unused data and
new constructed histories. Their source/caret checks, grammar, campaigns,
property IDs, calibrations and time budgets remain intact. No model or law
changes. The design-grammar preservation relation is the same observations at
every existing checkpoint: source, caret, sheet, clipboard delivery and paste
receipt. The existing branched model stays intact. Only reach metadata changes;
all added unused-data neighbors remain inside the original grammar.

The repaired replay on CI's Node 22.18.0 passes all 199 tests in both baseline
passes, records no capture differences, and kills the selected cancel-insertion
control. This is a one-control campaign, not a complete formatting mutation audit.
An earlier Node 26 run passed the assertions and killed that control but reported
eight capture differences. A diagnostic recorded matching observation JSON for
all 199 units; its unscoped mutation campaign was stopped with SIGTERM and has
no completed-audit credit. The eight flags remain unexplained. No capture check
was weakened or removed; the clean Node 22 replay used the normal wrapper.

## Publish baseline

`test:oracles:browser:publish -- --baseline-only` runs both complete unmutated
passes with the same registrations, inputs, comparisons, calibrations and
existing per-test budgets. It uses the existing fingerprinted derived runner,
leaves the installed pin pristine, and verifies the complete two-pass receipt.
The command without the flag retains all seven authored controls and its gate.
A baseline does not establish mutation sensitivity.

The user chose to require the baseline. Check gates on its browser lane for
code changes and main pushes. A documentation-only PR may skip it only when
the scope job explicitly says no browser work is expected. Release reuses the
exact commit's green Check, or runs the baseline in its existing fallback before
publication. The costly seven-control campaign remains outside routine CI;
making that campaign routine is still a separate choice.

## Polling configuration lint

`studio/focus-aware-polling` checks calls to the real TanStack
`queryCollectionOptions`, including import aliases, namespaces, factory bodies
and aliases, and re-exports resolved by TypeScript. It reads shared object
spreads, factory return values and initial QueryClient query defaults in their
actual override order. Every polling configuration must have a verifiable
`refetchOnWindowFocus: true` or `"always"`; background refetch must be false or
absent. An explicit later safe override can replace unknown earlier defaults.
Dynamic configurations that cannot be established statically fail with a
configuration diagnostic. Runtime mutation of QueryClient defaults is outside
this static rule.

Acceptance/rejection tests exercise the lint itself. No focus-manager behavior
tests were added. The repository's existing polling behavior tests stay intact.

## Remaining reliability reports

The [mixed-editor timeout report](https://github.com/blygger/blygger-studio/issues/73#issuecomment-7206645251)
was traced to [main Check 45657480884](https://github.com/blygger/blygger-studio/actions/runs/45657480884),
seed `-405546639`. Both original baseline passes timed out at 120 seconds. The
model, driver and partition code had not changed since that commit.

The current generated unit reproduced the same timeout through the wrapper.
Existing stage diagnostics recorded 128 histories in a 25-run campaign, with
completed histories no slower than about 1.6 seconds. A diagnostic invocation
that stopped before shrinking exposed the first failure:
`newlineAfterSelectedCode` was not declared. Its reach exception bypassed the
pinned framework's shrink cutoff and hid behind the outer test timeout.

Four new constructed histories cover Enter/Shift+Enter after collision-selected
code, native and fallback modes, followed by typing. All original 391 histories
remain unchanged; no old declared state is lost. The classifier now gives
newline keys their own labels rather than crediting them as outdent keys.
With normal shrinking restored, the original generated unit passes both
baselines in 22.3/24.4 seconds, with zero nondeterminism and the same 120-second
budget. This is a focused replay, not a complete mixed-suite audit. The unrelated
extra-keydown control was not observed by that one selected unit and remains
unjudged in that diagnostic scope. The dedicated newline sensitivity run passes all 12 selected tests twice on
Node 22.18.0, with no nondeterminism. `authored:shift-enter-handler-hard-break`
is killed by `mixed browser editing history` on the fixed-seed
`selected-code-newline-Shift+Enter-false` case. No semantic model, comparison or run budget changed.

PR #185 already gives three lazy-HTTP Worker tests a 30-second budget. Under the
current CI configuration the three files pass all 47 tests in 11.65 seconds on
this host, with 6.24 seconds of transforms and 12.22 seconds of summed test time.
Those totals include parallel work; they do not measure a single cold import.
No failure or new required budget was demonstrated. The existing temporary
budgets remain unchanged.

## Validation and limits

- The publish baseline passes 109 tests in each complete pass on Node 22.18.0,
  with no failures, skips or capture differences. The seven-control campaign
  was not run for this change.
- Ordinary UI: 399 tests across 39 files pass on Node 22.18.0, including 34
  polling-lint cases and 21 PR-plan/receipt integrity cases. The integrity cases
  also pass after the deleted-file warning was added.
- Ordinary Worker tests under the CI lazy-load configuration: 2,034 pass,
  with five existing skips across 185 files. This run used Node 26.12.1;
  the browser replays above used CI's Node version.
- Typecheck, oracle lint, template and fixture checks, oracle-migration checks,
  generated OpenAPI drift, release build/verification and the upgrade test pass.
  The workflow YAML parses; all 19 existing nonaggregate Check jobs are
  unchanged. Local shell checks cover success, failure and expected-skip paths
  for the strengthened aggregate.

These are local results. Hosted Check, tag publication, the full end-to-end
suite and a full project mutation audit were not run in this lane. The PR
planner covers changed `src/` TypeScript only. The existing fixed campaigns
remain in place for other source roots and broader mutation coverage.
