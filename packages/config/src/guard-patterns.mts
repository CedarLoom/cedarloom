// The patterns of the guard's rules as data, and their matcher. Each judge of a forge holds the table of its rules (PATTERNS), and guard list
// shows it. What no glob can say stays code beside the table.
import { globMatcher } from '@cedarloom/shared/glob';
import type { PROVIDER_RULES, RuleProvider } from './guard-rules.mts';

// One pattern: every field it names must match, by globs (packages/shared/src/glob.mts). command: the program and its first words, one glob
// for each word, as the judge reads an alias; further words may follow. option: one option as written, beside its command. route: the path
// of a request, where a last /** also covers the path above it. method: the request's, HEAD read as GET; a route without one matches
// any method but GET. mutation: a GraphQL mutation's name, anywhere in a text that holds the word mutation.
export type Pattern = { command: string; option?: string } | { route: string; method?: string } | { mutation: string };
export type Patterns<P extends RuleProvider> = { [Id in keyof (typeof PROVIDER_RULES)[P]]?: Pattern[] };

/** A pattern for each command. */
export const commands = (...globs: string[]): Pattern[] => globs.map((command) => ({ command }));
/** A pattern for each route. */
export const routes = (...globs: string[]): Pattern[] => globs.map((route) => ({ route }));
/** A pattern for each GraphQL mutation. */
export const mutations = (...globs: string[]): Pattern[] => globs.map((mutation) => ({ mutation }));

const compiled = new Map<string, (text: string) => boolean>();
function fits(glob: string, text: string) {
  if (!/[*?]/.test(glob)) return glob === text;
  let matcher = compiled.get(glob);
  if (!matcher) {
    // The literal parts of the glob first, as few texts hold them all: a long command must not use up the hook's time. What follows a **/ that
    // stands for whole folders starts a part of the path, so it is looked for with the slash before it.
    const parts = glob.split(/(?<=^|[^*]\/)\*\*(?=\/)|\*\*\/|[*?]/), whole = globMatcher(glob);
    matcher = (name) => parts.every((part) => `/${name}`.includes(part)) && whole(name);
    compiled.set(glob, matcher);
  }
  return matcher(text);
}

/** Whether a call, its program and words, and its options as written, matches a pattern. */
export const commandIn = (patterns: Pattern[], words: string[], options: string[] = []) => patterns.some((p) => 'command' in p
  && p.command.split(' ').every((glob, i) => Boolean(words[i]) && fits(glob, words[i]!))
  && (p.option === undefined || options.some((option) => fits(p.option!, option))));

/** Whether a request, its path as decoded parts, matches a pattern. A slash inside a part, such as an encoded project path, splits none. */
export function routeIn(patterns: Pattern[], method: string, parts: string[]) {
  const path = parts.map((part) => part.replaceAll('/', '%2f')).join('/'), verb = method === 'HEAD' ? 'GET' : method;
  return patterns.some((p) => 'route' in p && (p.method === undefined ? verb !== 'GET' : fits(p.method, verb)) && fits(p.route, p.route.endsWith('/**') ? `${path}/` : path));
}

// The last texts read, each with its words and what the tables of patterns found in them: every request of a command is judged on the whole command too.
const reads = new Map<string, { words: Set<string>; found: Map<Pattern[], boolean> }>();
function read(text: string) {
  const known = reads.get(text) ?? { words: new Set(text.match(/\w+/g)), found: new Map<Pattern[], boolean>() };
  reads.delete(text);
  reads.set(text, known);
  return known;
}
/** Whether GraphQL texts hold a mutation a pattern names: a name counts anywhere in them, so nothing before its arguments hides it. */
export function mutationIn(patterns: Pattern[], texts: string[]) {
  const all = texts.map(read);
  // The texts of this request are the newest, so they stay, the whole command among them.
  for (const text of reads.keys()) {
    if (reads.size <= texts.length + 10) break;
    reads.delete(text);
  }
  return all.some(({ words }) => words.has('mutation')) && all.some(({ words, found }) => {
    const hit = found.get(patterns) ?? patterns.some((p) => 'mutation' in p && (words.has(p.mutation) || (p.mutation.includes('*') && [...words].some((word) => fits(p.mutation, word)))));
    found.set(patterns, hit);
    return hit;
  });
}
