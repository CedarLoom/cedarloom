// What a simple command runs behind its keywords, assignments and wrappers (sudo, env, xargs, flock and their kin): the words of the
// command, or the command line a wrapper gives to a shell.
import { FILLED, program, SPLIT } from '@cedarloom/config/guard-names';

// Programs that run the command after their own options; the options listed take a value as the next word.
const WRAPPERS = new Map(Object.entries({
  // Read letter by letter (VALUED).
  env: new Set(),
  sudo: new Set(),
  command: new Set(),
  exec: new Set(['-a']),
  builtin: new Set(),
  nohup: new Set(),
  time: new Set(['-f', '-o']),
  nice: new Set(['-n']),
  stdbuf: new Set(['-i', '-o', '-e']),
  watch: new Set(['-n', '--interval']),
  timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  // xargs' short options are read letter by letter (xargsOption).
  xargs: new Set(['--max-args', '--max-lines', '--max-procs', '--max-chars', '--delimiter', '--eof', '--arg-file', '--process-slot-var']),
  caffeinate: new Set(['-t', '-w']),
  setsid: new Set(),
  noglob: new Set(),
  nocorrect: new Set(),
  arch: new Set(['-arch', '-d', '-e']),
  // flock and script run the command after a file word (flock's lock, script's typescript), or a -c line.
  flock: new Set(['-w', '--wait', '--timeout', '-E', '--conflict-exit-code']),
  script: new Set(['-t', '-T', '-E', '--echo', '-I', '--log-in', '-O', '--log-out', '-B', '--log-io', '--log-timing', '-m', '--logging-format', '-o', '--output-limit']),
}));
/** Whether a program or keyword of this name stands before the command it runs. */
export const wraps = (name: string) => WRAPPERS.has(name) || KEYWORDS.has(name);
// The program of a call that stands for the folder an option starts another call in (calls.mts), which leaves the shell where it is.
export const IN_FOLDER = '\u0002in';
/** The options of a program that take a value, each letter and long name with what the value is: the folder the command runs in, a line it runs, or another. */
export type Valued = Record<string, 'folder' | 'line' | 'other'>;
const VALUED: Record<string, Valued> = {
  env: { C: 'folder', '--chdir': 'folder', S: 'line', '--split-string': 'line', u: 'other', '--unset': 'other', a: 'other', '--argv0': 'other', P: 'other', L: 'other', U: 'other' },
  sudo: { D: 'folder', '--chdir': 'folder', ...Object.fromEntries(['C', 'g', 'h', 'p', 'R', 'r', 'T', 't', 'U', 'u', '--chroot', '--close-from', '--command-timeout', '--group', '--host', '--other-user', '--prompt', '--role', '--type', '--user'].map((name) => [name, 'other'])) },
};
/** The words one option takes, 1 or 2 with its value, and that value: a bundled letter's is the rest of the word or the next one, and a long name may be shortened. */
export function option(word: string, next: string | undefined, valued: Valued): { take: number; is?: Valued[string] | undefined; value: string } {
  const read = (is: Valued[string] | undefined, given: string | undefined) => (is && given === undefined ? { take: 2, is, value: next ?? '' } : { take: 1, is, value: given ?? '' });
  if (word.startsWith('--')) {
    const [written = '', given] = word.split(/=(.*)/s);
    return read(valued[written] ?? (written.length > 2 ? valued[Object.keys(valued).find((name) => name.startsWith(written)) ?? ''] : undefined), given);
  }
  for (let k = 1; word.startsWith('-') && k < word.length; k++) if (valued[word[k]!]) return read(valued[word[k]!], word.slice(k + 1) || undefined);
  return read(undefined, undefined);
}
// A word the shell or a wrapper fills in at run time: xargs' and parallel's arguments, find's {}.
export const RUN_FILL = `$${SPLIT}`;
// GNU xargs' long options that take no value; it reads each long option by any unambiguous prefix too.
const XARGS_SWITCHES = new Set(['--null', '--no-run-if-empty', '--verbose', '--interactive', '--open-tty', '--exit', '--show-limits', '--help', '--version']);
// The words one xargs option takes (1, or 2 with its value) and the replace string it sets, read as GNU and BSD xargs read short
// options: bundled letters, a value attached or in the next word; -i, -e and -l take only an attached one.
function xargsOption(word: string, next: string | undefined): { take: number; replace?: string } {
  if (word.startsWith('--')) {
    const [written = '', value] = word.split(/=(.*)/s);
    const named = (names: ReadonlySet<string>) => [...names].filter((n) => n.startsWith(written));
    const values = named(WRAPPERS.get('xargs') as Set<string>);
    const switches = named(XARGS_SWITCHES);
    // A prefix of --replace; an ambiguous one GNU xargs refuses, so it runs nothing.
    if ('--replace'.startsWith(written) && written.length > 3 && !values.length && !switches.length) return { take: 1, replace: value || '{}' };
    return { take: values.length && value === undefined ? 2 : 1 };
  }
  for (let k = 1; k < word.length; k++) {
    const letter = word[k]!;
    const rest = word.slice(k + 1);
    if (letter === 'i') return { take: 1, replace: rest || '{}' };
    if ('el'.includes(letter)) return { take: 1 };
    if ('IJ'.includes(letter)) return rest ? { take: 1, replace: rest } : { take: 2, replace: next ?? '' };
    if ('adELnPsRS'.includes(letter)) return { take: rest ? 1 : 2 };
  }
  return { take: 1 };
}
// The shell line a flock or script -c option gives (also bundled after switches, -qc), or null. A bundle ends at a letter that takes
// a value (DASH_C_VALUES, from util-linux's option strings): the rest is its value.
const DASH_C_VALUES: Record<string, string> = { script: 'EIOBTmot', flock: 'wE' };
function dashC(name: string, word: string, next: string | undefined) {
  const long = /^--command(?:=(.*))?$/s.exec(word);
  if (long) return long[1] ?? next ?? '';
  if (!/^-[^-]/.test(word)) return null;
  for (let k = 1; k < word.length; k++) {
    if (word[k] === 'c') return word.slice(k + 1) || (next ?? '');
    if (DASH_C_VALUES[name]?.includes(word[k]!)) return null;
  }
  return null;
}
// Shell words that can stand before a command.
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}']);
export const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

