import type { Node } from 'prosemirror-model';
import { defaultSettings, ELEMENTS, emptyTitle, type Line, type MarkKind, type Script } from './model';
import { schema } from './schema';
import { TEMPLATES } from './templates';

export const newScript = (template = TEMPLATES[0]): Script => ({
  version: 2,
  lines: [{ type: 'scene', text: '' }],
  title: emptyTitle(),
  notes: '',
  template: structuredClone(template),
  settings: defaultSettings(),
});

export const serialize = (script: Script): string => JSON.stringify(script, null, 1);

function checkLine(l: any): Line {
  if (!(ELEMENTS as readonly string[]).includes(l?.type) || typeof l.text !== 'string') throw new Error('bad line');
  return l as Line;
}

/** Reads version 1 and 2 files. Anything else throws, so it is never overwritten. */
export function parseScript(json: string): Script {
  const data = JSON.parse(json);
  if (!Array.isArray(data?.lines) || (data.version !== 1 && data.version !== 2))
    throw new Error(data?.version > 2 ? 'made by a newer version of KinoWriter' : 'not a KinoWriter script');
  const base = newScript();
  const lines: Line[] = data.lines.map(checkLine);
  if (!lines.length) lines.push({ type: 'action', text: '' });
  return {
    version: 2,
    lines,
    title: { ...base.title, ...data.title },
    notes: typeof data.notes === 'string' ? data.notes : '',
    template: data.template ? { ...base.template, ...data.template, elements: { ...base.template.elements, ...data.template.elements } } : base.template,
    settings: { ...base.settings, ...data.settings },
  };
}

const MARK: Record<string, MarkKind> = { bold: 'b', italic: 'i', underline: 'u' };
const NAME: Record<MarkKind, string> = { b: 'bold', i: 'italic', u: 'underline' };
const EXTRA = ['num', 'rev', 'omitted', 'dual', 'color', 'lock'] as const;

export function docToLines(doc: Node): Line[] {
  return doc.content.content.map((node) => {
    const line: Line = { type: node.attrs.type, text: node.textContent };
    for (const key of EXTRA) if (node.attrs[key]) (line as any)[key] = node.attrs[key];
    const marks: NonNullable<Line['marks']> = [];
    let at = 0;
    node.forEach((child) => {
      for (const mark of child.marks) marks.push([at, at + child.nodeSize, MARK[mark.type.name]]);
      at += child.nodeSize;
    });
    if (marks.length) line.marks = marks;
    return line;
  });
}

export function lineNode(line: Line): Node {
  // cut the text where formatting changes
  const cuts = [...new Set([0, line.text.length, ...(line.marks ?? []).flatMap(([a, b]) => [a, b])])]
    .filter((n) => n >= 0 && n <= line.text.length)
    .sort((a, b) => a - b);
  const texts = cuts.slice(0, -1).map((from, i) => {
    const marks = (line.marks ?? []).filter(([a, b]) => a <= from && b > from).map(([, , k]) => schema.marks[NAME[k]].create());
    return schema.text(line.text.slice(from, cuts[i + 1]), marks);
  });
  const attrs: Record<string, unknown> = { type: line.type };
  for (const key of EXTRA) if (line[key]) attrs[key] = line[key];
  return schema.node('line', attrs, texts);
}

export const linesToDoc = (lines: Line[]): Node =>
  schema.node('doc', null, (lines.length ? lines : [{ type: 'action', text: '' } as Line]).map(lineNode));
