import { closeHistory } from 'prosemirror-history';
import { Fragment, Slice } from 'prosemirror-model';
import { Plugin, type Command } from 'prosemirror-state';
import { schema, type Element } from './schema';

// spec §8: [Enter gives, Tab gives]
const FLOW: Record<Element, [Element, Element]> = {
  scene: ['action', 'action'],
  action: ['action', 'character'],
  character: ['dialogue', 'paren'],
  paren: ['dialogue', 'dialogue'],
  dialogue: ['action', 'paren'],
  transition: ['scene', 'character'],
};

export const setType =
  (type: Element): Command =>
  (state, dispatch) => {
    const { from, to } = state.selection;
    dispatch?.(state.tr.setBlockType(from, to, schema.nodes.line, { type }));
    return true;
  };

export const tab: Command = (state, dispatch) =>
  setType(FLOW[state.selection.$from.parent.attrs.type as Element][1])(state, dispatch);

export const enter: Command = (state, dispatch) => {
  // Enter starts a new undo step, so Ctrl+Z goes back line by line
  const tr = closeHistory(state.tr).deleteSelection();
  const { $from } = tr.selection;
  const line = $from.parent;
  // empty line: the UI opens the element picker instead
  if (state.selection.empty && !line.content.size) return false;
  const current = line.attrs.type as Element;
  const atEnd = $from.parentOffset === line.content.size;
  const type = atEnd ? FLOW[current][0] : current;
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
    return state.tr.setNodeMarkup($from.before(), undefined, { type: 'scene' });
  },
});

export function pasteLines(text: string): Slice {
  const lines = text
    .split(/\r\n?|\n/)
    .map((l) => l.replace(/\t/g, ' ').trimEnd())
    .filter((l, i, all) => l || all.length === 1)
    .map((l) => schema.node('line', null, l ? schema.text(l) : []));
  return lines.length ? new Slice(Fragment.from(lines), 1, 1) : Slice.empty;
}
