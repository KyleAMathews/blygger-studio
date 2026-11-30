# Shelf oracle: design, review and evidence

2026-11-30. Base: `3e018c414bbabef7c0caa4b7ea05cee5f149f372`
(`upstream/main`, Studio 0.75.0). Branch: `codex/shelf-private-scope-oracle`.
This is an oracle-first change. The oracle phase kept production unchanged and
obtained source review before the production repair. The production phase and
its separate verification are recorded below.

## Authority and law delta

Kyle Mathews (GitHub `KyleAMathews`) clarified the shelf decision in this chat:
“merging is fine if there's private” and “it's just public in that case.” A
restricted token replaces its visible portion while the server retains hidden
members. The earlier proposed whole-shelf refusal rule was withdrawn and is not
implemented by this oracle.

Kyle then selected the temporal rule explicitly: “Allow either complete
ordering: save first, or private change first.” The model therefore accepts a
set of complete receiving traces. It does not select an order separately for
the response and stored membership. The first draft's stronger requirement for
successful write-time visibility was removed after review and this ruling.
The first draft's six failures are not retained as proof of an approved defect.

The existing ordering, hidden-item definition, capacity and revision rules come
from `src/contract/routes.ts`, `src/private-access.ts`, `src/shelf.ts`, and the
previous `private-scope-shelf` law. The cited upstream sealed-content plan was
not inspected outside Studio. At the oracle review, `docs/api.md` still had a
stale 50-entry request limit; the contract and adopted shelf law use 1,000.
The production review corrected that paragraph.

## Oracle design

The model in `test/shelf-oracle-model.ts` is a pure function of fixture facts,
caller authority, stored order, proposed order, captured revision and a
controlled visibility event. It imports no production semantic helpers.

Hidden members reserve ranks derived from their original ordinal and the
number of caller entries. The caller's sequence fills the remaining ranks.
This reconstructs the old separated-anchor example without copying production's
`while`/`shift` merge. The source grammar was reduced by deriving protection
from membership and visibility instead of adding a persistent shelf flag.

The design-grammar triggers are changing the existing model and interacting
branches within the shelf law. Preservation is by named laws at the GET, PUT,
owner-read, stale-replay and exact owner-save-back checkpoints. The overlapping
case additionally requires one whole allowed ordering. Production may choose
either ordering; the oracle does not prescribe a transaction mechanism.

Every model distinction has a receiving witness:

| Distinction | Witness |
| --- | --- |
| Manage and private are independent | Owner, reader, manager, private reader and private manager |
| Hidden item versus hidden working copy | Private member, tainted draft, visible draft and tainted public item |
| Hidden rank and spacing | Leading, trailing and separated hidden members; shorter and longer proposed lists |
| Reference identity includes origin | Own item and two imported origins sharing one remote ID, including a hidden own item |
| Conditional revision | Successful write followed by replay of the original condition |
| Full-access round trip | Owner save-back of its exact read, plus owner/private-manager no-op commands |
| Capacity | Stored/requested lists at 1,000 and one oversized request |
| Response visibility | Full-body protected-identity observations for GET, success and conflict |
| Whole operation ordering | Fixture event after a shelf read or before native mutation; reply and owner state checked together |

The driver uses disposable local D1 fixtures and real `createOwnerApi` calls.
It unwraps native prepared statements for batches. A combined operation gets
the event before mutation; its delivered boundary is recorded. There are no
wall-clock sleeps or real provider/deployed-service calls.

The broad private-scope oracle's shelf branch and its three special-case shelf
histories moved to the dedicated oracle. Its other properties remain in place.
The new bounded enumeration covers the original mixed and full-shelf shapes,
then adds scope, placement, origin-identity, replay and timing dimensions.

Two model forms were considered: a direct rank-allocation array model and a
relational checker of anchors plus caller-order constraints. The direct model
was selected because it predicts the complete ordered receipt and owner state;
the relational form would need additional completeness constraints. This is a
model choice, not a production design. No TLA+ model was run. The supplied
examples are reconstruction material, not independent range evidence.

## Independent reviews

Two fresh reviewers read the installed `oracles-review` guidance and reviewed
the oracle, its model, the migration diff and relevant production paths. They
made no edits and ran no probes or tests. Findings were retained separately
even when they overlapped.