// Whether the shell fills in part of a word: a substitution, a parameter expansion or a wrapper's argument.
export const filled = (word: string) => /[$`]/.test(word) || word.includes(FILLED) || word.includes(SPLIT);

// The words of the command a simple command runs after its keywords, assignments and wrappers, or the command line that env -S,
// watch, flock -c or script -c runs. xargs adds its input's words (RUN_FILL) at the end, or in place of its -I, -i, --replace or -J string.
// folders: gets each folder a wrapper's option starts the command in.
export function unwrap(words: string[], folders: string[] = []): string[] | string {
  let i = 0;
  let replace: string | null = null;
  let xargs = false;
  // xargs without a command runs echo.
  const filledIn = (rest: string[]) => !xargs || !rest.length ? rest : replace === null ? [...rest, RUN_FILL] : rest.map((w) => (w.includes(replace!) ? w.replaceAll(replace!, '$') + SPLIT : w));
  while (i < words.length) {
    const word = words[i] ?? '';
    const name = program(word);
    const takes = WRAPPERS.get(name), valued = VALUED[name];
    if (ASSIGNMENT.test(word) || KEYWORDS.has(word)) i++;
    else if (takes) {
      i++;
      while (i < words.length && ((words[i] ?? '').startsWith('-') || (valued && ASSIGNMENT.test(words[i] ?? '')) || (name === 'timeout' && /^\d/.test(words[i] ?? '')))) {
        // -- ends a wrapper's options.
        if (words[i] === '--') {
          i++;
          break;
        }
        if (valued) {
          const { take, is, value } = option(words[i] ?? '', words[i + 1], valued);
          i += take;
          if (is === 'folder') folders.push(value);
          // env reads the split string as words of its own, its options too, and the words after it.
          if (is === 'line') return ['env', value, ...words.slice(i)].join(' ');
          continue;
        }
        const line = name === 'flock' || name === 'script' ? dashC(name, words[i] ?? '', words[i + 1]) : null;
        if (line !== null) return line;
        if (name === 'xargs') {
          const option = xargsOption(words[i] ?? '', words[i + 1]);
          if (option.replace !== undefined) replace = option.replace;
          i += option.take;
          continue;
        }
        if (takes.has(words[i] ?? '')) i++;
        i++;
      }
      if (name === 'xargs') xargs = true;
      // watch runs its words as one sh -c line.
      if (name === 'watch') return words.slice(i).join(' ');
      if (name === 'flock' || name === 'script') {
        i++;
        const line = dashC(name, words[i] ?? '', words[i + 1]);
        if (line !== null) return line;
      }
    } else break;
  }
  return filledIn(words.slice(i));
}
