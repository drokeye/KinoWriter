import { Schema } from 'prosemirror-model';
import { ELEMENTS, LABELS, type Element } from './model';

export const schema = new Schema({
  nodes: {
    doc: { content: 'line+' },
    line: {
      content: 'text*',
      attrs: {
        type: { default: 'action' },
        num: { default: null },
        rev: { default: null },
        omitted: { default: null },
        dual: { default: null },
        color: { default: null },
        lock: { default: null },
      },
      defining: true,
      toDOM: (node) => {
        const { type, num, omitted, dual, color, rev } = node.attrs;
        return [
          'p',
          {
            class: [type, omitted && 'omitted', dual && 'dual', rev && 'revised'].filter(Boolean).join(' '),
            'data-t': LABELS[type as Element],
            'data-num': num,
            style: color ? `--scene:${color}` : null,
          },
          0,
        ];
      },
      parseDOM: [
        {
          tag: 'p',
          getAttrs: (p) => ({ type: ELEMENTS.find((t) => p.classList.contains(t)) ?? 'action' }),
        },
      ],
    },
    text: {},
  },
  marks: {
    bold: { toDOM: () => ['strong', 0], parseDOM: [{ tag: 'strong' }, { tag: 'b' }] },
    italic: { toDOM: () => ['em', 0], parseDOM: [{ tag: 'em' }, { tag: 'i' }] },
    underline: { toDOM: () => ['u', 0], parseDOM: [{ tag: 'u' }] },
  },
});