| Review item | Source repair and final review result |
| --- | --- |
| SR01 / CR01: hidden anchors only at front | Added trailing/interior/separated ranks and different caller lengths. Accepted on re-review. |
| SR02a: constant revision 1 could pass | Added stale replay after success and checked unchanged owner state. Accepted. |
| SR02b / CR04: full-access save-back removed | Added exact save-back and no-op commands, including ceiling histories. Accepted. |
| SR03 / CR02: GET discarded hidden extra fields | Added raw protected-identity observations and a corrupted-GET calibration. Accepted. |
| SR04: combined read/write batch could cause false RED | Added a before-combined-operation fallback and recorded delivery boundary. Accepted. |
| CR03: remote IDs globally unique | Added own and two imported origins with shared IDs. Accepted. |
| AQ01 in both reviews: strict temporal success lacked authority | Obtained the explicit complete-ordering ruling and modeled whole allowed traces. Accepted. |
| SR05: mixed-order calibration depended on baseline order | Forced both incompatible halves of the corrupted trace. Accepted. |
| SR06 / CR05: bare ID confused imported and hidden own identities | Added hidden-own/imported collisions; qualified imported occurrences are allowed while extra unqualified occurrences and hidden text remain observed. Accepted. |
| CR06: null GET list normalized to empty | Preserved invalid array shape as null and added a calibration. Accepted. |
| CR07: small fixture counted as capacity | Bound reach to the actual ceiling; added explicit anchor and shared-ID states. Accepted. |

Final source verdicts: **suitable to govern later production repair** and
**source review passes, no open findings**. These are source-review verdicts,
not claims that runtime sensitivity or the bug class is closed.

Process limit: the append-only scratch review ledger was first written after
the first enforcement edits. It was not backdated. Later findings were appended
before their repairs. The raw review messages remain in the chat; the scratch
ledger is `/private/tmp/blygger-shelf-review-2prmhdey/ledger.jsonl`.

## Oracle phase: RED and review boundary

- Worker TypeScript check passed.
- ESLint passed for the new oracle, model, migrated private-scope file and registry.
- `check:oracle-migration` passed; it checks inventory, not behavioral equivalence.
- `git diff --check` passed, and production-path diffs are empty.
- Final prescribed runner: `npm run test:oracles:gaps -- --runtime worker --files test/shelf.oracle.test.ts,test/private-scope.oracle.test.ts --source src/shelf.ts --sample 1 --contexts 2 --out /private/tmp/blygger-shelf-oracle.IxooxC/report`.
- Shelf result: **361 passed, 2 failed, 0 skipped** on unchanged production.
  The registered failure is `shelf-visibility-atomicity`, at `replacement reply`.
  Its synthetic overlapping save returns a filtered reply while its membership
  order follows the other ordering. This is RED evidence for the approved
  whole-order rule, separate from the superseded first-draft rule.
- Migrated private-scope result: 72 passes were recorded, then the capture bridge
  rejected a write with `403` outside the tests. This is a harness failure,
  not RED or successful migration verification. It was not bypassed or retried.
- The run selected one sampled mutant, `shelf.ts:M8`; it was **blocked**, with
  zero kills. The report is provisional. This is not full mutation evidence.

Logs and structured report:
`/private/tmp/blygger-shelf-oracle.IxooxC/run.log` and
`/private/tmp/blygger-shelf-oracle.IxooxC/report/results.json`.
The earlier runs are retained at `blygger-shelf-oracle.Wb0M38` (superseded law)
and `blygger-shelf-oracle.wwdJMg` (earlier oracle revision), under `/private/tmp`.

This was the stopping point before the user authorized production edits. The
production phase must preserve the reviewed oracle, obtain valid neighboring
suite execution, show GREEN and demonstrate mutation sensitivity and gap closure.
Local fixture evidence does
not establish deployed D1 behavior, arbitrary malformed-input behavior or all
scope combinations outside the five declared authority classes.

## Reviewed source hashes

SHA-256 ties this record to the reviewed working-tree files, before any
production change:

```text
172b48730159a92914f61203f93237c13a6b4952f845d6aa450865e064df9519  test/shelf.oracle.test.ts
5f992d6ad62bf294a9c26d9df167b8053929aee3e11de85c92a611e38d760a7d  test/shelf-oracle-model.ts
80df84a9c746fba2c9cd6ba40c89abd343b455f669079fecd9d1be3ba74f484c  test/private-scope.oracle.test.ts
4e8c0ddf35c4e260795746db5e0c20900c955cc52a3962de1b81326d8fd18917  test/oracle-property-registry.ts
```

## Production phase: repair and GREEN

The user authorized the production repair after the oracle reviews. At that
phase's verification, all four reviewed oracle hashes above remained unchanged.
The later prep-pr strengthening is recorded separately below.

`putShelfOperation` now projects the successful receipt with the same hidden-ID
set that governed its merge. A private change after that decision can follow
the save in the allowed ordering. The prior second lookup could instead join
save-first membership to a private-first receipt. Normal GET and conflict reads
still classify visibility for their own observations. Owner and private-token
receipts retain full access. Reference identity still includes the origin.

