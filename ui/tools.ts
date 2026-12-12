// Operations on a script's lines: search, rename, reorder, compare, reports and production.
import { characterName, layout, sceneNumbers } from './layout';
import { HIDDEN, type Line, type Script } from './model';

export interface Match { line: number; from: number; to: number }

export function findAll(lines: Line[], query: string, matchCase = false, wholeWord = false): Match[] {
  if (!query) return [];
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])` : escaped, matchCase ? 'gu' : 'giu');
  return lines.flatMap((l, line) => [...l.text.matchAll(re)].map((m) => ({ line, from: m.index, to: m.index + m[0].length })));
}

/** Replaces from the end so earlier positions stay true, and moves formatting with the text. */
export function replaceIn(line: Line, from: number, to: number, text: string): Line {
  const shift = text.length - (to - from);
  const move = (p: number) => (p <= from ? p : p >= to ? p + shift : from + text.length);
  const marks = line.marks?.map(([a, b, k]) => [move(a), move(b), k] as NonNullable<Line['marks']>[number]).filter(([a, b]) => b > a);
  return { ...line, text: line.text.slice(0, from) + text + line.text.slice(to), marks };
}

export function replaceAll(lines: Line[], matches: Match[], text: string): Line[] {
  const out = [...lines];
  for (const m of [...matches].reverse()) out[m.line] = replaceIn(out[m.line], m.from, m.to, text);
  return out;
}

const unique = (list: string[]) => [...new Set(list.filter(Boolean))].sort();
export const characters = (lines: Line[]) => unique(lines.filter((l) => l.type === 'character').map((l) => characterName(l.text)));
const HEADING = /^(INT\.?\/EXT\.?|I\/E\.?|INT\.?|EXT\.?|EST\.?)\s*(.*?)(?:\s+-\s+([^-]*))?$/;
export const location = (heading: string) => HEADING.exec(heading.toUpperCase())?.[2].trim() ?? '';
export const locations = (lines: Line[]) => unique(lines.filter((l) => l.type === 'scene').map((l) => location(l.text)));
export const times = (lines: Line[]) => unique(lines.filter((l) => l.type === 'scene').map((l) => HEADING.exec(l.text.toUpperCase())?.[3]?.trim() ?? ''));

/** Renames in character cues, and as a whole word everywhere else. */
export function renameCharacter(lines: Line[], from: string, to: string): Line[] {
  const matches = findAll(lines, from.trim(), false, true);
  return replaceAll(lines, matches, to.trim().toUpperCase()).map((l, i) => {
    // in running text keep the writer's capitals: MEERA stays caps, Meera stays Meera
    if (lines[i].type === 'character' || lines[i].type === 'scene') return l;
    return matches.filter((m) => m.line === i).reverse().reduce((line, m) => {
      const old = lines[i].text.slice(m.from, m.to);
      const name = old === old.toUpperCase() ? to.toUpperCase() : to[0].toUpperCase() + to.slice(1).toLowerCase();
      return replaceIn(line, m.from, m.to, name);
    }, lines[i]);
  });
}

export function renameLocation(lines: Line[], from: string, to: string): Line[] {
  return lines.map((l) => {
    if (l.type !== 'scene' || location(l.text) !== from.toUpperCase()) return l;
    const at = l.text.toUpperCase().indexOf(from.toUpperCase());
    return replaceIn(l, at, at + from.length, to.toUpperCase());
  });
}

/** [start, end) of each scene; lines before the first heading belong to no scene */
export function sceneRanges(lines: Line[]): [number, number][] {
  const starts = lines.flatMap((l, i) => (l.type === 'scene' ? [i] : []));
  return starts.map((s, n) => [s, starts[n + 1] ?? lines.length]);
}

export function moveScene(lines: Line[], from: number, to: number): Line[] {
  const ranges = sceneRanges(lines);
  if (from === to || !ranges[from] || !ranges[to]) return lines;
  const out = [...lines];
  const [start, end] = ranges[from];
  const moved = out.splice(start, end - start);
  const at = from < to ? ranges[to][1] - moved.length : ranges[to][0];
  out.splice(at, 0, ...moved);
  return out;
}

export interface Change { kind: 'same' | 'added' | 'removed'; line: Line }

/** longest common subsequence of lines, for comparing drafts */
export function compare(before: Line[], after: Line[]): Change[] {
  const same = (a: Line, b: Line) => a.type === b.type && a.text === b.text;
  let head = 0;
  while (head < before.length && head < after.length && same(before[head], after[head])) head++;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && same(before[before.length - 1 - tail], after[after.length - 1 - tail])) tail++;
  const a = before.slice(head, before.length - tail);
  const b = after.slice(head, after.length - tail);
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] = same(a[i], b[j]) ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
  const out: Change[] = after.slice(0, head).map((line) => ({ kind: 'same', line }));
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && same(a[i], b[j])) out.push({ kind: 'same', line: b[j] }), i++, j++;
    else if (i < a.length && (j >= b.length || table[(i + 1) * width + j] >= table[i * width + j + 1])) out.push({ kind: 'removed', line: a[i++] });
    else out.push({ kind: 'added', line: b[j++] });
  }
  return [...out, ...after.slice(after.length - tail).map((line) => ({ kind: 'same' as const, line }))];
}

export const countWords = (lines: Line[]) =>
  lines.filter((l) => !HIDDEN.includes(l.type)).reduce((n, l) => n + (l.text.match(/\S+/g)?.length ?? 0), 0);

export const eighths = (rows: number, perPage: number) => {
  const e = Math.max(1, Math.round((rows / perPage) * 8));
  return [Math.floor(e / 8) || '', e % 8 ? `${e % 8}/8` : ''].filter(Boolean).join(' ');
};

export function report(script: Script) {
  const result = layout(script);
  const speech = new Map<string, { lines: number; words: number; scenes: number }>();
  for (const name of characters(script.lines)) speech.set(name, { lines: 0, words: 0, scenes: result.scenes.filter((s) => s.characters.includes(name)).length });
  let speaker = '';
  let spoken = 0;
  for (const l of script.lines) {
    if (l.type === 'character') speaker = characterName(l.text);
    else if (l.type === 'dialogue' && speech.has(speaker)) {
      const words = l.text.match(/\S+/g)?.length ?? 0;
      speech.get(speaker)!.lines++;
      speech.get(speaker)!.words += words;
      spoken += words;
    } else if (l.type !== 'paren') speaker = '';
  }
  const places = new Map<string, number>();
  for (const s of result.scenes) if (location(s.heading)) places.set(location(s.heading), (places.get(location(s.heading)) ?? 0) + 1);
  const words = countWords(script.lines);
  return {
    pages: result.pages.length,
    words,
    // one page is about one minute
    minutes: result.pages.length,
    dialogue: words ? Math.round((spoken / words) * 100) : 0,
    scenes: result.scenes.map((s) => ({ ...s, length: eighths(s.rows, result.linesPerPage) })),
    characters: [...speech].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.words - a.words),
    locations: [...places].map(([name, scenes]) => ({ name, scenes })).sort((a, b) => b.scenes - a.scenes || a.name.localeCompare(b.name)),
  };
}

export function lockScenes(script: Script): Script {
  const numbers = sceneNumbers(script);
  return {
    ...script,
    lines: script.lines.map((l, i) => (numbers.has(i) ? { ...l, num: numbers.get(i) } : l)),
    settings: { ...script.settings, scenesLocked: true, sceneNumbers: script.settings.sceneNumbers === 'none' ? 'both' : script.settings.sceneNumbers },
  };
}

export function unlockScenes(script: Script): Script {
  return { ...script, lines: script.lines.map((l) => ({ ...l, num: undefined })), settings: { ...script.settings, scenesLocked: false } };
}

/** remembers where each page starts now */
export function lockPages(script: Script): Script {
  const unlocked = unlockPages(script);
  const { breaks, pages } = layout(unlocked);
  const lines = [...unlocked.lines];
  lines[0] = { ...lines[0], lock: { page: pages[0].label, at: 0 } };
  for (const b of breaks) lines[b.line] = { ...lines[b.line], lock: { page: b.label, at: b.from } };
  return { ...unlocked, lines, settings: { ...unlocked.settings, pagesLocked: true } };
}

export function unlockPages(script: Script): Script {
  return { ...script, lines: script.lines.map((l) => ({ ...l, lock: undefined })), settings: { ...script.settings, pagesLocked: false } };
}

export function startRevision(script: Script, date: string): Script {
  const set = script.settings.revision + 1;
  return { ...script, settings: { ...script.settings, revision: set, status: 'revision', revisions: [...script.settings.revisions, { set, date }] } };
}

/** whole-script edits (replace, rename, reorder, restore) carry the revision's mark too */
export function markRevised(before: Line[], after: Line[], set: number): Line[] {
  if (!set) return after;
  const added = new Set(compare(before, after).filter((c) => c.kind === 'added').map((c) => c.line));
  return after.map((l) => (added.has(l) ? { ...l, rev: set } : l));
}
