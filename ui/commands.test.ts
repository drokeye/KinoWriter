import { expect, test } from 'vitest';
import { history, undo } from 'prosemirror-history';
import { EditorState, TextSelection, type Command } from 'prosemirror-state';
import { autoScene, enter, pasteLines, setType, tab } from './commands';
import { suggest } from './editor';
import type { Element } from './model';
import { schema } from './schema';

const line = (type: Element, text = '') => schema.node('line', { type }, text ? schema.text(text) : []);
const make = (type: Element, text = '', pos = text.length + 1) => {
  const doc = schema.node('doc', null, [line(type, text)]);
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos), plugins: [history(), autoScene] });
};
const run = (state: EditorState, cmd: Command) => {
  let next = state;
  const ok = cmd(state, (tr) => (next = state.apply(tr)));
  return { ok, state: next };
};
const lines = (s: EditorState) => s.doc.content.content.map((n) => [n.attrs.type, n.textContent]);

const flow: [Element, Element, Element][] = [
  // on, Enter gives, Tab gives
  ['scene', 'action', 'action'],
  ['action', 'action', 'character'],
  ['character', 'dialogue', 'paren'],
  ['paren', 'dialogue', 'dialogue'],
  ['dialogue', 'action', 'paren'],
  ['transition', 'scene', 'character'],
];

test.each(flow)('%s: Enter and Tab', (on, afterEnter, afterTab) => {
  expect(lines(run(make(on, 'x'), enter).state)).toEqual([[on, 'x'], [afterEnter, '']]);
  expect(lines(run(make(on, 'x'), tab).state)).toEqual([[afterTab, 'x']]);
});

test('Enter inside a line keeps the type', () => {
  expect(lines(run(make('dialogue', 'ab', 2), enter).state)).toEqual([['dialogue', 'a'], ['dialogue', 'b']]);
});

test('Enter on an empty line is left to the picker', () => {
  expect(run(make('action'), enter).ok).toBe(false);
});

test('setType changes the current line', () => {
  expect(lines(run(make('action', 'x'), setType('transition')).state)).toEqual([['transition', 'x']]);
});

const type = (text: string) => {
  let s = make('action');
  for (const ch of text) s = s.apply(s.tr.insertText(ch));
  return lines(s)[0][0];
};
test('INT. and EXT. make a scene heading', () => {
  expect(type('int. ')).toBe('scene');
  expect(type('EXT. ')).toBe('scene');
  expect(type('INT./EXT. ')).toBe('scene');
  expect(type('Interesting ')).toBe('action');
});

test('paste makes one line per text line, undone in one step', () => {
  const start = make('action');
  const pasted = start.apply(start.tr.replaceSelection(pasteLines('a one\r\nb two\n\nc three')));
  expect(lines(pasted)).toEqual([['action', 'a one'], ['action', 'b two'], ['action', 'c three']]);
  expect(lines(run(pasted, undo).state)).toEqual([['action', '']]);
});

test('pasting only blank lines pastes nothing', () => {
  expect(pasteLines('\n\n').content.size).toBe(0);
});

test('one undo takes back one line, not everything typed without a pause', () => {
  let s = make('action');
  s = s.apply(s.tr.insertText('one'));
  s = run(s, enter).state;
  s = s.apply(s.tr.insertText('two'));
  expect(lines(run(s, undo).state)).toEqual([['action', 'one']]);
});

test('suggestions finish names, places, times and extensions', () => {
  const lines = [
    { type: 'scene' as const, text: 'INT. SHOP - NIGHT' },
    { type: 'character' as const, text: 'MEERA' },
    { type: 'scene' as const, text: 'int. sh' },
    { type: 'character' as const, text: 'me' },
    { type: 'character' as const, text: 'MEERA (v' },
    { type: 'scene' as const, text: 'INT. SHOP - ' },
    { type: 'action' as const, text: 'me' },
  ];
  expect(suggest(lines, 2)).toEqual({ from: 5, items: ['SHOP'] });
  expect(suggest(lines, 3).items).toEqual(['MEERA']);
  expect(suggest(lines, 4)).toEqual({ from: 6, items: ['(V.O.)'] });
  expect(suggest(lines, 5).items).toContain('NIGHT');
  expect(suggest(lines, 6).items).toEqual([]);
});