The repair removes the successful save's second visibility lookup. It adds no
D1 reads or writes and changes no route, schema, SDK or migration.

The earlier capture rejection was traced to the adapter's output-root guard:
it accepts capture destinations beneath `realpathSync(os.tmpdir())`, while the
failed command supplied `/private/tmp`. The authorized rerun omitted `--out`,
so the existing runner selected and canonicalized its own allowed temp path.
No capture guard or authentication code changed.

Verification on repaired production:

- `npm run typecheck`: passed all Worker, UI and oracle TypeScript projects.
- ESLint on the changed production and oracle TypeScript files: passed.
- `npm run check:oracle-migration`: passed its inventory check.
- `git diff --check`: passed.
- Prescribed gap runner, same two oracle files, source `src/shelf.ts`, sample 1,
  contexts 2: **363 shelf checks and 72 private-scope checks passed**, zero
  nondeterminism. The sampled storage mutant was killed, with zero gaps.
  Report: `/private/var/folders/m3/r413t_qj4kxg1mdnmk1zb8q80000gn/T/blygger-worker-gaps-eRZK1y/results.json`.
- `npm test -- --maxWorkers 2 test/shelf.test.ts test/private-notebook.test.ts
  test/private-resources.test.ts test/private-surface.test.ts
  test/private-outer-errors.test.ts`: build passed, then **49 tests passed in
  five files**. Log: `/private/tmp/blygger-shelf-regressions.log`.

Both independent source reviewers approved the production repair. Each found
the same stale 50-entry documentation rule; PR01 and its duplicate PR02 are
resolved by the 1,000-entry limit and caller-tail overflow description. Both
accepted the correction and reported no open source findings. Their reviews
were useful and accurate within the declared one-transition scope; they ran no
tests and do not supply runtime evidence. PR03 requested this production-phase
record. The scratch ledger retains each raw item separately.

The source review covers the private/tainted-draft transition specified by the
oracle. These local checks do not claim every possible item lifecycle or an
exhaustive mutation campaign across `src/api.ts`.

### Focused sensitivity check

The final prescribed gap run selected 17 operator mutations around the touched
visibility helpers, captured lookup and successful reply, plus three authored
controls in `test/fixtures/shelf-mutants/receipt.json`. The unchanged shelf
oracle passed its 363 checks in both baseline executions, with zero
nondeterminism. **All 20 mutations were killed by registered laws; zero gaps,
zero crashes, zero unowned mutations.** The report is not provisional. This is
a focused selection, not an exhaustive operator campaign.

| Authored control | Rejecting law and history |
| --- | --- |
| Restore the original second visibility lookup | `shelf-visibility-atomicity`: manager, draft/public/private, stored 0,1, requested 1,0, private change before write |
| Return hidden anchors in the success receipt | `private-scope-shelf`: manager, private/public/private, stored 0,1, requested 1,0,1 |
| Hide imported entries sharing a hidden own ID | `private-scope-shelf`: reader, private/imported/other origin, stored 0,1,2, requested 2,0,1,2 |

Report: `/private/var/folders/m3/r413t_qj4kxg1mdnmk1zb8q80000gn/T/blygger-worker-gaps-tKG1qg/results.json`.
Log: `/private/tmp/blygger-shelf-mutations.log`. Operator IDs are
`api.ts:M1638`–`M1644`, `M1648`–`M1649`, `M1658`–`M1660`, and `M1678`–`M1682`.
These IDs describe the source hash below; authored IDs are stable rerun names.

No new design-grammar trigger appeared: the prior model and its approved laws
were preserved, and both final gap runs left zero gaps. The original RED, final
GREEN and original-defect kill are separate observations of the same law.

Final production and control hashes:

```text
3755fba1f5911ba3cb38131626d16c52ba421955ba1e1c229be7c947fde96572  src/api.ts
28e3584e5a521ab7672f726df1f0592a06a05bea4d12dfabd22ea4b0aa530662  docs/api.md
c0195cb87a213f4f67e4b2ca2674294be27c8276bda96310a42e5b70742a76a1  test/fixtures/shelf-mutants/receipt.json
```

The production review has no open findings. The prior ledger-order violation
remains disclosed as historical process evidence; a later ledger cannot undo
it. All subsequent production-review findings were recorded before repair.
The production-phase ledger accounts for 22 distinct items: 15 fixed, one accepted design,
five duplicates with their details retained, and one stale process finding
whose surviving rule is recorded. There are no open defects or law decisions.

## Prep-pr review and checklist accounting

