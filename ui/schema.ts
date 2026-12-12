import { Schema } from 'prosemirror-model';

// order = Ctrl+1..6
export const ELEMENTS = ['scene', 'action', 'character', 'paren', 'dialogue', 'transition'] as const;
export type Element = (typeof ELEMENTS)[number];

export const LABELS: Record<Element, string> = {
  scene: 'Scene',
  action: 'Action',
  character: 'Character',
  paren: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
};

export const schema = new Schema({
  nodes: {
    doc: { content: 'line+' },
    line: {
      content: 'text*',
      marks: '',
      attrs: { type: { default: 'action' } },
      defining: true,
      toDOM: (node) => ['p', { class: node.attrs.type, 'data-t': LABELS[node.attrs.type as Element] }, 0],
      parseDOM: [
        {
          tag: 'p',
          getAttrs: (p) => ({ type: ELEMENTS.find((t) => p.classList.contains(t)) ?? 'action' }),
        },
      ],
    },
    text: {},
  },
});
