// The arguments of a command: the flags and positionals it takes, checked, and the names of repositories, issues and logins.
import { parseArgs } from 'node:util';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { ENTRY, entryOf } from '@cedarloom/watcher/queue';

// An attention entry's id (ENTRY_ID of the plugin's packages/watcher/src/attention-marks.mts): its kind, then its subject; never a flag or a space.
export const ENTRY_ID = /^[a-z][a-z-]*(?::[\x21-\x7E]{1,200})?$/;
// An owner's login.
export const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

export class Usage extends Error {}
// What a command takes: a flag alone, or a value, once unless multiple. A value is plain (not empty, not starting with -), text (not
// empty, not starting with --) or any. short: the flag is -n, not --n.
export type Spec = Record<string, { value?: 'plain' | 'text' | 'any'; multiple?: true; short?: true }>;
// The command's flags and positionals, checked against spec, in the order given; throws Usage(usage) for an unknown or repeated flag,
// a missing or empty value, an inline value (--since=7d), a -- and more than max positionals. literal: -- ends the flags and a
// positional may be empty; dash: a lone - is a positional.
export function scan(argv: string[], spec: Spec, usage: string, { max = 0, literal = false, dash = false } = {}) {
  const options = Object.fromEntries(Object.entries(spec).map(([name, o]) => [name, { type: o.value ? 'string' : 'boolean', ...(o.short ? { short: name } : {}) } as const]));
  const { tokens } = parseArgs({ args: argv, options, allowPositionals: true, strict: false, tokens: true });
  const given: [string, string | undefined][] = [], positionals: string[] = [];
  for (const t of tokens) {
    if (t.kind === 'option-terminator' && literal) continue;
    if (t.kind === 'positional') {
      if (!literal && (!t.value || (t.value === '-' && !dash))) throw new Usage(usage);
      positionals.push(t.value);
      continue;
    }
    if (t.kind === 'option-terminator') throw new Usage(usage);
    const o = Object.hasOwn(spec, t.name) ? spec[t.name] : undefined, v = t.value;
    // The argument is the flag alone: not --since=7d, not a group such as -fn, not the other spelling of a short or a long flag.
    if (!o || argv[t.index] !== (o.short ? '-' : '--') + t.name) throw new Usage(usage);
    if (!o.multiple && given.some(([name]) => name === t.name)) throw new Usage(`${t.rawName} given twice; ${usage}`);
    if (o.value ? v === undefined || (o.value !== 'any' && (!v || v.startsWith(o.value === 'plain' ? '-' : '--'))) : v !== undefined) throw new Usage(usage);
    given.push([t.name, v]);
  }
  if (positionals.length > max) throw new Usage(usage);
  const all = (name: string) => given.filter(([n]) => n === name).map(([, v]) => v ?? '');
  // The flags with their values as the command line spells them, in the order given.
  // inline: each value joined to its flag as --flag=value, so that a value starting with - is no flag.
  const forwarded = (skip: string[] = [], inline = false) => given.filter(([n]) => !skip.includes(n)).flatMap(([n, v]) => {
    const flag = (spec[n]?.short ? '-' : '--') + n;
    return v === undefined ? [flag] : inline ? [`${flag}=${v}`] : [flag, v];
  });
  return { positionals, has: (name: string) => given.some(([n]) => n === name), one: (name: string) => all(name).at(-1), all, forwarded };
}

export const repoArg = (value: string | undefined) => {
  if (!value || !REPO_NAME.test(value)) throw new Usage(`not a repository as owner/repo: ${value ?? '(none)'}`);
  return value;
};

// Refuses any other number of arguments than n.
export const exactly = (args: string[], n: number, command: string) => { if (args.length !== n) throw new Usage(`${command}: wrong number of arguments`); };
// An issue or a task as owner/repo#number.
export const issueArg = (value: string | undefined, what = 'an issue') => {
  if (!value || !ENTRY.test(value)) throw new Usage(`not ${what} as owner/repo#number: ${value ?? '(none)'}`);
  return value;
};
// The same, or an outside tracker's KEY-number.
export const entryArg = (value: string | undefined, what = 'an issue') => {
  if (!value || !entryOf(value)) throw new Usage(`not ${what} as owner/repo#number or KEY-number: ${value ?? '(none)'}`);
  return value;
};