The prep-pr review used two independent instruction reviews, two independent
bug reviews, and a separate simplifier. No production defect was found. R01 and
its independent duplicate found this record's missing checklist accounting.
R02 challenged the missing first-save boundary. Its control,
`shelf-refuses-first-save`, survived all 363 original checks: run
`/private/var/folders/m3/r413t_qj4kxg1mdnmk1zb8q80000gn/T/blygger-worker-gaps-vdQgKK/results.json`
reported one `not-observed` gap. This is evidence of an oracle gap, not a new
production defect.

The adopted conditional-revision law already promises initial revision zero.
The strengthening adds initial revision as a fixture fact and derives all
revision observations from it. The design-grammar trigger is changing an
existing model. All 353 earlier histories remain, and 706 comparisons of their
old and new model outputs, covering both order choices, agree. The independent
model remains a pure rank-based function. A second bootstrap-only oracle was
considered and rejected because it would duplicate the same law and driver.
No contract, ownership or checkpoint changed.

Re-review R06 identified a second fixture form: migration `0044_shelf.sql`
creates a present revision-zero row, while the first extension supplied only
the missing-row fallback. Both represent logical revision zero. The physical
row-presence fact belongs to fixture setup, not the independent expected
result. Its distinguishing control is `shelf-refuses-present-zero-row`.
Verification of this second boundary is recorded after the final run below.

The table records every requirement of **ORC checklist v1 (2026-11-10)**.
Conditional requirements name their trigger; source evidence and executed
evidence remain distinct.

| Requirement | Outcome and evidence |
| --- | --- |
| ORC-001: Authority and limits | Pass. Both properties cite Kyle Mathews (`KyleAMathews`), 2026-11-30, the adopted merge/order rules, and the shelf contract. The conditional-revision rule includes the documented initial zero. Local D1, five caller classes and one visibility transition remain explicit limits. The unavailable external sealed-content plan was not independently verified. |
| ORC-002: Independent judgment | Pass, source reviewed. The model imports no production classifier or transition. It assigns hidden ranks instead of executing production's `while`/`shift` merge. Initial revision predicts receipt arithmetic; physical revision-row presence does not change the expected answer. |
| ORC-003: Responsibilities | Pass, source reviewed. The opening contract and notes explain the model, legal histories, native API driver, full observations and comparisons. The first-save prose changes with its executable history/model changes. |
| ORC-004: Grammar controls | Pass. Reconstruction retains all 353 old histories, and the final run executes 50 added initial-state histories. The semantic contribution of every original axis is in the design table above; initial revision separates equal memberships with different next receipts. Range includes empty/full/oversized lists, ordering, scopes, qualified identities, private/tainted transitions, and zero/positive starting revisions. Nearby invalid states—duplicate stored identities, or a never-written shelf with stored members—are absent from the enumeration. |
| ORC-005: Production path and observations | Pass. Real `createOwnerApi` GET/PUT calls run against native local D1. The ordered trace compares caller GET, successful/conflict reply, owner membership and revision, stale replay, and exact owner save-back. A recorded delivered SQL seam witnesses the visibility event. This does not claim real token authentication or deployed lifecycle behavior. |
| ORC-006: Calibration | Pass. Four settled and two temporal calibrations reject wrong answers through their named laws. All 23 final focused mutations were registered assertion failures, with zero crashes, setup failures or unowned results. The temporal law rejects the original mixed-order defect; the settled law now rejects both initial-state controls that previously survived. |
| ORC-007: Fixed/random campaigns | Not applicable: these properties use complete bounded enumerations, not generated fast-check campaigns. Every listed history runs; the gap runner repeats the unmutated files and checks determinism. The command seed is not evidence of random range. |
| ORC-008: Model-state distinctions | Pass, source reviewed. Membership, hidden identity, authority, order and revision each affect a later public observation. Starting at zero versus one changes the next receipt and replay. Row presence only supplies two physical fixtures for the same logical initial revision and adds no semantic model branch. |
| ORC-009: Vocabulary mapping | Pass, source reviewed. Fixture `private` is item status private; `tainted draft` combines draft status with `private_taint`; `tainted public` combines public status with a tainted working copy. Integer labels name fixture identities; actual references retain subscription plus remote ID. Five caller classes combine only read/manage/private authority used by this boundary. |
| ORC-010: Failure fidelity and cleanup | Pass. `withOracleStorage` restores disposable D1/R2 state; `withOracleCleanup` retains the primary failure and separate release errors. `exactTrace` preserves an observed law/checkpoint mismatch without treating an incomplete setup trace as a missing response. The historical capture-hook failure remains separate from product RED and final GREEN. Context work is awaited. |
| ORC-011: Second formulation | Not applicable: no reviewer named a plausible semantic fault shared by production and the independent rank model that a second formulation would distinguish. The missing initial-state regimes are grammar gaps, addressed directly. Alternative relational modeling was considered above; no second model or formal proof is claimed. |
| ORC-012: Review evidence | Pass. This versioned record states every applicable outcome and each nonapplicable trigger, keeps RED/GREEN/mutation results separate, preserves source hashes, and records initial-state closure below. The final hash block identifies the strengthened files. A PR description alone is not the review record. |
| ORC-013: Distinguishing boundaries | Pass. Existing witnesses distinguish reader refusal from manager success, public from private/tainted visibility, qualified origin collisions, capacity 1,000 from oversized requests, and whole serial orders from mixed results. First-save and present-zero refusal controls now fail on a legal owner first save; neighboring written-empty revision-one saves still succeed. |
| ORC-014: Controlled-premise handoff | Not applicable to a deployed-host claim: the oracle explicitly claims native local D1 fixture behavior only. No result is cited as proof of deployed replicas, actual item-visibility APIs or real token issuance. Migration-seeded present zero and absent-row fallback are receiving premises within that local boundary. |
| ORC-015: Reach | Pass. The final report records all declared states: 40 logical initial-zero histories, split into 20 present-zero and 20 absent-row histories, plus 10 written-empty revision-one histories. Capacity, separated/trailing anchors, shared-origin IDs and all four temporal regimes retain their witnesses and counts. |
| ORC-016: Law-only files | Pass. Both properties register only through `oracleProperty`; fixed regressions use the shared model, driver and check. No ordinary unit tests or standalone expected-answer assertions were added. The pure companion model registers no tests. ESLint passes. |

