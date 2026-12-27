import { expect, it } from 'vitest';
import { printable, printableStack } from './message-text.ts';

it('reports a line feed in an error message on the message line, so it adds no frame line', () => {
  const lines = printableStack(new Error('disk gone\n    at forged (/x.js:1:1)')).split('\n');
  expect(lines[0]).toBe('Error: disk gone\\u000a    at forged (/x.js:1:1)');
  expect(lines.slice(1).every((line) => /^ {4}at /.test(line))).toBe(true);
});

it("reports the cause chain and an AggregateError's errors to any depth, with each error's own fields", () => {
  const step = Object.assign(new Error('step'), { findings: [{ params: { path: { deep: '.claude/a.md' } } }] });
  const thrown = new Error('l1', { cause: new Error('l2', { cause: new AggregateError([step, 'gone'], 'l3') }) });
  const headers = printableStack(thrown)
    .split('\n')
    .filter((line) => !/^ {4}at /.test(line));
  expect(headers).toEqual([
    'Error: l1',
    '[cause]: Error: l2',
    '[cause]: AggregateError: l3',
    '[errors]: Error: step',
    '{"findings":[{"params":{"path":{"deep":".claude/a.md"}}}]}',
    '[errors]: gone',
  ]);
});

it('reports a message that is no string and a toJSON that gives undefined', () => {
  const thrown = Object.assign(new Error('x'), { message: 42, toJSON: () => undefined });
  expect(printableStack(thrown).split('\n')[0]).toBe('Error: 42');
  expect(printableStack({ toJSON: () => undefined })).toBe('[object Object]');
});

// The report's lines without its frames.
const headers = (thrown: unknown): string[] =>
  printableStack(thrown)
    .split('\n')
    .filter((line) => !/^ {4}at /.test(line));

const throwing = (property: string): Error =>
  Object.defineProperty(new Error('m'), property, {
    get: () => {
      throw new Error('getter');
    },
  });

it.each([
  ['a Symbol message', () => Object.assign(new Error('x'), { message: Symbol('s') }), ['[object Error]']],
  [
    'a null-prototype message',
    () => Object.assign(new Error('x'), { message: Object.create(null) }),
    ['[object Error]'],
  ],
  ['a throwing message getter', () => throwing('message'), ['[object Error]']],
  ['a throwing stack getter', () => throwing('stack'), ['Error: m']],
  ['a throwing cause getter', () => throwing('cause'), ['Error: m', '[cause]: [unreadable]']],
  [
    'an AggregateError whose errors is no array',
    () => Object.defineProperty(new AggregateError([], 'a'), 'errors', { value: 5 }),
    ['AggregateError: a'],
  ],
])('reports an error with %s without throwing', (_, thrown, expected) => {
  expect(headers(thrown())).toEqual(expected);
});

it('reports a line feed in the error name on the header line, so it adds no frame line', () => {
  const thrown = Object.assign(new Error('m'), { name: 'N\n    at fake (n.js:1:1)' });
  expect(headers(thrown)).toEqual(['N\\u000a    at fake (n.js:1:1): m', '{"name":"N\\n    at fake (n.js:1:1)"}']);
});

it('escapes a backslash that starts an escape-like text, so it reads apart from the escaped character', () => {
  expect([printable('\u202e'), printable('\\u202e'), printable('C:\\users')]).toEqual([
    '\\u202e',
    '\\u005cu202e',
    'C:\\users',
  ]);
});

it('escapes a lone surrogate', () => {
  expect(printable('a\ud800b')).toBe('a\\ud800b');
});
