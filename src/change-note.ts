import { versionState } from './version-state.ts';
// Generated changelog notes — decision #40, spec §5.2 + §5.2.
//
// The studio drafts a note from the local diff between the published version
// and the working copy; the author sees it in the note field and may edit it
// before publishing. Drafting happens before publish, never inside it: publish
// stays network-free (#26), and a note nobody looked at is not "editable before
// publish".
//
// The one hard rule is depth (§5.2): **a note describes a change; it never
// reproduces withheld content.** Where the prior version is unpinned its text is
// private, so the note describes and MUST NOT quote it. Between two pinned
// versions nothing is withheld and the note may be as full as it likes. The
// prompt says so, and `quotesWithheld` checks it mechanically, because a prompt
// is a request and this is a rule.

import { complete, ProviderError, AiBudgetError, type ProviderFetchLike, platformProviderFetch } from "./ai/provider.ts";
import { getSettings, getVersion } from "./model.ts";
import { changelogLines, ownChangelog, ownerInstructions, capText } from "./changelog-summary.ts";
import { parseScopes, stripToOutput } from "./tk.ts";
import { parseComments } from "./comments.ts";
import type { Env, ItemRow } from "./types.ts";
import { withoutTangleMarkers } from "./tangle.ts";
import { CLASSIFY_QUESTION } from "./change-class.ts";
import { composeNote, type ChangeCategory } from "./change-category.ts";

/** A run this long, copied from removed text, counts as reproducing it. */
export const QUOTE_RUN_WORDS = 6;

// Apostrophes only inside a word: a quote mark around a run must not hide it.
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];

/**
 * Does `note` reproduce a run of `QUOTE_RUN_WORDS` words that the prior version
 * had and the new version does not? Text still present in the new version is
 * public after publish, so quoting it withholds nothing.
 */
export function quotesWithheld(note: string, prior: string, next: string): boolean {
  const n = words(note);
  if (n.length < QUOTE_RUN_WORDS) return false;
  const p = ` ${words(prior).join(" ")} `;
  const q = ` ${words(next).join(" ")} `;
  for (let i = 0; i + QUOTE_RUN_WORDS <= n.length; i++) {
    const run = ` ${n.slice(i, i + QUOTE_RUN_WORDS).join(" ")} `;
    if (p.includes(run) && !q.includes(run)) return true;
  }
  return false;
}

const SYSTEM = [
  "You write the changelog note for a new version of a short published piece of writing.",
  "The note is one or two plain sentences, under 200 characters, describing what changed",
  "between the previous version and the new one: what was added, cut, corrected, sharpened",
  "or reorganized. It is read in feed readers next to the new version, so write it for a",
  "reader, in the past tense, without praise and without restating the whole piece.",
  "Output ONLY the note text: no quotation marks around it, no preamble.",
].join(" ");

/** A note that summarizes the history to date (session 61): longer, because it covers every version. */
export const HISTORY_NOTE_MAX_CHARS = 400;

const SYSTEM_HISTORY = [
  "You write the changelog note for a new version of a short published piece of writing, and this",
  "note summarizes the piece's whole revision history to date, including the new version. You get",
  "the earlier versions' notes, oldest first, and the text of the previous and new versions. Write",
  `two to four plain sentences, under ${HISTORY_NOTE_MAX_CHARS - 40} characters: how the piece has`,
  "developed across its versions, ending with what this version changes. It is read in feed readers",
  "next to the new version, so write it for a reader, in the past tense, without praise and without",
  "restating the whole piece. Output ONLY the note text: no quotation marks around it, no preamble.",
].join(" ");

const WITHHELD =
  "The previous version is private. Describe the change in your own words and never quote, " +
  "paraphrase closely, or reproduce any wording that appears only in the previous version.";

/**
 * ROADMAP row 87: a node with no decision model (Settings' ai_model_classify
 * empty) has no classifier, so the changelog call judges the change itself and
 * leads the note with the same words, as composeNote writes them. The
 * classifier's criteria are the definitions, so both paths mean one thing by
 * each word. Off with change_category_in_note, like the classifier's prefix;
 * with a decision model the classifier decides and this asks nothing.
 */