### Final prep-pr verification

R06's present-zero control survived the intermediate 393-check oracle: run
`/private/var/folders/m3/r413t_qj4kxg1mdnmk1zb8q80000gn/T/blygger-worker-gaps-rgqtPA/results.json`
reported one `not-observed` gap. The repair supplies both physical zero forms
through explicit fixture setup. Twenty paired histories have identical model
predictions with and without the physical row. No production source changed
during prep-pr; the production hash above remains current.

The final prescribed run passed **413 shelf checks** in both unmutated passes,
with zero nondeterminism. **All 23 selected mutations were killed by registered
laws, with zero gaps, crashes or unowned results.** This includes every key
from both earlier passing campaigns and both new initial-state controls. The
report is not provisional. The two initial-state controls fail at the legal
owner first-save receipt, not at setup or an unrelated exception.

Final report:
`/private/var/folders/m3/r413t_qj4kxg1mdnmk1zb8q80000gn/T/blygger-worker-gaps-DkPge3/results.json`.
The selection is the prior 20 API controls, storage `shelf.ts:M8`,
`authored:shelf-refuses-first-save`, and
`authored:shelf-refuses-present-zero-row`. It remains a focused campaign.

Full typecheck, changed-file ESLint, migration inventory and diff-whitespace
checks pass on the strengthened files. The earlier 72 neighboring private-scope
checks and build plus 49 ordinary regressions apply to the unchanged production
repair; the final `--only` mutation run selects the shelf owner and does not
rerun those neighboring files.

Both required coverage repairs and the evidence appendix passed source
re-review. The prep-pr reviewer accurately identified two executed surviving
controls and the checklist omission; its source-only hypotheses were tested
before their repairs. The simplifier proposed one bounded, optional schedule
helper and made no edits. Both reviews were useful and are suitable to retain
for future work. The helper was presented as a separate user choice, not a
contract defect or an open law; its accepted implementation follows below.

Final bounded re-review inspected the structured report, stream, reach logs and
current file hashes. Verdict: pass; R01, R02 and R06 are resolved, with no open
required findings at that boundary. That prep-pr ledger had seven distinct
items: three fixed, three separately retained duplicates, and the optional
S01 choice.

Strengthened source hashes:

```text
2c313f425bf98331339c9e051fafce9a7f11ab4bdde3b60f6e544bdc877f3e2b  test/shelf.oracle.test.ts
ad33f7f86b09df7bc78f9b4b1455cb87909e2d8db0d1e10937aba6d78f8a146e  test/shelf-oracle-model.ts
4c11a1b314f599c934a463d3d7bbf183b507202c0465152f5f9c8463949adfb2  test/fixtures/shelf-mutants/initial-revision.json
68eebc2cf4ae201870a09bb7a08daa731a8dd9a118072d12fbba691dca8c0767  test/fixtures/shelf-mutants/zero-row.json
```

## Accepted scheduling-helper simplification

The user selected “add” for S01. `scheduledDb` now has one `execute` helper for
the statement and batch paths: deliver a before-write event, await the native
operation, then deliver an after-read event only for a successful read-only
operation. The event flag, boundary labels, bindings, native statement
unwrapping and returned values remain in place. Models, histories, observation
checkpoints, calibrations and production source are unchanged.

