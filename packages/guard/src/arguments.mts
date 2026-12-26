// What a function's call and set hand over as $1, $@ and $*: the commands that use them, read with those words in their place too.
import { CLI_FILES, CLI_PACKAGE, program, SPLIT } from '@cedarloom/config/guard-names';
import { charge } from './commands.mts';
import { filled, KEYWORDS, unwrap } from './unwrap.mts';

const PLACE = /^[1-9@*]$/;
const ALL = /\$\{?[@*]/;
const USES = /\$\{?[1-9@*]/;
const EXPANSION = /\$(?:([1-9@*]|[A-Za-z_]\w*)|\{([1-9@*]|[A-Za-z_]\w*)\})/g;
const ASSIGNED = /^([A-Za-z_]\w*)=(.*)$/s;
const DECLARES = new Set(['', 'declare', 'export', 'local', 'readonly', 'typeset']);
// shortcut: functions that call one another deeper than this are read no further, raise it where a session's own do.
const DEEPEST = 6;
type Values = Map<string, string[]>;

// A word with the values it uses in place of their names, as the shell splits it; one without a known value stays as it is. A name in a
// longer text stays too, as it may be another language's (GraphQL's $id).
function fillIn(word: string, values: Values): string[] {
  const bare = word.replaceAll(SPLIT, ''), all = /^\$(?:@|\{@\})$/.test(bare) ? values.get('@') : undefined;
  if (all) return all;
  const text = bare.replace(EXPANSION, (as: string, plain?: string, braced?: string) => {
    const name = plain ?? braced!;
    return PLACE.test(name) || !/[\s(]/.test(bare) ? values.get(name)?.join(' ') ?? as : as;
  });
  if (text === bare) return [word];
  return !word.includes(SPLIT) ? [text] : filled(text) ? [text + SPLIT] : text.split(/\s+/).filter(Boolean);
}
// The values with these words as the arguments, by their places and all of them. A word the shell fills in stays unknown, named by its place among all.
function hand(values: Values, args: string[]): Values {
  for (const name of [...values.keys()]) if (PLACE.test(name)) values.delete(name);
  for (const [k, arg] of args.slice(0, 9).entries()) if (!filled(arg)) values.set(`${k + 1}`, [arg]);
  for (const name of '@*') values.set(name, args.map((arg, k) => (filled(arg) ? `$${k + 1}` : arg)));
  return values;
}

/** The commands of a line, and behind them those that use an argument once more, with the words a function's call or set gives it. */
export function withArguments(calls: string[][]): string[][] {
  if (!calls.some((words) => words.some((w) => USES.test(w)))) return calls;
  // The commands of a body from its { on, with the } that closes it, which zsh takes at a command's end too.
  const body = (from: number) => {
    charge(calls.length);
    let depth = 0;
    const to = calls.findIndex((words, k) => {
      if (k < from) return false;
      const lead = words.findIndex((w) => !KEYWORDS.has(w));
      const braces = lead < 0 ? words : [...words.slice(0, lead), words.at(-1)];
      for (const w of braces) depth += w === '{' ? 1 : w === '}' ? -1 : 0;
      return depth <= 0;
    });
    return calls.slice(from, to < 0 ? undefined : to + 1);
  };
  // A function's name stands alone before its body, or behind the word function.
  const bodies = new Map(calls.flatMap((words, k) => {
    const [first = '', ...more] = words.filter((w) => !KEYWORDS.has(w));
    return calls[k + 1]?.[0] === '{' && first && (!more.length || first === 'function') ? [[more.at(-1) ?? first, body(k + 1)] as const] : [];
  }));
  const within = new Set([...bodies.values()].flat());
  const out = [...calls], seen = new Set<string>();
  const read = (list: string[][], values: Values, depth: number) => {
    for (const words of list) {
      charge(words.length);
      const given = words.flatMap((w) => fillIn(w, values));
      // Among all the arguments, one the shell fills in is read for the CedarLoom command alone, whose own words come first.
      const known = !words.some((w) => ALL.test(w)) || !values.get('@')?.some(filled) || given.some((w) => CLI_FILES.has(program(w)) || CLI_PACKAGE.test(w));
      if (known && (depth || words.some((w) => USES.test(w))) && given.join('\n') !== words.join('\n')) out.push(given);
      const run = unwrap(given);
      if (typeof run === 'string') continue;
      const [name = '', ...args] = run, commands = bodies.get(name), dashes = args.indexOf('--');
      if (DECLARES.has(name)) for (const w of given) { const [, to, value = ''] = ASSIGNED.exec(w.replaceAll(SPLIT, '')) ?? []; if (to) values.set(to, [value]); }
      if (name === 'shift') hand(values, (values.get('@') ?? []).slice(Number(args[0] ?? 1)));
      if (name === 'set' && (dashes >= 0 || /^[^-+]/.test(args[0] ?? ''))) hand(values, args.slice(dashes + 1));
      if (!commands || !args.length || depth >= DEEPEST) continue;
      const key = JSON.stringify([run, ...values]);
      charge(key.length);
      if (seen.has(key)) continue;
      seen.add(key);
      read(commands, hand(new Map(values), args), depth + 1);
    }
  };
  read(calls.filter((words) => !within.has(words)), new Map(), 0);
  return out;
}
