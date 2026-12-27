// Whether a call only reads, by its program and git's subcommand.
import { program } from '@cedarloom/config/guard-names';
import { NAMED } from './read-shell.mts';
import { ASSIGNMENT, IN_FOLDER } from './unwrap.mts';

// A shell command that names an owner's file passes only when every call reads and no output goes to a file: a redirect other than to
// another descriptor or /dev/null counts as a write.
const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'rg', 'wc', 'ls', 'stat', 'file', 'jq', 'diff', 'cmp', 'shasum', 'sha256sum', 'md5', 'md5sum', 'test', '[', 'realpath', 'readlink', 'dirname', 'basename', 'echo', 'printf', 'cd', 'true', 'false', IN_FOLDER]);
// git's subcommands that only read, without --output, which writes the diff to a file.
const GIT_READS = new Set(['diff', 'log', 'show', 'status', 'blame', 'grep', 'ls-files']);
export const reads = (words: string[]) => READERS.has(program(words[0] ?? '')) || (program(words[0] ?? '') === 'git' && GIT_READS.has(words.slice(1).find((w) => !w.startsWith('-')) ?? '') && !words.some((w) => w.startsWith('--output')));

// Text whose words are the shell's: plain characters and closed quotes, without an escape, a here-document, an output to a file or anything the shell
// fills in but *.
const PLAIN = /^(?:[\w \t\n.,:/@%+=~&;|*-]|> ?(?:\/dev\/null|&[12])(?![^\s;|&])|'[^']*'|"[^"$`\\]*")*$/;
// Programs without an option that writes a file or starts a program.
const ONLY_READ = new Set(['cat', 'head', 'tail', 'wc', 'ls', 'grep', 'cd', 'echo', 'true', 'cut', 'tr', 'du', 'jq']);
// Programs that only read with these words alone. uniq writes its second operand, sed by -i and its w command, find by -delete, -exec and
// -fprint, and rg starts the program --pre or --hostname-bin names.
const FIND_TESTS = /^-(?:i?name|i?path|type|(?:max|min)depth|size|mtime|newer|empty|not|o|prune|print0?)$/;
const READS_WITH: Record<string, (args: string[]) => boolean> = {
  sort: (args) => args.every((w) => /^-[bdfghnruV]+$/.test(w)),
  uniq: (args) => args.every((w) => /^-[cdiu]+$/.test(w)),
  sed: ([quiet, script = '', ...files]) => quiet === '-n' && /^[\d,;$p]+$/.test(script) && !files.some((w) => w.startsWith('-')),
  find: (args) => args.every((w) => !w.startsWith('-') || FIND_TESTS.test(w)),
  rg: (args) => !args.some((w) => /^--(?:pre(?:=|$)|hostname-bin)/.test(w)),
};
// git in the folders its -C names. Another option before the subcommand may take the next word as its value, and -c may set a program that runs.
function gitReads(words: string[]) {
  let at = 1;
  while (words[at] === '-C' || words[at] === '--no-pager') at += words[at] === '-C' ? 2 : 1;
  const sub = words[at] ?? '';
  // --output writes a file, git grep's -O opens the files in a program, and --no-index, --textconv and --ext-diff ask for one the settings may
  // name. A * may stand for a file named like an option.
  return GIT_READS.has(sub) && !words.some((w) => w.includes('*') || /^--(?:ou|no-i|text|ext)/.test(w) || (sub === 'grep' && /^(?:-\w*O|--op)/.test(w)));
}
/** Whether a command only reads, by its text and its calls as written. A * outside quotes may stand for a file named like an option, so READS_WITH takes no word with one. */
export const onlyReads = (command: string, raw: string[][]) => {
  const globs = command.replace(/'[^']*'|"[^"]*"/g, '').includes('*');
  return PLAIN.test(command) && raw.every(([name = '', ...args]) => ONLY_READ.has(name) || (name === 'git' && gitReads([name, ...args])) || (Object.hasOwn(READS_WITH, name) && !(globs && args.some((w) => w.includes('*'))) && READS_WITH[name]!(args)));
};

// Text as PLAIN, outputs to files included, and its parts between ; & && || and line ends, a pipeline whole.
const PARTED = /^(?:[\w \t\n.,:/@%+=~&;|*>-]|'[^']*'|"[^"$`\\]*")*$/;
const PART = /(?:'[^']*'|"[^"]*"|>&|(?<!\|)\|(?!\|)|[^;&|\n'"])+/g;
/** A command with true in place of each part that only reads, so that a file those parts name does not count as one the others write; the command as it is
 * where a part may lead another one to that file: by a value or an expansion, a * or a builtin that sets something. read: the calls of a text as written. */
export function withoutReads(command: string, read: (text: string) => string[][]): string {
  if (!PARTED.test(command)) return command;
  let apart = true;
  const rest = command.replace(PART, (part) => {
    if (!part.trim()) return part;
    const raw = read(part);
    if (onlyReads(part, raw) && !raw.some(([name]) => name === 'cd')) return ' true ';
    apart &&= !part.replace(/'[^']*'|"[^"]*"/g, '').includes('*') && raw.every(([name = '']) => !ASSIGNMENT.test(name) && (!NAMED.has(name) || ONLY_READ.has(name)));
    return part;
  });
  return apart ? rest : command;
}