The simplifier found S02 in the first extraction: making the batch wrapper
non-async changed an exception from its initial `batch.map` into a synchronous
throw. A controlled probe confirmed the difference before repair. A typed batch
array with a throwing element getter is the distinguishing input. Restoring
`async` retains the baseline's rejected promise. The first source reviewer
missed this error-shape case; the simplifier's finding and that review limit are
preserved separately. Both reviewers accepted the correction.

The incomplete first runtime run was stopped through its recorded runner PID
4274 before the wrapper correction. It is not reported as final GREEN. The
corrected run uses a separate report directory.

S03 came from typecheck: `Reflect.apply` returns `unknown`, so a callback type
requiring only `Promise<T>` did not compile. The helper now accepts
`T | Promise<T>`, matching the existing `await` behavior. TypeScript emits
identical JavaScript before and after this annotation-only adjustment; it adds
no runtime wrapper or cast. Full typecheck, changed-file ESLint, migration
inventory and diff-whitespace checks pass after the adjustment.

An old/new source-extracted adapter probe compared **100 cases**: eight
execution sequences across four schedule choices and three failure modes,
plus four throwing-getter cases. It covers `all`, `first`, `run`, `raw`, bound
statements, read/write/mixed batches, repeated operations, native failure,
event failure and preprocessing failure. It checks native result identity,
binding/unwrapping, ordered event/native-call traces, rejected-promise shape,
event count and recorded boundary. All compared observations agree. The probe
is bounded adapter evidence, separate from the native local-D1 oracle run.
Scratch script:
`/var/folders/m3/r413t_qj4kxg1mdnmk1zb8q80000gn/T/shelf-prep-pr-my2e9h9l/schedule-preservation.mjs`.

The corrected native oracle/mutation run is the final runtime gate for this
driver refactor; its results are recorded below.

- Corrected run: **413 checks pass in both baseline executions**, with zero
  nondeterminism. All **23 mutations are killed by registered laws**, with zero
  gaps, crashes or unowned mutations. The report is not provisional.
- All 23 mutant keys from the preceding passing campaign remain killed; no
  production mutation keys changed. The original defect still fails under the
  temporal law, and both initial-state controls still fail under the settled law.
- Final report:
  `/private/var/folders/m3/r413t_qj4kxg1mdnmk1zb8q80000gn/T/blygger-worker-gaps-zh165F/results.json`.
- Final oracle SHA-256:
  `48c61f363a119771b499d509a1b4015d9ed29b424a1bc52ef9c044b3ec4625f1`.
  The model and production hashes remain `ad33f7f…` and `3755fba1…`, respectively.

S01, S02 and S03 are complete. The final prep-pr ledger accounts for nine
distinct items: six fixed and three separately retained duplicates. No required
finding or optional choice remains open. This is a local verification verdict;
the pushed head and required CI remain the later PR readiness gate.

## External review evaluation — 2026-11-30

The review found a real, pre-existing hidden-position bug and several lost
distinctions in the migrated oracle. They are repaired. It did not establish
that the original receipt fix was wrong. No further law decision is needed:
[the decision record](shelf-decisions.md) preserves Kyle Mathews' maintainer
role, exact merge/timing ruling, and explicit permission to create the oracle.
It also restores Venkat Rao's session-85 ceiling attribution.

This evaluation started on `c38e85884998fd7a58eacfe7d1d9cdb666b3515f`.
The raw review and append-only working ledger remain task-local. The table
below preserves every source claim and its final disposition. The
[portable evidence extract](shelf-review-evidence.json) contains the executed
RED, GREEN, counterexample, control results and source hashes. Historical
sections above are phase records, not instructions to reuse their temp paths.

### Law, experiment and inference

For every restricted replacement, references that do not resolve take no
visible slot around a hidden member. This follows from the API's quiet-drop
rule combined with its hidden-position guarantee. The model already applied
these rules in that order, but no history supplied an unresolved reference.
The grammar now crosses five caller classes, five unresolved states, three
hidden positions and three caller lists: **225 added histories**. The states
are withdrawn own, unknown own, missing imported, unretained tombstone and
missing subscription. Bad prefixes, bad tails and repeats distinguish the
bug family from a patch for only the reviewer's withdrawn example.

The extended oracle ran before production changed. On unchanged `c38e858`,
**631 checks passed and 20 failed**, all at `owner after`. With owner shelf
`[A, P]`, private P, and a restricted replacement `[W, A]`, withdrawn W
incorrectly moved P to produce `[P, A]`; the model requires `[A, P]`.
The same cause also affected unknown and unavailable imported references.
All seven restored real private-publish events passed in this corrected RED
run. An earlier fixture run omitted the item's mandatory revision and is
excluded from product RED evidence.

