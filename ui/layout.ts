// One layout for screen page breaks, preview, print and every export.
// Courier is a fixed grid: 10 characters per inch, 6 lines per inch.
import { HIDDEN, REVISION_COLORS, type Element, type ElementStyle, type Line, type MarkKind, type Script } from './model';

export interface Row {
  /** column and line from the paper's top left corner */
  x: number;
  y: number;
  text: string;
  /** source line, -1 for headers, numbers and other furniture */
  line: number;
  marks?: [number, number, MarkKind][];
  highlight?: boolean;
}
export interface Page { label: string; rows: Row[]; revised: boolean }
export interface Break { line: number; from: number; label: string; more?: boolean; contd?: string }
export interface SceneInfo { line: number; heading: string; number: string; page: string; rows: number; characters: string[] }
export interface Layout { pages: Page[]; breaks: Break[]; scenes: SceneInfo[]; linesPerPage: number; columns: number }
export interface LayoutOptions { highlight?: string; onlyScenes?: number[]; anonymous?: boolean }

export const PAPER = { letter: [8.5, 11], a4: [8.27, 11.69] } as const;

/** Greedy wrap that breaks where the browser does: after spaces and hyphens. */
export function wrap(text: string, width: number): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf('\n', start);
    if (newline >= 0 && newline - start <= width) {
      out.push([start, newline]);
      start = newline + 1;
      continue;
    }
    if (text.length - start <= width) {
      out.push([start, text.length]);
      break;
    }
    let cut = -1;
    for (let i = start + width; i > start; i--) {
      if (text[i] === ' ' || (text[i - 1] === '-' && i <= start + width)) {
        cut = i;
        break;
      }
    }
    if (cut < 0) cut = start + width; // a word longer than the column
    let end = cut;
    while (end > start && text[end - 1] === ' ') end--;
    out.push([start, end]);
    start = cut;
    while (text[start] === ' ') start++;
  }
  return out.length ? out : [[0, 0]];
}

