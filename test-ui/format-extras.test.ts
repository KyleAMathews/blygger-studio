// The extended toolbar's edits (session 96, src/ui/format-extras.ts).
import { describe, expect, it } from 'vitest';
import type { FormatEdit } from '../src/ui/format-shortcuts.ts';
import { imageSizeEdit, markEdit, tableEdit, taskEdit, type InlineMark } from '../src/ui/format-extras.ts';
import { renderMarkdown } from '../src/markdown.ts';

/** `«` and `»` mark the selection; `|` a caret. Returns the result marked the same way, or null. */
function run(marked: string, edit: (text: string, from: number, to: number) => FormatEdit | null): string | null {
  const caret = marked.indexOf('|');
  const from = caret >= 0 ? caret : marked.indexOf('«');
  const to = caret >= 0 ? caret : marked.indexOf('»') - 1;
  const text = marked.replace(/[|«»]/g, '');
  const change = edit(text, from, to);
  if (!change) return null;
  const out = text.slice(0, change.from) + change.insert + text.slice(change.to);
  return change.start === change.end
    ? `${out.slice(0, change.start)}|${out.slice(change.start)}`
    : `${out.slice(0, change.start)}«${out.slice(change.start, change.end)}»${out.slice(change.end)}`;
}
const mark = (m: InlineMark) => (t: string, f: number, e: number) => markEdit(t, f, e, m);

describe('inline marks', () => {
  it.each([
    ['a «word» b', '~~', 'a ~~«word»~~ b'],
    ['x«2»', '^', 'x^«2»^'],
    ['H«2»O', '~', 'H~«2»~O'],
    ['a «big idea» b', '==', 'a ==«big idea»== b'],
    ['a |b', '==', 'a ==|==b'],
  ] as const)('wraps %s in %s', (input, m, output) => expect(run(input, mark(m))).toBe(output));

  it.each([
    ['a ~~«word»~~ b', '~~', 'a «word» b'],
    ['a «~~word~~» b', '~~', 'a «word» b'],
    ['x^«2»^', '^', 'x«2»'],
    ['a ==«hi»== b', '==', 'a «hi» b'],
  ] as const)('unwraps %s', (input, m, output) => expect(run(input, mark(m))).toBe(output));

  it('does not read strikethrough as a subscript to unwrap', () => {
    expect(run('a ~~«word»~~ b', mark('~'))).toBe('a ~~~«word»~~~ b');
  });

  it('refuses spaces in superscript and subscript, which would render as literal marks', () => {
    expect(run('«a b»', mark('^'))).toBeNull();
    expect(run('«a b»', mark('~'))).toBeNull();
  });

  it('writes what the renderer reads', () => {
    expect(renderMarkdown('x^2^ H~2~O ==hi== ~~no~~')).toBe('<p>x<sup>2</sup> H<sub>2</sub>O <mark>hi</mark> <s>no</s></p>\n');
  });
});

describe('task lists', () => {
  it('adds a box, ticks it, then clears it, one step per press', () => {
    expect(run('buy |milk', taskEdit)).toBe('- [ ] buy milk|');
    expect(run('- [ ] buy |milk', taskEdit)).toBe('- [x] buy milk|');
    expect(run('- [x] buy |milk', taskEdit)).toBe('- buy milk|');
    expect(run('- buy |milk', taskEdit)).toBe('- [ ] buy milk|');
    expect(run('1. |one', taskEdit)).toBe('1. [ ] one|');
  });

  it('moves selected lines together and keeps blank lines', () => {
    expect(run('«a\nb\n\n- c»', taskEdit)).toBe('- [ ] a\n- [ ] b\n\n- [ ] c|');
    expect(run('«- [ ] a\n- [ ] b»', taskEdit)).toBe('- [x] a\n- [x] b|');
  });

  it('renders as boxes', () => {
    expect(renderMarkdown('- [ ] a\n- [x] b')).toContain('<span class="task-box">☑</span> b');
  });
});

describe('tables', () => {
  it('inserts a skeleton as its own block, first header cell selected', () => {
    expect(run('intro\n|', tableEdit)).toBe('intro\n\n| «Column» | Column |\n| --- | --- |\n|  |  |');
    expect(run('|', tableEdit)).toBe('| «Column» | Column |\n| --- | --- |\n|  |  |');
    expect(run('a|\nb', tableEdit)).toBe('a\n\n| «Column» | Column |\n| --- | --- |\n|  |  |\n\nb');
  });

  it('turns a spreadsheet paste into a table, escaping pipes', () => {
    // Called directly: the helper's caret mark is a pipe.
    const text = 'Name\tAge\nAda\t36\nBo|b\t7';
    const change = tableEdit(text, 0, text.length);
    expect(change.insert).toBe('| Name | Age |\n| --- | --- |\n| Ada | 36 |\n| Bo\\|b | 7 |');
    expect(change.start).toBe(change.insert.length);
    expect(renderMarkdown(change.insert)).toContain('<td>Bo|b</td>');
  });
});

describe('image size', () => {
  const img = '![a](https://example.org/m.png)';
  const size = (w: string | null) => (t: string, f: number) => imageSizeEdit(t, f, w);

  it('adds, replaces and removes a width on the image under the cursor', () => {
    expect(run(`![a|](https://example.org/m.png) after`, size('33%'))).toBe(`${img}{width=33%}| after`);
    expect(run(`${img}{width=66%}|`, size('33%'))).toBe(`${img}{width=33%}|`);
    expect(run(`![|a](https://example.org/m.png){width=66% height=10}`, size(null))).toBe(`${img}|`);
  });

  it('is null away from an image', () => {
    expect(run('plain |text', size('33%'))).toBeNull();
    expect(run(`${img} and |more`, size('33%'))).toBeNull();
  });

  it('writes what the renderer bakes', () => {
    expect(renderMarkdown(`${img}{width=33%}`)).toContain('width="33%"');
  });
});
