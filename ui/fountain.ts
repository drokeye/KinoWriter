// Fountain (fountain.io) in and out. Locks and revisions have no Fountain form.
import { emptyTitle, type Element, type Line, type MarkKind, type Script, type TitlePage } from './model';

const SLUG = /^(int|ext|est|int\.?\/ext|i\/e)[. ]/i;
const TITLE_KEYS: Record<string, keyof TitlePage> = {
  title: 'title', credit: 'credit', author: 'author', authors: 'author', source: 'source', 'draft date': 'draft', contact: 'contact', copyright: 'copyright',
};
const isCaps = (s: string) => /[A-Z]/.test(s) && s === s.toUpperCase();

/** **bold**, *italic*, _underline_ to marks. */
export function readEmphasis(raw: string): Pick<Line, 'text' | 'marks'> {
  let text = '';
  const marks: NonNullable<Line['marks']> = [];
  const open: Partial<Record<MarkKind, number>> = {};
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && '*_\\'.includes(raw[i + 1])) {
      text += raw[++i];
      continue;
    }
    const token = raw.startsWith('**', i) ? '**' : raw[i] === '*' || raw[i] === '_' ? raw[i] : '';
    const kind: MarkKind | undefined = token === '**' ? 'b' : token === '*' ? 'i' : token === '_' ? 'u' : undefined;
    // only a marker with a partner counts, so "2 * 3" stays as written
    if (kind && (open[kind] !== undefined || raw.indexOf(token, i + token.length) > i)) {
      if (open[kind] === undefined) open[kind] = text.length;
      else (marks.push([open[kind]!, text.length, kind]), delete open[kind]);
      i += token.length - 1;
    } else text += raw[i];
  }
  return marks.length ? { text, marks } : { text };
}

function writeEmphasis(line: Line, text: string): string {
  const at = new Map<number, string>();
  const token: Record<MarkKind, string> = { b: '**', i: '*', u: '_' };
  for (const [a, b, k] of line.marks ?? []) {
    at.set(a, (at.get(a) ?? '') + token[k]);
    at.set(b, token[k] + (at.get(b) ?? ''));
  }
  let out = '';
  for (let i = 0; i <= text.length; i++) {
    out += at.get(i) ?? '';
    if (i < text.length) out += '*_\\'.includes(text[i]) ? `\\${text[i]}` : text[i];
  }
  return out;
}