export const characterName = (text: string) => text.replace(/\s*\(.*$/, '').replace(/\s*\^$/, '').trim().toUpperCase();

interface Piece { line: number; from: number; type: Element; text: string; style: ElementStyle; rows: [number, number][]; rev: number; marks: [number, number, MarkKind][] }

function piece(script: Script, line: Line, index: number, from: number, to: number, text = line.text): Piece {
  const style = script.template.elements[line.type];
  const shown = style.caps ? text.slice(from, to).toUpperCase() : text.slice(from, to);
  const marks = (line.marks ?? [])
    .map(([a, b, k]) => [Math.max(a, from) - from, Math.min(b, to) - from, k] as [number, number, MarkKind])
    .filter(([a, b]) => b > a);
  return { line: index, from, type: line.type, text: shown, style, rows: wrap(shown, Math.round(style.width * 10)), rev: line.rev ?? 0, marks };
}

const height = (p: Piece) => (p.rows.length - 1) * (p.style.spacing ?? 1) + 1;
const SENTENCE_END = /[.!?…]["')\]”’]*(?=\s)|--(?=\s)/g;

/** Scene numbers: sequential until locked, then new scenes take letters (4A or A5). */
export function sceneNumbers(script: Script): Map<number, string> {
  const { scenesLocked, numberStyle } = script.settings;
  const out = new Map<number, string>();
  const used = new Set(script.lines.map((l) => (l.type === 'scene' ? l.num : undefined)));
  let count = 0;
  let last = 0;
  script.lines.forEach((line, i) => {
    if (line.type !== 'scene') return;
    let n: string;
    if (scenesLocked && line.num) {
      n = line.num;
      last = parseInt(line.num.replace(/\D/g, ''), 10) || last;
    } else if (scenesLocked) {
      let letter = 65;
      do {
        const c = String.fromCharCode(letter++);
        n = numberStyle === 'prefix' ? `${c}${last + 1}` : `${last}${c}`;
      } while (used.has(n) && letter < 91);
      used.add(n);
    } else n = script.template.letterScenes ? letters(count++) : String(++count);
    out.set(i, n);
  });
  return out;
}
const letters = (i: number): string => (i < 26 ? '' : letters(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

export function layout(script: Script, options: LayoutOptions = {}): Layout {
  const t = script.template;
  const [paperW, paperH] = PAPER[t.paper];
  const columns = Math.floor(paperW * 10);
  const perPage = Math.floor((paperH - t.top - t.bottom) * 6);
  const topRow = Math.round(t.top * 6);
  const numbers = sceneNumbers(script);
  const pages: Page[] = [];
  const breaks: Break[] = [];
  const scenes: SceneInfo[] = [];
  let page: Page;
  let y = 0;
  let autoNumber = 0;
  let lockedBase = '';
  let suffix = 0;

  function newPage(label?: string) {
    if (label) (lockedBase = label), (suffix = 0);
    else if (script.settings.pagesLocked && lockedBase) label = lockedBase + String.fromCharCode(65 + suffix++);
    else label = String(++autoNumber);
    autoNumber = Math.max(autoNumber, parseInt(label, 10) || 0);
    page = { label, rows: [], revised: false };
    pages.push(page);
    y = 0;
  }
  const breakAt = (line: number, from: number, label?: string, speech?: { name: string }) => {
    if (speech) put(`(MORE)`, t.elements.character.left, y, -1);
    newPage(label);
    breaks.push({ line, from, label: page.label, more: !!speech, contd: speech?.name });
    if (speech) put(`${speech.name} (CONT'D)`, t.elements.character.left, y++, -1);
  };
  const put = (text: string, left: number, row: number, line: number, extra: Partial<Row> = {}) =>
    page.rows.push({ x: Math.round(left * 10), y: topRow + row, text, line, ...extra });

  function emit(p: Piece, rows = p.rows, column?: ElementStyle) {
    const style = column ?? p.style;
    const width = Math.round(style.width * 10);
    rows.forEach(([a, b], i) => {
      const text = p.text.slice(a, b);
      const pad = style.align === 'right' ? width - text.length : style.align === 'center' ? Math.floor((width - text.length) / 2) : 0;
      const row = y + i * (style.spacing ?? 1);
      const marks = p.marks
        .map(([m, n, k]) => [Math.max(m, a) - a, Math.min(n, b) - a, k] as [number, number, MarkKind])
        .filter(([m, n]) => n > m);
      for (const [kind, on] of [['b', style.bold], ['i', style.italic], ['u', style.underline]] as const)
        if (on) marks.push([0, text.length, kind]);
      put(text, style.left + pad / 10, row, p.line, { marks, highlight: speaking !== '' && speaking === options.highlight?.toUpperCase() });
      if (p.rev && p.rev === script.settings.revision) {
        page.revised = true;
        put('*', paperW - 0.6, row, -1);
      }
    });
  }
  let speaking = '';

  // which lines print, after omissions and scene selection
  const printable: number[] = [];
  let sceneIndex = -1;
  let omitting = false;
  script.lines.forEach((line, i) => {
    if (line.type === 'scene') (sceneIndex++, (omitting = !!line.omitted));
    else if (line.type === 'newact') omitting = false;
    else if (omitting) return;
    if (HIDDEN.includes(line.type)) return;
    if (options.onlyScenes && !options.onlyScenes.includes(sceneIndex)) return;
    printable.push(i);
  });

  newPage(script.settings.pagesLocked ? script.lines.find((l) => l.lock)?.lock?.page : undefined);
  let lastSpeaker = '';
  let scene: SceneInfo | undefined;

  for (let k = 0; k < printable.length; k++) {
    const i = printable[k];
    const line = script.lines[i];
    const lock = script.settings.pagesLocked && !options.onlyScenes ? line.lock : undefined;

    if (line.type === 'pagebreak') {
      if (page!.rows.length) breakAt(i, 0);
      continue;
    }
    // a locked page starts here
    if (lock && lock.at === 0 && lock.page !== lockedBase && page!.rows.length) breakAt(i, 0, lock.page);
    if (((line.type === 'newact' && t.actNewPage) || (line.type === 'scene' && t.sceneNewPage)) && y > 0 && scene) breakAt(i, 0);

    if (line.type === 'character') {
      // gather the speech, and a dual speech beside it
      const group = [i];
      while (k + 1 < printable.length && ['paren', 'dialogue', 'lyrics'].includes(script.lines[printable[k + 1]].type)) group.push(printable[++k]);
      const name = characterName(line.text);
      const next = script.lines[printable[k + 1]];
      if (next?.type === 'character' && next.dual) {
        const beside = [printable[++k]];
        while (k + 1 < printable.length && ['paren', 'dialogue', 'lyrics'].includes(script.lines[printable[k + 1]].type)) beside.push(printable[++k]);
        dual(group, beside);
        lastSpeaker = '';
        continue;
      }
      speech(group, name);
      scene?.characters.push(name);
      lastSpeaker = name;
      continue;
    }

    speaking = '';
    if (line.type === 'scene') {
      lastSpeaker = '';
      scene = { line: i, heading: line.text.toUpperCase(), number: numbers.get(i)!, page: '', rows: 0, characters: [] };
      scenes.push(scene);
    } else if (line.type !== 'action') lastSpeaker = '';

    const text = line.type === 'scene' && line.omitted ? 'OMITTED' : line.text;
    const whole = piece(script, line, i, 0, text.length, text);
    const before = y === 0 ? 0 : whole.style.before;

    if (lock && lock.at > 0 && lock.at < text.length) {
      const head = piece(script, line, i, 0, lock.at);
      y += before;
      emit(head);
      y += height(head);
      breakAt(i, lock.at, lock.page);
      const tail = piece(script, line, i, lock.at, text.length);
      emit(tail);
      y += height(tail);
      continue;
    }

    // a heading stays with at least the next two lines
    let keep = 0;
    if (line.type === 'scene' || line.type === 'shot') {
      const next = script.lines[printable[k + 1]];
      if (next) keep = t.elements[next.type].before + 2;
    }
    if (y + before + height(whole) + keep <= perPage) {
      y += before;
    } else if (line.type === 'action' && split(whole, before)) {
      scene && (scene.rows += height(whole));
      continue;
    } else if (y > 0) {
      breakAt(i, 0);
    }
    if (line.type === 'scene') {
      scene!.page = page!.label;
      const where = script.settings.sceneNumbers;
      if (where === 'left' || where === 'both') put(scene!.number, 0.75, y, -1);
      if (where === 'right' || where === 'both') put(scene!.number, paperW - 1.1, y, -1);
    }
    flow(whole);
    scene && (scene.rows += before + height(whole));

    if (line.type === 'scene' && t.castList) {
      const cast: string[] = [];
      for (let j = i + 1; j < script.lines.length && script.lines[j].type !== 'scene'; j++)
        if (script.lines[j].type === 'character') cast.push(characterName(script.lines[j].text));
      const list = `(${[...new Set(cast)].join(', ')})`;
      if (cast.length) for (const [a, b] of wrap(list, 60)) put(list.slice(a, b), 1.5, y++, -1);
    }
  }

  /** place a piece, cutting it across pages only when it is taller than one */
  function flow(p: Piece) {
    let rows = p.rows;
    const step = p.style.spacing ?? 1;
    while (y + (rows.length - 1) * step + 1 > perPage) {
      const fit = Math.max(1, Math.floor((perPage - y - 1) / step) + 1);
      if (fit >= rows.length) break;
      emit(p, rows.slice(0, fit));
      rows = rows.slice(fit);
      breakAt(p.line, p.from + rows[0][0]);
    }
    emit(p, rows);
    y += (rows.length - 1) * step + 1;
  }

  /** split at a sentence end leaving two lines on each side */
  function split(p: Piece, before: number): boolean {
    const room = perPage - y - before;
    for (const at of sentenceEnds(p.text).reverse()) {
      const line = script.lines[p.line];
      const head = piece(script, line, p.line, p.from, p.from + at);
      const tail = piece(script, line, p.line, p.from + skipSpaces(p.text, at), p.from + p.text.length);
      if (head.rows.length >= 2 && tail.rows.length >= 2 && height(head) <= room) {
        y += before;
        emit(head);
        y += height(head);
        breakAt(p.line, tail.from);
        flow(tail);
        return true;
      }
    }
    return false;
  }

  function speech(group: number[], name: string) {
    speaking = name;
    const resumed = t.contd && lastSpeaker === name && !/CONT['’]D/i.test(script.lines[group[0]].text);
    const parts = group.map((i) => {
      const line = script.lines[i];
      const text = i === group[0] && resumed ? `${line.text} (CONT'D)` : line.text;
      return piece(script, line, i, 0, text.length, text);
    });
    const before = y === 0 ? 0 : parts[0].style.before;
    const total = parts.reduce((n, p) => n + height(p), 0);
    scene && (scene.rows += before + total);
    if (y + before + total <= perPage) y += before;
    else if (splitSpeech(parts, name, before)) return;
    else if (y > 0) breakAt(group[0], 0);
    for (const p of parts) {
      if (y + 2 > perPage && p !== parts[0] && total > perPage - 2) breakAt(p.line, 0, undefined, { name });
      flow(p);
    }
  }

  /** Dialogue splits only at a sentence end, with (MORE) below and (CONT'D) overleaf. */
  function splitSpeech(parts: Piece[], name: string, before: number): boolean {
    const room = perPage - y - before - 1; // one line for (MORE)
    for (let n = parts.length - 1; n > 0; n--) {
      const p = parts[n];
      if (p.type !== 'dialogue') continue;
      const above = parts.slice(0, n).reduce((sum, q) => sum + height(q), 0);
      const spoken = parts.slice(1, n).filter((q) => q.type === 'dialogue').reduce((sum, q) => sum + q.rows.length, 0);
      const line = script.lines[p.line];
      const ends = [...sentenceEnds(p.text), p.text.length];
      for (const at of ends.reverse()) {
        if (at === p.text.length && n === parts.length - 1) continue; // nothing would carry over
        const head = piece(script, line, p.line, 0, at);
        if (spoken + head.rows.length < 2 || above + height(head) > room) continue;
        y += before;
        for (const q of parts.slice(0, n)) (emit(q), (y += height(q)));
        emit(head);
        y += height(head);
        const rest = skipSpaces(p.text, at);
        const tail = rest < p.text.length ? [piece(script, line, p.line, rest, p.text.length)] : [];
        const carry = [...tail, ...parts.slice(n + 1)];
        breakAt(carry[0].line, carry[0].from, undefined, { name });
        for (const q of carry) flow(q);
        return true;
      }
    }
    return false;
  }

  function dual(left: number[], right: number[]) {
    speaking = '';
    const columns = [left, right].map((group, side) =>
      group.map((i) => {
        const line = script.lines[i];
        const base = 1.5 + side * 3.1;
        const [indent, width] = line.type === 'character' ? [0.8, 2.1] : line.type === 'paren' ? [0.4, 2.1] : [0, 2.9];
        const style = { ...t.elements[line.type], left: base + indent, width, spacing: 1 };
        const shown = style.caps ? line.text.toUpperCase() : line.text;
        return { ...piece(script, line, i, 0, line.text.length), style, text: shown, rows: wrap(shown, Math.round(width * 10)) };
      }),
    );
    for (const group of [left, right]) scene?.characters.push(characterName(script.lines[group[0]].text));
    const tall = Math.max(...columns.map((c) => c.reduce((n, p) => n + p.rows.length, 0)));
    const before = y === 0 ? 0 : 1;
    if (y + before + tall <= perPage) y += before;
    else if (y > 0) breakAt(left[0], 0);
    const start = y;
    for (const column of columns) {
      y = start;
      for (const p of column) (emit(p), (y += p.rows.length));
    }
    y = start + tall;
    scene && (scene.rows += before + tall);
  }

  // page numbers, headers, footers
  const revision = script.settings.revision ? REVISION_COLORS[script.settings.revision] : undefined;
  const date = script.settings.revisions.find((r) => r.set === script.settings.revision)?.date ?? '';
  const fill = (s: string, label: string) =>
    s.replace(/\{title\}/g, script.title.title).replace(/\{draft\}/g, script.title.draft)
      .replace(/\{author\}/g, options.anonymous ? '' : script.title.author).replace(/\{page\}/g, label);
  pages.forEach((p, n) => {
    const at = (text: string, left: number, row: number) => text && p.rows.push({ x: Math.round(left * 10), y: row, text, line: -1 });
    if (n > 0 || p.label !== '1') at(`${p.label}.`, paperW - 1 - (p.label.length + 1) / 10, 3);
    const header = [revision ? `${revision[0]} Revision ${date}` : '', fill(t.header, p.label)].filter(Boolean).join('  ');
    at(header, 1.5, 3);
    at(fill(t.footer, p.label), 1.5, Math.round(paperH * 6) - 4);
  });
  return { pages, breaks, scenes, linesPerPage: perPage, columns };
}

function sentenceEnds(text: string): number[] {
  return [...text.matchAll(SENTENCE_END)].map((m) => m.index + m[0].length);
}
function skipSpaces(text: string, at: number) {
  while (text[at] === ' ') at++;
  return at;
}

export function titleRows(script: Script, options: LayoutOptions = {}): Row[] {
  const [paperW, paperH] = PAPER[script.template.paper];
  const t = script.title;
  if (!t.title && !t.author && !t.contact) return [];
  const rows: Row[] = [];
  let y = Math.round(paperH * 2);
  const centre = (text: string, marks?: Row['marks']) => {
    for (const part of text.split('\n'))
      for (const [a, b] of wrap(part, 60)) {
        const s = part.slice(a, b);
        rows.push({ x: Math.round((paperW * 10 - s.length) / 2), y: y++, text: s, line: -1, marks });
      }
  };
  const title = t.title.toUpperCase();
  centre(title, [[0, title.length, 'u']]);
  if (!options.anonymous && t.author) {
    y += 3;
    centre(t.credit);
    y++;
    centre(t.author);
  }
  if (t.source) (y += 3), centre(t.source);
  const bottom = Math.round(paperH * 6) - 7;
  const block = (text: string, left: number) =>
    text.split('\n').forEach((s, i, all) => s && rows.push({ x: left, y: bottom - all.length + 1 + i, text: s, line: -1 }));
  if (!options.anonymous) block([t.contact, t.copyright].filter(Boolean).join('\n'), 15);
  block(t.draft, Math.round(paperW * 10) - 25);
  return rows;
}
