// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import { parseFountain, toFountain } from './fountain';
import { fromFdx, toDocx, toFdx, toHtml, toText, zip } from './formats';
import { layout, wrap } from './layout';
import type { Line, Script } from './model';
import { toPdf, unsupported } from './pdf';
import { docToLines, linesToDoc, newScript, parseScript, serialize } from './script';
import { TEMPLATES } from './templates';
import * as tools from './tools';

const make = (lines: Line[]): Script => ({ ...newScript(), lines });
const a = (text: string): Line => ({ type: 'action', text });
const scene = (text = 'INT. ROOM - DAY'): Line => ({ type: 'scene', text });
const speech = (name: string, text: string): Line[] => [{ type: 'character', text: name }, { type: 'dialogue', text }];
const text = (s: Script, page: number) => [...layout(s).pages[page].rows].sort((p, q) => p.y - q.y || p.x - q.x).map((r) => r.text);

test('wrap breaks at spaces and hyphens, and cuts words longer than the column', () => {
  const at = (s: string, w: number) => wrap(s, w).map(([x, y]) => s.slice(x, y));
  expect(at('one two three', 7)).toEqual(['one two', 'three']);
  expect(at('well-known fact', 8)).toEqual(['well-', 'known', 'fact']);
  expect(at('x'.repeat(10), 4)).toEqual(['xxxx', 'xxxx', 'xx']);
  expect(at('', 4)).toEqual(['']);
});

test('US metrics: columns and the 54-line page', () => {
  const s = make([scene(), ...speech('mo', 'Hi.'), { type: 'transition', text: 'cut to:' }]);
  const l = layout(s);
  expect(l.linesPerPage).toBe(54);
  expect(l.pages[0].rows.map((r) => [r.text, r.x])).toEqual([['INT. ROOM - DAY', 15], ['MO', 37], ['Hi.', 25], ['CUT TO:', 68]]);
});

test('a scene heading is never stranded at the foot of a page', () => {
  // 26 actions fill 51 rows, leaving room for the heading but not what follows it
  const s = make([...Array(26).fill(a('x')), scene(), a('next')]);
  expect(text(s, 0)).not.toContain('INT. ROOM - DAY');
  expect(text(s, 1).slice(0, 3)).toEqual(['2.', 'INT. ROOM - DAY', 'next']);
});

test('long dialogue splits at a sentence with MORE and CONT\'D', () => {
  const s = make([...Array(24).fill(a('x')), ...speech('MEERA', 'This sentence is a short one. '.repeat(10).trim())]);
  const l = layout(s);
  expect(text(s, 0).at(-1)).toBe('(MORE)');
  expect(text(s, 0).at(-2)).toMatch(/\.$/);
  expect(text(s, 1)[1]).toBe("MEERA (CONT'D)");
  expect(l.breaks[0]).toMatchObject({ label: '2', more: true, contd: 'MEERA' });
});

test('every row stays inside its page, however long the text', () => {
  const s = make([a('word '.repeat(2000)), ...speech('A', 'no sentence end '.repeat(400)), a('y'.repeat(5000))]);
  for (const page of layout(s).pages) for (const row of page.rows) expect(row.y).toBeLessThan(6 + 54);
});

test('same speaker after action is marked CONT\'D', () => {
  const s = make([...speech('MO', 'One.'), a('A beat.'), ...speech('MO', 'Two.')]);
  expect(text(s, 0)).toContain("MO (CONT'D)");
});

test('dual dialogue sits side by side', () => {
  const s = make([...speech('A', 'Left.'), { type: 'character', text: 'B', dual: true }, { type: 'dialogue', text: 'Right.' }]);
  const rows = layout(s).pages[0].rows;
  expect(rows.find((r) => r.text === 'Left.')!.y).toBe(rows.find((r) => r.text === 'Right.')!.y);
});

test('notes and synopses do not print; omitted scenes read OMITTED and keep their number', () => {
  let s = make([scene('INT. A - DAY'), { type: 'note', text: 'secret' }, a('one'), scene('INT. B - DAY'), a('two')]);
  s = tools.lockScenes(s);
  s.lines[3] = { ...s.lines[3], omitted: true };
  const rows = text(s, 0);
  expect(rows).toContain('OMITTED');
  expect(rows).not.toContain('two');
  expect(rows).not.toContain('secret');
  expect(rows.filter((r) => r === '2')).toHaveLength(2);
});

test('locked scenes: an inserted scene takes a letter', () => {
  const s = tools.lockScenes(make([scene('INT. A'), scene('INT. B')]));
  s.lines.splice(1, 0, scene('INT. NEW'));
  expect(layout(s).scenes.map((x) => x.number)).toEqual(['1', '1A', '2']);
});

test('locked pages: added text overflows into 1A and page 2 keeps its number', () => {
  let s = tools.lockPages(make(Array.from({ length: 40 }, (_, i) => a(`line ${i}`))));
  expect(layout(s).pages.map((p) => p.label)).toEqual(['1', '2']);
  s.lines.splice(1, 0, ...Array(6).fill(a('new')));
  expect(layout(s).pages.map((p) => p.label)).toEqual(['1', '1A', '2']);
});

test('revision: changed lines get an asterisk and only changed pages print', () => {
  const s = tools.startRevision(make([...Array(30).fill(a('x')), a('changed')]), 'today');
  s.lines[30] = { ...s.lines[30], rev: 1 };
  const l = layout(s);
  expect(l.pages.map((p) => p.revised)).toEqual([false, true]);
  expect(l.pages[1].rows.some((r) => r.text === '*')).toBe(true);
  expect(l.pages[1].rows.some((r) => r.text.startsWith('Blue Revision today'))).toBe(true);
});

