import type { Node } from 'prosemirror-model';
import { ELEMENTS, schema } from './schema';

export const toJSON = (doc: Node): string =>
  JSON.stringify({ version: 1, lines: doc.content.content.map((n) => ({ type: n.attrs.type, text: n.textContent })) });

export function fromJSON(json: string): Node {
  const data = JSON.parse(json);
  if (data?.version !== 1 || !Array.isArray(data.lines)) throw new Error('not a version 1 script');
  const lines = data.lines.map((l: { type: string; text: string }) => {
    if (!(ELEMENTS as readonly string[]).includes(l?.type) || typeof l.text !== 'string') throw new Error('bad line');
    return schema.node('line', { type: l.type }, l.text ? schema.text(l.text) : []);
  });
  const doc = schema.node('doc', null, lines);
  doc.check();
  return doc;
}

export const emptyDoc = () => schema.node('doc', null, [schema.node('line', { type: 'scene' })]);
