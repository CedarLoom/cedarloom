// The front matter of a Markdown file as YAML 1.2 reads it, with the 1-based file line of each top-level key and how each value is written.
// It loads the bundled `yaml` package, so no file of the guard's imports may import this one (.github/scripts/plugin-boundary.mjs).
import { isMap, isNode, isScalar, isSeq, LineCounter, parseDocument, visit } from 'yaml';

// Empty front matter first: else its closing line would pass for text, and the body's first rule for the end.
export const FRONT_MATTER = /^---\n(?:---(?:\n|$)|([\s\S]*?)\n---(?:\n|$))/;
// How a value is written: a scalar by its style (PLAIN, QUOTE_DOUBLE, QUOTE_SINGLE, BLOCK_FOLDED, BLOCK_LITERAL), else MAP or SEQ.
export type FrontMatterError = { error: string; line: number | null };
export type FrontMatter = { data: Record<string, unknown>; lines: Record<string, number>; written: Record<string, string> };

// Without a prototype, a key such as `__proto__` is an own key like any other.
const record = <T,>() => Object.create(null) as Record<string, T>;

// The front matter of text, or the first error with its file line. No alias, no tag the core schema does not know and no key twice.
export function readFrontMatter(text: string): FrontMatter | FrontMatterError {
  const match = FRONT_MATTER.exec(text.replace(/\r\n/g, '\n'));
  if (!match) return { error: 'front matter missing', line: null };
  const lineCounter = new LineCounter();
  const doc = parseDocument(match[1] ?? '', { lineCounter, uniqueKeys: true });
  // An error is at the file line of the top-level key it falls in, or before.
  const fail = (message: string, offset: number) => {
    const keys = isMap(doc.contents) ? doc.contents.items.flatMap(({ key }) => (isScalar(key) && key.range && key.range[0] <= offset ? [key.range[0]] : [])) : [];
    return { error: `front matter: ${message}`, line: lineCounter.linePos(keys.at(-1) ?? offset).line + 1 };
  };
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (problem) return fail((problem.message.split('\n')[0] ?? '').replace(/ at line \d+, column \d+:?$/, ''), problem.pos[0]);
  let alias: number | undefined;
  visit(doc, { Alias(_key, node) { alias = node.range?.[0] ?? 0; return visit.BREAK; } });
  if (alias !== undefined) return fail('an alias is not supported', alias);
  const fm: FrontMatter = { data: record(), lines: record(), written: record() };
  if (doc.contents === null) return fm;
  if (!isMap(doc.contents)) return fail('is not a map of "key: value"', doc.contents.range?.[0] ?? 0);
  for (const { key, value } of doc.contents.items) {
    if (!isScalar(key) || typeof key.value !== 'string') return fail('a key is not a string', isScalar(key) ? (key.range?.[0] ?? 0) : 0);
    const at = key.range?.[0] ?? 0;
    try { fm.data[key.value] = isNode(value) ? value.toJS(doc) : null; } catch (e) { return fail((e as Error).message, at); }
    fm.lines[key.value] = lineCounter.linePos(at).line + 1;
    fm.written[key.value] = isScalar(value) ? (value.type ?? 'PLAIN') : isMap(value) ? 'MAP' : isSeq(value) ? 'SEQ' : 'PLAIN';
  }
  return fm;
}

// The front matter's values, or null when there is none or it cannot be read.
export const frontMatter = (text: string) => {
  const fm = readFrontMatter(text);
  return 'error' in fm ? null : fm.data;
};

// A boolean flag, undefined when absent. YAML reads `true` and `false` only (not yes, on or 1) as booleans.
export function flag(data: Record<string, unknown>, key: string) {
  const value = data[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new Error(`${key} must be a bare true or false, not ${String(value)}`);
  return value;
}