export const CATEGORY_LEAD = [
  "Begin the note with one word for how much the change matters to someone who already read the previous version, then a colon:",
  ...Object.entries(CLASSIFY_QUESTION.criteria).map(([word, meaning]) => `"${word}" (${meaning})`),
  'For example "minor: Clarified the second paragraph."',
].join(" ");

const LEAD = /^\s*(typo|minor|major)\s*:\s*/i;

/** The drafted note's lead word and the note composed as the classifier's would be; a note without one is left as written. */
export function leadCategory(text: string): { category: ChangeCategory | null; note: string } {
  const m = LEAD.exec(text);
  if (!m) return { category: null, note: text };
  const category = m[1].toLowerCase() as ChangeCategory;
  return { category, note: composeNote(text.slice(m[0].length), category) };
}

export type DraftNoteResult =
  | { ok: true; note: string; model: string; pinnedPrior: boolean }
  | { ok: false; status: 400 | 409 | 422 | 429 | 502; error: string };

/** The working copy as it would publish: TK scopes stripped to their output. */
function publishableText(contentMd: string): string | null {
  // A `![[+ …]]` span is the author's words either way: kept, markers gone (tangling-plan §2.6).
  const comments = parseComments(withoutTangleMarkers(contentMd));
  if (comments.errors.length) return null;
  const { scopes, errors } = parseScopes(comments.text);
  if (errors.length || scopes.some((s) => s.output === null)) return null;
  return stripToOutput(comments.text, scopes).text;
}

export async function draftChangeNote(
  env: Env,
  item: ItemRow,
  fetchImpl: ProviderFetchLike = platformProviderFetch,
  opts: { history?: boolean } = {},
): Promise<DraftNoteResult> {
  if (item.version === 0) return { ok: false, status: 409, error: "a first version has no previous version to describe" };
  const prior = await getVersion(env.DB, item.id, item.version);
  if (!prior || versionState(prior) === "withdrawn") return { ok: false, status: 409, error: "the published version is a withdrawal; there is no previous text to compare" };
  const next = publishableText(item.content_md);
  if (next === null) return { ok: false, status: 400, error: "the working copy has TK scopes that are not publish-ready" };
  if (next === prior.content_md) return { ok: false, status: 409, error: "the working copy is the same as the published version" };

  const pinnedPrior = prior.pinned === 1;
  const settings = await getSettings(env.DB);
  const judge = !settings.ai_model_classify.trim() && settings.change_category_in_note;
  // History to date reads the earlier notes, which are public, and the same
  // two texts as a plain note; the depth rule below binds it unchanged.
  const history = opts.history
    ? [
        `Earlier versions' notes, oldest first:\n${changelogLines(await ownChangelog(env.DB, item.id))}`,
        ...ownerInstructions(settings.changelog_summary_prompt),
      ]
    : [];
  const user = [
    ...history,
    `Previous version (v${prior.version}${pinnedPrior ? ", pinned and public" : ", private"}):\n${prior.content_md}`,
    `New version (v${item.version + 1}):\n${next}`,
    ...(pinnedPrior ? [] : [WITHHELD]),
  ].join("\n\n");

  let result;
  try {
    const system = opts.history ? SYSTEM_HISTORY : SYSTEM;
    result = await complete(env, judge ? `${system} ${CATEGORY_LEAD}` : system, user, fetchImpl, "changelog");
  } catch (e) {
    if (e instanceof AiBudgetError) return { ok: false, status: 429, error: e.message };
    if (e instanceof ProviderError) return { ok: false, status: 502, error: e.message };
    throw e;
  }
  const raw = opts.history ? capText(result.text, HISTORY_NOTE_MAX_CHARS) : result.text.trim().replace(/^["“]|["”]$/g, "").trim();
  const note = judge ? leadCategory(raw).note : raw;
  if (!note) return { ok: false, status: 502, error: "the model returned an empty note" };
  if (!pinnedPrior && quotesWithheld(note, prior.content_md, next)) {
    return {
      ok: false,
      status: 422,
      error: "the drafted note reproduced wording from the unpublished previous version, which a note must not do (§5.2); draft again or write it yourself",
    };
  }
  return { ok: true, note, model: result.model, pinnedPrior };
}
