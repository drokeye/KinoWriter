import { expect, test } from 'vitest';
import { fromJSON, toJSON } from './script';

test('round-trips', () => {
  const json = '{"version":1,"lines":[{"type":"scene","text":"INT. ROOM - DAY"},{"type":"action","text":""}]}';
  expect(toJSON(fromJSON(json))).toBe(json);
});

test.each([
  'not json',
  '{"version":2,"lines":[]}',
  '{"version":1,"lines":[{"type":"haiku","text":"x"}]}',
  '{"version":1,"lines":[{"type":"action"}]}',
  '{"version":1}',
])('rejects %s', (bad) => expect(() => fromJSON(bad)).toThrow());
