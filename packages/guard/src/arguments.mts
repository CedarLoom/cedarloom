// What a function's call and set hand over as $1, $@ and $*: the commands that use them, read with those words in their place too.
import { CLI_FILES, CLI_PACKAGE, program, SPLIT } from '@cedarloom/config/guard-names';
import { charge, GIT_START } from './commands.mts';
import { filled, KEYWORDS, unwrap } from './unwrap.mts';

const PLACE = /^[1-9@*]$/;
const ALL = /\$\{?[@*]/;
const USES = /\$\{?[1-9@*]/;
const EXPANSION = /\$(?:([1-9@*]|[A-Za-z_]\w*)|\{([1-9@*]|[A-Za-z_]\w*)\})/g;
const NAME = /^[A-Za-z_]\w*$/;
const ASSIGNED = /^([A-Za-z_]\w*)=(.*)$/s;
const DECLARES = new Set(['', 'declare', 'export', 'local', 'readonly', 'typeset']);
// shortcut: functions nested deeper are read no further, and a loop past this many rounds is read once, without its value.
const DEEPEST = 6;
const MOST_ROUNDS = 48;
// What the names hold in a function's body, or outside of all: its own, undefined where unknown, before those of its caller. state: a number for all they hold.
type Values = { own: Map<string, string[] | undefined>; outer: Values | null; state: number };

function held(name: string, values: Values | null): string[] | undefined {
  for (let at = values; at; at = PLACE.test(name) ? null : at.outer) if (at.own.has(name)) return at.own.get(name);
  return undefined;
}
// The words a name holds, charged as each use writes them out: values that name each other grow without end.
function written(name: string, values: Values): string[] | undefined {
  const words = held(name, values);
  if (words) charge(words.reduce((sum, w) => sum + w.length + 1, 0));
  return words;
}
// A word with the values it uses in place of their names, as the shell splits it; one without a known value stays as it is. A name in a
// longer text stays too, as it may be another language's (GraphQL's $id).
function fillIn(word: string, values: Values): string[] {
  const bare = word.replaceAll(SPLIT, ''), all = /^\$(?:@|\{@\})$/.test(bare) ? written('@', values) : undefined;
  if (all) return all;
  const long = /[\s(]/.test(bare);
  const text = bare.replace(EXPANSION, (as: string, plain?: string, braced?: string) => {
    const name = plain ?? braced!;
    return PLACE.test(name) || !long ? written(name, values)?.join(' ') ?? as : as;
  });
  if (text === bare) return [word];
  charge(text.length);
  return !word.includes(SPLIT) ? [text] : filled(text) ? [text + SPLIT] : text.split(/\s+/).filter(Boolean);
}
// Hands these words over as the arguments, by their places and all of them. A word the shell fills in stays unknown, named by its place among all.
function hand(values: Values, args: string[]): Values {
  charge(args.length);
  for (let k = 0; k < 9; k++) values.own.set(`${k + 1}`, args[k] === undefined || filled(args[k]!) ? undefined : [args[k]!]);
  const all = args.map((arg, k) => (filled(arg) ? `$${k + 1}` : arg));
  for (const name of '@*') values.own.set(name, all);
  return values;
}
// The commands from one on up to the one that closes what it opens: change says how many each opens or closes. Null where none does.
function block(calls: string[][], from: number, change: (words: string[]) => number): string[][] | null {
  let depth = 0, to = from;
  for (; to < calls.length; to++) if ((depth += change(calls[to]!)) <= 0) break;
  charge(to - from);
  return to < calls.length ? calls.slice(from, to + 1) : null;
}
// The braces before a command's first word, and the } that zsh takes at its end.
function braces(words: string[]): number {
  const lead = words.findIndex((w) => !KEYWORDS.has(w));
  return (lead < 0 ? words : [...words.slice(0, lead), words.at(-1)]).reduce((sum, w) => sum + (w === '{' ? 1 : w === '}' ? -1 : 0), 0);
}
const loops = ([first]: string[]) => (first === 'do' ? 1 : first === 'done' ? -1 : 0);

/** The commands of a line, and behind them those that use an argument once more, with the words a function's call or set gives it. */
export function withArguments(calls: string[][]): string[][] {
  if (!calls.some((words) => words.some((w) => USES.test(w)))) return calls;
  // A function's name stands alone before its body, or behind the word function.
  const bodies = new Map(calls.flatMap((words, k) => {
    if (calls[k + 1]?.[0] !== '{') return [];
    const [first = '', ...more] = words.filter((w) => !KEYWORDS.has(w));
    return first && (!more.length || first === 'function') ? [[more.at(-1) ?? first, block(calls, k + 1, braces) ?? calls.slice(k + 1)] as const] : [];
  }));
  const within = new Set([...bodies.values()].flat());
  const out = [...calls], seen = new Set<string>(), states = new Map<string, number>();
  // The same changes lead to the same state, so a call with the same words there is read once.
  const change = (values: Values, name: string, words: string[]) => {
    const key = `${values.state} ${name} ${words.join('\n')}`;
    charge(key.length);
    values.state = states.get(key) ?? states.size + 1;
    states.set(key, values.state);
  };
  const set = (values: Values, name: string, word: string | undefined) => {
    change(values, name, word === undefined ? [] : [word]);
    values.own.set(name, word === undefined ? undefined : [word]);
  };
  // rounds: how often the loops around the list run it.
  const read = (list: string[][], values: Values, depth: number, rounds: number) => {
    for (let k = 0; k < list.length; k++) {
      const words = list[k]!;
      // What the line itself holds is charged where it is split.
      if (depth || rounds > 1) charge(words.length);
      const given = words.flatMap((w) => fillIn(w, values));
      // Among all the arguments, one the shell fills in is read for the CedarLoom command alone, and only behind a known first word.
      const cli = given.findIndex((w) => CLI_FILES.has(program(w)) || CLI_PACKAGE.test(w));
      const known = cli < 0 ? !words.some((w) => ALL.test(w)) || !held('@', values)?.some(filled) : !filled(given[cli + 1] ?? '');
      if (known && (depth || words.some((w) => USES.test(w))) && (given.length !== words.length || given.some((w, n) => w !== words[n]))) {
        // Judging a push starts git.
        if (given.some((w) => /\bpush\b/.test(w))) charge(GIT_START);
        out.push(given);
      }
      const run = unwrap(given);
      if (typeof run === 'string') continue;
      const [name = '', ...args] = run, commands = bodies.get(name), dashes = args.indexOf('--');
      if (name === 'for' && NAME.test(args[0] ?? '') && args[1] === 'in') {
        const loop = list[k + 1]?.[0] === 'do' ? block(list, k + 1, loops) : null, turns = args.slice(2);
        const few = loop && turns.length * rounds <= MOST_ROUNDS && !turns.some(filled);
        for (const turn of few ? turns : [undefined]) {
          set(values, args[0]!, turn);
          if (few) read(loop, values, depth, rounds * turns.length);
        }
        if (few) k += loop.length;
        continue;
      }
      if (DECLARES.has(name)) for (const w of given) { const [, to, value = ''] = ASSIGNED.exec(w.replaceAll(SPLIT, '')) ?? []; if (to) set(values, to, value); }
      const handed = name === 'shift' ? (held('@', values) ?? []).slice(Number(args[0] ?? 1)) : name === 'set' && (dashes >= 0 || /^[^-+]/.test(args[0] ?? '')) ? args.slice(dashes + 1) : null;
      if (handed) { hand(values, handed); change(values, '@', handed); }
      if (!commands || !args.length || depth >= DEEPEST) continue;
      const key = `${depth} ${values.state} ${rounds} ${run.join('\n')}`;
      charge(key.length);
      if (seen.has(key)) continue;
      seen.add(key);
      read(commands, hand({ own: new Map(), outer: values, state: values.state }, args), depth + 1, rounds);
    }
  };
  read(calls.filter((words) => !within.has(words)), { own: new Map(), outer: null, state: 0 }, 0, 1);
  return out;
}