Production now resolves the deduplicated caller list before assigning visible
slots. One SQL predicate supplies resolution for reads, this normalization,
and the final atomic insert guard. The guard remains necessary when state
changes after normalization. The successful receipt still uses the merge's
captured hidden set, preserving the original complete-order repair.

| Law and authority | Reachable histories and real path | Required observation cuts | Sensitivity |
| --- | --- | --- | --- |
| Quiet drop, qualified identity and hidden positions; API Shelf contract | Five unresolved states crossed with callers, ranks, order and repeats; native local D1 through `createOwnerApi` GET/PUT shelf | Caller before, replacement reply, owner after, caller read, stale replay, owner save-back and saved-back owner read | Original unresolved-before-merge defect restored as an authored control; withdrawn eligibility and retained-tombstone controls |
| One complete ordering for overlapping save/private change; Kyle's recorded ruling | Both local D1 seams, private and tainted changes; SQL events plus seven real POST private-publish events across settled/overlapping histories | Publish receipt when applicable, seam, replacement reply and stored owner list judged together; subsequent read/replay use current visibility | Original fresh-reclassification control; hidden-receipt leak and qualified-origin controls |
| Conditional revision, exact conflict and raw request ceiling; existing API and prior oracle | Stale/current, revision-zero present/absent rows, repeated inputs at 1,000 and 1,001, capacity and hidden overflow | Reply status/code/message/current list/revision, refusal leaves owner state intact, replay and exact save-back | Conflict-message and dedup-before-validation calibration; both legal-first-save controls |

The repaired native run passes **651 checks in both baseline executions**,
with zero nondeterminism. Registered laws kill **all eight authored controls**:
the five existing controls and three for normalization/eligibility neighbors.
There are zero gaps, crashes or unowned results. This is a focused campaign,
not all possible operator mutations. All 403 old histories remain; 806
old/new model comparisons across both orderings agree after excluding the
newly observed conflict-message field. No previous model answer was weakened.

The model, grammar, driver and exact trace check encode each row within the
stated finite bounds. A negative control reaches its promised assertion for
each repaired behavior. The limits remain one replacement/replay/save-back,
five caller classes and two controlled D1 seams. Deployed replica behavior,
real-token authentication and arbitrary concurrent withdrawal are not claimed.
The ordinary build and **49 tests across five shelf/private suites** also pass.
Typecheck, changed-file ESLint, migration inventory and whitespace checks pass.

### Routine control gate and portable evidence

`pnpm run test:oracles:shelf` runs the whole reviewed authored-control roster.
The worker-oracles CI job runs that command and uploads its full reports as
`shelf-oracle-evidence`. Missing required controls and malformed patches fail.
After the generic runner succeeds, the shelf gate also requires every loaded
control exactly once with outcome `killed`; a missing, duplicate, unexpected,
unowned or crashed result fails. No source ownership loss can silently count
as success.

Independent review caught that last requirement in the first gate draft.
A controlled successful child with one `unowned` report result exited zero
before repair. The repaired gate accepts the actual eight-kill report and
rejects all five report corruptions above. Missing/malformed reports fail
through the same error path. Source re-review found no further issue.

Every new run allocates its own canonical system temp directory. CI retains
that directory until artifact upload; it does not use the RAM-temp wrapper
that deletes its output on exit. Earlier fixed stdout paths violated the
repository instruction. That historical fact cannot be undone; the new
command and evidence policy prevent reuse. Versioned extracts and named
decision quotations let reviewers inspect the evidence without this machine
or this chat. The local report links above remain historical provenance only.

The added work is one batched resolution SELECT for a nonempty restricted
merge containing hidden references, with indexed eligibility lookups per
deduplicated caller reference. It does not add per-entry round trips, polling
work, writes or GET statements. No deployed D1-insights measurement was taken.
The earlier no-added-read statement described only the original receipt fix;
it does not describe this subsequent normalization repair.

### Lossless finding account