export function parseFountain(source: string, withTitle = true): { lines: Line[]; title: TitlePage } {
  const title = emptyTitle();
  let rows = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '').split('\n');
  if (withTitle && /^[A-Za-z ]+:/.test(rows[0] ?? '') && TITLE_KEYS[rows[0].split(':')[0].trim().toLowerCase()]) {
    const end = rows.findIndex((r) => !r.trim());
    let key: keyof TitlePage | undefined;
    for (const row of rows.slice(0, end < 0 ? rows.length : end)) {
      const found = /^([A-Za-z ]+):(.*)$/.exec(row);
      if (found) {
        key = TITLE_KEYS[found[1].trim().toLowerCase()];
        if (key) title[key] = found[2].trim();
      } else if (key) title[key] = `${title[key]}\n${row.trim()}`.trim();
    }
    rows = end < 0 ? [] : rows.slice(end + 1);
  }

  const lines: Line[] = [];
  let speaking = false;
  const push = (type: Element, raw: string, more: Partial<Line> = {}) => lines.push({ type, ...readEmphasis(raw), ...more });
  rows.forEach((raw, i) => {
    const s = raw.trim();
    const blankBefore = i === 0 || !rows[i - 1].trim();
    const textAfter = !!rows[i + 1]?.trim();
    if (!s) return void (speaking = false);
    let m: RegExpExecArray | null;
    if (speaking) {
      if (s.startsWith('~')) return void push('lyrics', s.slice(1).trim());
      return void push(s.startsWith('(') && s.endsWith(')') ? 'paren' : 'dialogue', s);
    }
    if (/^={3,}$/.test(s)) push('pagebreak', '');
    else if ((m = /^\[\[([\s\S]*)\]\]$/.exec(s))) push('note', m[1].trim());
    else if (s.startsWith('#')) push('section', s.replace(/^#+\s*/, ''));
    else if (s.startsWith('=')) push('synopsis', s.slice(1).trim());
    else if (s.startsWith('~')) push('lyrics', s.slice(1).trim());
    else if (s.startsWith('!')) push('action', s.slice(1));
    else if ((m = /^>\s*(.*?)\s*<$/.exec(s))) push('centered', m[1]);
    else if (s.startsWith('>')) push('transition', s.slice(1).trim());
    else if (SLUG.test(s) || /^\.(?!\.)/.test(s)) {
      const num = /\s*#([\w.-]+)#$/.exec(s);
      const heading = (num ? s.slice(0, num.index) : s).replace(/^\./, '');
      push('scene', heading, num ? { num: num[1] } : {});
    } else if (isCaps(s) && blankBefore && /TO:$/.test(s)) push('transition', s);
    else if (/^(END OF .*(ACT|TEASER|SHOW)|END OF ACT.*)$/.test(s) && blankBefore) push('endact', s);
    else if (/^(ACT (ONE|TWO|THREE|FOUR|FIVE|SIX|[IVX\d]+)|TEASER|COLD OPEN|TAG)$/.test(s) && blankBefore && !textAfter) push('newact', s);
    else if (blankBefore && textAfter && (s.startsWith('@') || isCaps(s.replace(/\(.*?\)/g, '')))) {
      const dual = s.endsWith('^');
      push('character', s.replace(/^@/, '').replace(/\s*\^$/, ''), dual ? { dual: true } : {});
      speaking = true;
    } else push('action', raw.trimEnd());
  });
  return { lines, title };
}

export function toFountain(script: Script, options: { anonymous?: boolean } = {}): string {
  const t = script.title;
  const names: [string, string][] = [
    ['Title', t.title], ['Credit', options.anonymous ? '' : t.author && t.credit], ['Author', options.anonymous ? '' : t.author],
    ['Source', t.source], ['Draft date', t.draft], ['Contact', options.anonymous ? '' : t.contact], ['Copyright', options.anonymous ? '' : t.copyright],
  ];
  const head = names.filter(([, v]) => v).map(([k, v]) => (v.includes('\n') ? `${k}:\n   ${v.replace(/\n/g, '\n   ')}` : `${k}: ${v}`));
  let out = head.length ? `${head.join('\n')}\n\n` : '';
  let omitted = false;
  let speaking = false;
  for (const line of script.lines) {
    if (line.type === 'scene' || line.type === 'newact') {
      if (omitted) out += '*/\n\n';
      omitted = !!line.omitted;
      if (omitted) out += '/*\n';
    }
    if (!line.text && line.type !== 'pagebreak') continue;
    let text = writeEmphasis(line, line.text);
    const inSpeech: boolean = speaking && ['paren', 'dialogue', 'lyrics'].includes(line.type);
    speaking = inSpeech || line.type === 'character';
    switch (line.type) {
      case 'scene':
        text = text.toUpperCase();
        if (!SLUG.test(text)) text = `.${text}`;
        if (script.settings.scenesLocked && line.num) text += ` #${line.num}#`;
        break;
      case 'character':
        text = text.toUpperCase();
        if (!isCaps(line.text.toUpperCase().replace(/\(.*?\)/g, ''))) text = `@${text}`;
        if (line.dual) text += ' ^';
        break;
      case 'paren':
        if (!text.startsWith('(')) text = `(${text})`;
        break;
      case 'transition':
        text = text.toUpperCase();
        if (!/TO:$/.test(text)) text = `> ${text}`;
        break;
      case 'centered': text = `> ${text} <`; break;
      case 'note': text = `[[${text}]]`; break;
      case 'section': text = `# ${text}`; break;
      case 'synopsis': text = `= ${text}`; break;
      case 'lyrics': text = `~${text}`; break;
      case 'pagebreak': text = '==='; break;
      case 'newact': case 'endact': case 'shot': text = text.toUpperCase(); break;
      case 'action':
        if (SLUG.test(text) || /^[.>#=~@!(]/.test(text) || isCaps(line.text)) text = `!${text}`;
        break;
    }
    if (!inSpeech && out && !out.endsWith('\n\n') && !out.endsWith('/*\n')) out += '\n';
    out += `${text}\n`;
  }
  if (omitted) out += '*/\n';
  return out;
}
