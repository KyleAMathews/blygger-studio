// The extended toolbar (session 96): a "more" toggle at the end of the full
// editor's tool row, opening a second line of formatting buttons. Everything
// here is a text edit through applyEdit, so undo takes it back and the text box
// stays the single source of the markdown. Open or closed is remembered per
// device, like syntax help.
import type { ReactNode, RefObject } from 'react';
import { useState } from 'react';
import { Button } from './components.tsx';
import { Tooltip } from './primitives.tsx';
import { menu, toast } from './sheets.tsx';
import { applyEdit, formatEdit, type FormatEdit } from './format-shortcuts.ts';
import { imageSizeEdit, markEdit, tableEdit, taskEdit } from './format-extras.ts';

const OPEN_KEY = 'studio.moreToolsOpen';
function storedOpen() {
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

type Tool = { kind: string; glyph: ReactNode; label: string; title: string; /** null: refused (say `refused`); 'cancel': the person backed out, say nothing. */
  edit: (el: HTMLTextAreaElement) => FormatEdit | null | 'cancel' | Promise<FormatEdit | null | 'cancel'>;
  refused?: string;
};

const span = (el: HTMLTextAreaElement) => [el.value, el.selectionStart, el.selectionEnd] as const;

const TOOLS: Tool[] = [
  { kind: 'bold', glyph: <b>B</b>, label: 'bold', title: 'Bold (Cmd/Ctrl+B)', edit: (el) => formatEdit(...span(el), 'bold') },
  { kind: 'italic', glyph: <i>I</i>, label: 'italic', title: 'Italic (Cmd/Ctrl+I)', edit: (el) => formatEdit(...span(el), 'italic') },
  { kind: 'link', glyph: <u>a</u>, label: 'link', title: 'Link the selection (Cmd/Ctrl+K)', edit: (el) => formatEdit(...span(el), 'link') },
  { kind: 'strike', glyph: <s>S</s>, label: 'strikethrough', title: 'Strike through: ~~text~~', edit: (el) => markEdit(...span(el), '~~') },
  { kind: 'sup', glyph: <>x<sup>2</sup></>, label: 'superscript', title: 'Superscript: x^2^ (no spaces inside)', edit: (el) => markEdit(...span(el), '^'), refused: 'Superscript cannot hold spaces. Select a word or number.' },
  { kind: 'sub', glyph: <>x<sub>2</sub></>, label: 'subscript', title: 'Subscript: H~2~O (no spaces inside)', edit: (el) => markEdit(...span(el), '~'), refused: 'Subscript cannot hold spaces. Select a word or number.' },
  { kind: 'mark', glyph: <mark>H</mark>, label: 'highlight', title: 'Highlight: ==text==', edit: (el) => markEdit(...span(el), '==') },
  { kind: 'task', glyph: '☐', label: 'task list', title: 'Make the lines a task list; press again to tick, again to clear', edit: (el) => taskEdit(...span(el)) },
  { kind: 'table', glyph: '▦', label: 'table', title: 'Insert a table, or turn selected tab-separated lines (a spreadsheet paste) into one', edit: (el) => tableEdit(...span(el)) },
  {
    kind: 'image-size',
    glyph: '⤢',
    label: 'image size',
    title: 'Size the image under the cursor',
    refused: 'Put the cursor on an image first.',
    async edit(el) {
      const at = el.selectionStart;
      if (!imageSizeEdit(el.value, at, null)) return null;
      const chosen = await menu({
        title: 'Image size',
        rows: [
          { key: '33%', icon: '▫', label: 'small, a third of the width' },
          { key: '66%', icon: '◻', label: 'medium, two thirds' },
          { key: 'full', icon: '⬜', label: 'full width' },
        ],
      });
      if (!chosen) return 'cancel';
      return imageSizeEdit(el.value, at, chosen === 'full' ? null : chosen);
    },
  },
];

/** The toggle and, when open, the row; rendered inside the tool row, which wraps. */
export function MoreTools({ input, disabled }: { input: RefObject<HTMLTextAreaElement | null>; disabled?: boolean }) {
  const [open, setOpen] = useState(storedOpen);
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(OPEN_KEY, open ? '0' : '1');
    } catch {
      /* private mode: the choice lasts this page only */
    }
  };
  return (
    <>
      <Tooltip label={open ? 'Fewer formatting buttons' : 'More formatting: bold, italic, strike, sup, sub, highlight, tasks, tables, image size'}>
        <Button className="act tool more-tools-toggle" data-action="more-tools" aria-expanded={open} aria-controls="more-tools" onClick={toggle}>
          {open ? 'Aa ▴' : 'Aa ▾'}
          <span className="sr-only">more formatting</span>
        </Button>
      </Tooltip>
      {open ? (
        <div className="more-tools" id="more-tools" role="group" aria-label="more formatting">
          {TOOLS.map((tool) => (
            <Tooltip key={tool.kind} label={tool.title}>
              <Button
                className="act tool fmt"
                data-action={`fmt-${tool.kind}`}
                disabled={disabled}
                onClick={async () => {
                  const el = input.current;
                  if (!el) return;
                  const change = await tool.edit(el);
                  if (change === 'cancel') return;
                  if (change) applyEdit(el, change);
                  else if (tool.refused) toast(tool.refused);
                }}
              >
                <span aria-hidden="true">{tool.glyph}</span>
                <span className="sr-only">{tool.label}</span>
              </Button>
            </Tooltip>
          ))}
        </div>
      ) : null}
    </>
  );
}
