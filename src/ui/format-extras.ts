// The extended toolbar's edits (session 96): strikethrough, superscript,
// subscript, highlight, task lists, tables and image size. Pure functions over
// the text and a selection, returning a FormatEdit for applyEdit, so the
// browser's own undo takes each one back. Bold, italic and link reuse
// format-shortcuts.ts's formatEdit, the same edits as their keys.
import type { FormatEdit } from './format-shortcuts.ts';
import { parseImageSize } from '../image-size.ts';

/** Symmetric inline marks the renderer reads (src/markdown.ts). */
export type InlineMark = '~~' | '^' | '~' | '==';

/**
 * Wrap the selection in `mark`, or unwrap it when it is already wrapped, inside
 * or just outside the selection. With nothing selected, insert the pair and put
 * the caret between. Superscript and subscript cannot hold spaces, so spaces in
 * the selection are refused for them (null), rather than writing text that
 * renders as literal marks.
 */
export function markEdit(text: string, from: number, to: number, mark: InlineMark): FormatEdit | null {
  const n = mark.length, picked = text.slice(from, to);
  if (picked.length > 2 * n && picked.startsWith(mark) && picked.endsWith(mark)) {
    const inner = picked.slice(n, -n);
    return { from, to, insert: inner, start: from, end: from + inner.length };
  }
  if (text.slice(from - n, from) === mark && text.slice(to, to + n) === mark && !(mark === '~' && (text[from - n - 1] === '~' || text[to + n] === '~'))) {
    return { from: from - n, to: to + n, insert: picked, start: from - n, end: to - n };
  }
  if ((mark === '^' || mark === '~') && /\s/.test(picked)) return null;
  const insert = mark + picked + mark;
  return { from, to, insert, start: from + n, end: from + n + picked.length };
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text: string, at: number) => {
  const end = text.indexOf('\n', at);
  return end < 0 ? text.length : end;
};

const ITEM = /^(\s*)([-*+]|\d+[.)])( +)(\[[ xX]\] )?/;

/**
 * Task lists, line by line over the selected lines: a plain line becomes an
 * open task (`- [ ] `), a list item gains a box, an open box is ticked, and a
 * ticked one goes back to a plain item. One step per press, the same step for
 * every line, taken from the first line, so a selection moves together.
 */
export function taskEdit(text: string, from: number, to: number): FormatEdit {
  const start = lineStart(text, from), end = lineEnd(text, to > from && text[to - 1] === '\n' ? to - 1 : to);
  const lines = text.slice(start, end).split('\n');
  const first = ITEM.exec(lines[0]);
  const step = !first ? 'add' : !first[4] ? 'add' : first[4] === '[ ] ' ? 'tick' : 'clear';
  const next = lines.map((line) => {
    if (!line.trim()) return line;
    const m = ITEM.exec(line);
    if (!m) return step === 'add' ? `- [ ] ${line}` : line;
    const head = m[1] + m[2] + m[3], rest = line.slice(m[0].length);
    if (step === 'add') return `${head}[ ] ${rest}`;
    if (step === 'tick') return m[4] ? `${head}[x] ${rest}` : line;
    return `${head}${rest}`;
  }).join('\n');
  return { from: start, to: end, insert: next, start: start + next.length, end: start + next.length };
}

const cell = (s: string) => s.trim().replace(/\|/g, '\\|');

/**
 * A table. Selected tab-separated lines (a spreadsheet paste) become one, the
 * first line its header; otherwise a two-column skeleton goes in at the cursor
 * with its first header cell selected. Blank lines keep it its own block.
 */
export function tableEdit(text: string, from: number, to: number): FormatEdit {
  const picked = text.slice(from, to);
  const rows = picked.split('\n').filter((line) => line.trim()).map((line) => line.split('\t').map(cell));
  let body: string;
  let select: [number, number];
  if (rows.length && rows.some((r) => r.length > 1)) {
    const width = Math.max(...rows.map((r) => r.length));
    const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`;
    body = [line(rows[0]), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n');
    select = [body.length, body.length];
  } else {
    body = '| Column | Column |\n| --- | --- |\n|  |  |';
    select = [2, 8];
  }
  const before = from === 0 || text.slice(0, from).endsWith('\n\n') ? '' : text[from - 1] === '\n' ? '\n' : '\n\n';
  const after = to >= text.length || text.slice(to).startsWith('\n\n') ? '' : text[to] === '\n' ? '\n' : '\n\n';
  const insert = before + body + after;
  const at = from + before.length;
  return { from, to, insert, start: at + select[0], end: at + select[1] };
}

const IMAGE = /!\[[^\]\n]*\]\([^)\n]*\)/g;

/**
 * Size the image under the cursor (spec §16.10): `{width=N%}` after it, an
 * existing size replaced, or removed when `width` is null (full size). Null
 * when the cursor is not on an image on its line.
 */
export function imageSizeEdit(text: string, at: number, width: string | null): FormatEdit | null {
  const start = lineStart(text, at), end = lineEnd(text, at), line = text.slice(start, end);
  for (const m of line.matchAll(IMAGE)) {
    const imageEnd = start + m.index + m[0].length;
    const size = parseImageSize(text.slice(imageEnd, end));
    const sizeEnd = imageEnd + (size?.length ?? 0);
    if (at < start + m.index || at > sizeEnd) continue;
    const insert = width ? `{width=${width}}` : '';
    const caret = imageEnd + insert.length;
    return { from: imageEnd, to: sizeEnd, insert, start: caret, end: caret };
  }
  return null;
}