test('multi-camera letters scenes and lists the cast', () => {
  const s = { ...make([scene(), ...speech('mo', 'Hi.')]), template: TEMPLATES[4] };
  expect(layout(s).scenes[0].number).toBe('A');
  expect(text(s, 0)).toContain('(MO)');
});

test('version 1 files open; unknown files do not', () => {
  const v1 = '{"version":1,"lines":[{"type":"scene","text":"INT. ROOM"}]}';
  expect(parseScript(v1).lines).toEqual([{ type: 'scene', text: 'INT. ROOM' }]);
  expect(() => parseScript('{"version":3,"lines":[]}')).toThrow(/newer/);
  expect(() => parseScript('{"version":2,"lines":[{"type":"haiku","text":""}]}')).toThrow();
  expect(() => parseScript('nope')).toThrow();
});

test('editor round-trip keeps marks and line data', () => {
  const lines: Line[] = [{ type: 'action', text: 'bold and plain', marks: [[0, 4, 'b']], rev: 2 }, { type: 'scene', text: 'INT', num: '4A', color: '#f00' }];
  expect(docToLines(linesToDoc(lines))).toEqual(lines);
  const s = make(lines);
  expect(parseScript(serialize(s))).toEqual(s);
});

const sample: Line[] = [
  scene(),
  { type: 'action', text: 'A very bold move.', marks: [[2, 11, 'b']] },
  ...speech('MEERA', 'Hello.'),
  { type: 'paren', text: '(beat)' },
  { type: 'dialogue', text: 'Again.' },
  { type: 'transition', text: 'CUT TO:' },
  { type: 'centered', text: 'THE END' },
  { type: 'note', text: 'fix this' },
];

test('Fountain round-trips', () => {
  const s = make(sample);
  s.title.title = 'Paper';
  const back = parseFountain(toFountain(s));
  expect(back.title.title).toBe('Paper');
  expect(back.lines).toEqual(sample);
});

test('FDX round-trips and names what it drops', () => {
  const out = toFdx(make(sample));
  expect(out.skipped).toEqual(['notes']);
  expect(fromFdx(out.text).lines).toEqual(sample.slice(0, -1));
  expect(() => fromFdx('<!DOCTYPE x><FinalDraft/>')).toThrow();
  expect(() => fromFdx('<html/>')).toThrow();
});

test('PDF has selectable text, a valid cross-reference table, and reports missing characters', () => {
  const pdf = new TextDecoder('latin1').decode(toPdf(make(sample)));
  expect(pdf).toContain('(INT. ROOM - DAY) Tj');
  const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
  expect(pdf.slice(xref, xref + 4)).toBe('xref');
  expect(unsupported(make([a('café — “ok”')]))).toEqual([]);
  expect(unsupported(make([a('சுபா')])).length).toBeGreaterThan(0);
});

test('DOCX, HTML and text carry the script and escape it', () => {
  const s = make([a('<b> & "q"')]);
  expect(new TextDecoder().decode(toDocx(s))).toContain('&lt;b&gt; &amp;');
  expect(toHtml(s)).toContain('&lt;b&gt;');
  expect(toText(make(sample))).toContain('MEERA');
  expect(zip([['a', 'b']]).slice(0, 4)).toEqual(new Uint8Array([80, 75, 3, 4]));
});

test('find, replace, rename, reorder, compare and report', () => {
  const lines: Line[] = [scene('INT. SHOP - DAY'), a('Meera waits. MEERA sits.'), ...speech('MEERA (O.S.)', 'Meera.'), scene('EXT. LANE - NIGHT'), a('end')];
  expect(tools.renameCharacter(lines, 'Meera', 'asha').map((l) => l.text).slice(1, 4)).toEqual(['Asha waits. ASHA sits.', 'ASHA (O.S.)', 'Asha.']);
  expect(tools.renameLocation(lines, 'shop', 'press')[0].text).toBe('INT. PRESS - DAY');
  expect(tools.replaceAll(lines, tools.findAll(lines, 'end'), 'fin').at(-1)!.text).toBe('fin');
  expect(tools.moveScene(lines, 1, 0)[0].text).toBe('EXT. LANE - NIGHT');
  expect(tools.moveScene(lines, 0, 1).map((l) => l.text).at(-1)).toBe('Meera.');
  expect(tools.compare(lines, [...lines.slice(0, -1), a('new')]).filter((c) => c.kind !== 'same').map((c) => c.kind)).toEqual(['removed', 'added']);
  const r = tools.report(make(lines));
  expect(r.characters[0]).toMatchObject({ name: 'MEERA', lines: 1, scenes: 1 });
  expect(r.locations.map((l) => l.name)).toEqual(['LANE', 'SHOP']);
});

test('a 150-page script lays out fast enough to follow typing', () => {
  const block = [scene(), a('She walks across the long room and stops by the window.'), ...speech('MO', 'We should go now. It is late.')];
  const s = make(Array.from({ length: 1200 }, () => block).flat());
  const start = performance.now();
  expect(layout(s).pages.length).toBeGreaterThan(130);
  expect(performance.now() - start).toBeLessThan(500);
});

test('replacing text during a revision marks only the lines that changed', () => {
  const before: Line[] = [scene(), a('one cat'), a('two dogs')];
  const after = tools.replaceAll(before, tools.findAll(before, 'cat'), 'fox');
  expect(tools.markRevised(before, after, 1).map((l) => l.rev)).toEqual([undefined, 1, undefined]);
  expect(tools.markRevised(before, after, 0)).toEqual(after);
});
