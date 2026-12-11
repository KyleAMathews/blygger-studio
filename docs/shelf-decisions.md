# Shelf contract decisions

This record preserves the authority and test-file permission used by the shelf
oracle. It does not introduce protocol rules.

## Existing shelf rules

Venkat Rao (GitHub `vgururao`), 2026-11-24, session 85: the shelf has no product
cap, but its stored list has a technical ceiling of 1,000 entries. Restricted
replacements preserve hidden entries and trim overflow from the caller's tail.
The earlier oracle records this authority at
[the base commit](https://github.com/blygger/blygger-studio/blob/3e018c414bbabef7c0caa4b7ea05cee5f149f372/test/private-scope.oracle.test.ts#L1074-L1078).
The [API contract](api.md#shelf) also requires quiet removal of unresolvable
references, first-position deduplication and conditional revision.

## Merge and timing decision

Kyle Mathews (GitHub `KyleAMathews`), 2026-11-30, identified his role directly:
“I'm a maintainer”. He replaced the earlier proposed whole-shelf refusal with
“merging is fine if there's private” and “it's just public in that case”. The
adopted rule lets a restricted token replace its visible portion while existing
hidden members retain their places.

For a private change overlapping a save, Kyle selected this exact answer:
“Allow either complete ordering: save first, or private change first.” A single
order must explain the receipt and stored membership together. It cannot be
selected independently for each observation. This decision preceded production
changes and is recorded in the oracle's law block and the
[PR description](https://github.com/blygger/blygger-studio/pull/214).

Visibility is evaluated at an operation's selected observation, rather than at
the later instant its bytes reach the caller. A successful save uses the same
captured visibility for its merge and receipt. A subsequent read applies its
own current visibility. The static private-item classifier remains unchanged.

## Permission for the oracle files

Before the files were created, Kyle instructed: “ok implement the shelf oracle
and get it reviewed before touching production code”. This authorizes
`test/shelf.oracle.test.ts` and its independent companion
`test/shelf-oracle-model.ts`. The oracle received review before production was
changed. Kyle then instructed implementation against that reviewed oracle and
approved the reviewed changes for PR publication.

These quotations came from the task conversation. This versioned record makes
the decisions and their named authority available to reviewers without access
to that conversation. The conversation itself is not presented as a public URL.
