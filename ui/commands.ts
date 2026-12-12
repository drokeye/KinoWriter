import { closeHistory } from 'prosemirror-history';
import { Fragment, Slice } from 'prosemirror-model';
import { Plugin, type Command } from 'prosemirror-state';
import { parseFountain } from './fountain';
import type { Element, Template } from './model';
import { schema } from './schema';
import { lineNode } from './script';
import { TEMPLATES } from './templates';

// the open script's template decides what Enter and Tab do
let template: Template = TEMPLATES[0];
export const useTemplate = (t: Template) => (template = t);

export const setType =
  (type: Element): Command =>
  (state, dispatch) => {
    const { from, to } = state.selection;
    const tr = state.tr;
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type === schema.nodes.line) tr.setNodeMarkup(pos, undefined, { ...node.attrs, type });
    });
    dispatch?.(tr);
    return true;
  };

export const tab: Command = (state, dispatch) =>
  setType(template.elements[state.selection.$from.parent.attrs.type as Element].tab)(state, dispatch);

export const enter: Command = (state, dispatch) => {
  // Enter starts a new undo step, so Ctrl+Z goes back line by line
  const tr = closeHistory(state.tr).deleteSelection();
  const { $from } = tr.selection;
  const line = $from.parent;
  const current = line.attrs.type as Element;
  // empty line: the UI opens the element picker instead
  if (state.selection.empty && !line.content.size && current !== 'pagebreak') return false;
  const atEnd = $from.parentOffset === line.content.size;
  const type = atEnd ? template.elements[current].enter : current;
  dispatch?.(tr.split($from.pos, 1, [{ type: schema.nodes.line, attrs: { type } }]).scrollIntoView());
  return true;
};

const SLUG = /^(int|ext|int\.?\/ext|i\/e)\.\s/i;

export const autoScene = new Plugin({
  appendTransaction(trs, _old, state) {
    if (!trs.some((tr) => tr.docChanged)) return null;
    const { $from } = state.selection;
    const line = $from.parent;
    // only as the prefix is typed, so a line the writer set back to Action stays Action
    const typed = line.textContent.slice(0, $from.parentOffset);
    if (line.attrs.type !== 'action' || !SLUG.test(typed) || !/^\S+\s$/.test(typed)) return null;
    return state.tr.setNodeMarkup($from.before(), undefined, { ...line.attrs, type: 'scene' });
  },
});

/** Plain text from another app: Fountain-style lines are recognised, the rest is action. */
export function pasteLines(text: string): Slice {
  const clean = text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  if (!clean.trim()) return Slice.empty;
  const lines = clean.includes('\n')
    ? parseFountain(clean, false).lines
    : [{ type: 'action' as const, text: clean }];
  return new Slice(Fragment.from(lines.map(lineNode)), 1, 1);
}