| ID | Source claim | Technical verdict and evidence | Disposition / PR action | Lasting value |
| --- | --- | --- | --- | --- |
| A00 | Original API receipt fix adds no bug; review ran nothing | Consistent with the original RED/GREEN and current finite evidence. Source-only review cannot prove absence of all bugs. | `stale`: retain the original repair; repair the separately found pre-existing defect | Keep correctness claims bounded to actual experiments |
| B01 | Unresolved reference consumes a slot and shifts private P | Confirmed: 20 native owner-order failures on unchanged production; repaired GREEN and original-defect control | `fixed-now`: normalize before slot assignment | Cross eligibility with rank, caller, duplicates and qualified identity |
| B01-age | Defect predates this PR | The merge and insertion eligibility block are unchanged from the base; age does not excuse it | `duplicate` of B01, with age retained | Separate regression attribution from repair duty |
| L01-message | Migrated oracle stopped comparing the 409 message | Confirmed from the base driver; exact message observation and corruption calibration restored | `fixed-now` | Preserve all migrated public observations |
| L01-dedupe | Distinct oversized entries lost the before-dedup distinction | Confirmed; repeated 1,000/1,001 boundary histories and wrong-dedup calibration now run | `fixed-now` | Raw request size and stored unique size are separate |
| L02 | SQL-only private changes lost the real private-publish receiving path | Confirmed for this owner, although other suites still test publishing. Seven actual publish events now pass through the same model/check | `fixed-now` | Keep isolated schedule seams and actual route witnesses |
| L03-authority | Timing law was the agent's ruling alone | False authority premise: Kyle identified himself as maintainer and explicitly selected either complete ordering before code changed | `accepted-design`: preserve the adopted law and version its provenance | Do not reopen a settled maintainer decision |
| L03-docscope | Absolute private-access prose conflicts with save-first receipt timing | The comment omitted the approved operation-relative observation rule | `fixed-now`: clarify comment and link the decision; classifier unchanged | Visibility time must name its observation cut |
| L03-citation | Venkat's session-85 citation disappeared | Confirmed; source attribution restored and base source linked in the decision record | `fixed-now` | Retain earlier authority alongside the later timing decision |
| L04 | Helpers omitted from owns may never be mutated | Conditional concern refuted: installed ownership follows static references; nine executed helper mutations are killed by this shelf owner | `refuted`: no redundant owns declarations | Portable extract retains four visibleShelf, two shelfAs and three isOwn kills |
| L05 | Five authored controls lack a routine script or CI job | Confirmed at c38; new strict package/CI gate runs all eight and retains full results | `fixed-now` | Textual control drift and ownership loss must fail visibly |
| L06-evidence | Only machine-local logs and chat decisions support review | Confirmed accessibility gap; portable result extract and explicit named decisions now versioned, full future CI reports uploaded | `fixed-now` | Separate public evidence from local provenance |
| L06-paths | Fixed temp log paths violate instructions | Confirmed historical stdout-path violation; all new runs use unique directories and the canonical gate enforces that practice | `fixed-now` for future execution; historical violation acknowledged | Never reuse a fixed capture path |
| L07 | New tests require permission and the record omits it | The permission rule is real. Kyle explicitly requested the new shelf oracle before creation; the record now quotes that request | `accepted-design`: keep authorized files; repair provenance | Audit actual authorization, not its absence from one old note |
| N01 | Model filters before merge, production after; missing grammar connects them | Correct causal explanation shared with B01; now generated rather than only pinned | `duplicate` of B01 | Preserve the relational cause, not only the reported trace |
| N02 | Lost publish path/unrun controls resemble session-19 false-green checks | Useful analogy for L02/L05; the shelf API itself did run, so this does not show every check bypassed production | `duplicate` of L02/L05, with the limit retained | A real receiving witness and routine sensitivity gate serve different purposes |
| N03 | Venkat's new approval is required before merge | No cited rule reserves this client-contract decision to Venkat. The needed maintainer ruling already exists from Kyle | `refuted`: no new approval gate | Distinguish named prior authority from exclusive authority |

Three collateral items remain separate: **E01** restored-publish fixture
revision omission, **E02** invalid empty authored replacement, and **SG01**
the gate's initial acceptance of unowned results. All three are `fixed-now`;
their first failures are harness/gate evidence, not product RED or GREEN.

The final source audit accounts for **17 raw items: 9 fixed, 2 accepted-design,
2 refuted, 3 duplicates and 1 stale**. All three collateral items are fixed.
There is no confirmed-open item, deferred repair, or unresolved law decision.

### Reviewer assessment and readiness

Hire with reservations. The reviewer found a precise causal counterexample,
correctly separated its age from the PR's original fix, and found useful lost
observations and receiving-path coverage. The proposed normalization repair
was right but narrower than the required own/imported eligibility family.
The source-only review supplied no executed evidence, did not check ownership
semantics, and treated missing decision provenance as missing authorization.
Prioritizing a supposed Venkat-only approval above the reproducible rank bug
was not supported. The review was useful; its authority and tool assumptions
needed verification.

Local implementation and oracle repair are complete within the bounds above.
PR readiness still requires the final pushed head and its required CI; the
prior green c38 run cannot establish readiness for these new changes.
