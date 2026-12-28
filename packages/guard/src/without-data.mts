// What a shell command may write once the text it only reads or writes out is gone (refusal.mts): the operands of a program that only reads, the source
// of a copy and the quoted here-document of a cat name no target.
import { lstatSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import { STEERS } from './commands.mts';
import { commandFolders, expand, from, home, lostFolder, whole } from './owner-files.mts';
import { readShell } from './read-shell.mts';
import { onlyReads } from './reads.mts';

// A path every shell takes as written, but for a ~ it starts with.
const PATH = /^(?:~$|(?:~\/)?(?![=-])[\w .,:/@%+=-]+$)/;
// A folder's parent in a path, which a folder the command makes may lead to.
const UP = /(?:^|\/)\.\.(?:\/|$)/;
// What stays of a command: plain words, closed quotes and operators, without brackets, comments, escapes or expansions; and a loop, which runs a program again after a write.
const PLAIN = /^(?:[\w \t\n.,:/@%+=~&;|<>-]|'[^']*'|"[^"$`\\]*")*$/, LOOP = /(?<![^\s;&|])do(?![^\s;&|])/;
const DEVICE = /^\/+(?:dev|proc)(?:\/|$)/i;
const WRITES = new Set(['>', '>>', '>|']);
// Commands that stay in the text as they are: they write no text, and a cd leads the paths after it.
const STAYS = new Set(['cd', 'mkdir']);
// Programs that start others by settings the command may have written, and the one that hands on a file's mode.
const ALONE = new Set(['git', 'rg', 'cp']);

/** A command without that text, its redirections, cd and mkdir calls left as they stand; the command as it is where another program runs in it, which
 * may run the text or a file that holds it, and where a target is a file that something may run already or that another name leads to. calls: its calls, as readCalls gives them. */
export function withoutData(command: string, calls: string[][], cwd: string, env: NodeJS.ProcessEnv): string {
  const read = readShell(command);
  if (!read || env['CDPATH'] || [...read.sets.keys()].some((name) => STEERS.test(`${name}=`))) return command;
  const start = resolve(home(env), expand(cwd, env)), folders = commandFolders(calls, start, env), lost = lostFolder(command, env);
  const fresh = (path: string) => { try { const at = lstatSync(path, { throwIfNoEntry: false }); return ![resolve(path), whole(path)].some((one) => DEVICE.test(one)) && (!at || (at.isFile() && at.nlink === 1 && !(at.mode & 0o111))); } catch { return false; } };
  const plain = (to: string) => { const path = expand(to, env); return PATH.test(to) && (isAbsolute(path) || !lost) && folders.every((folder) => fresh(from(folder, path))); };
  const cuts: { from: number; to: number; text: string }[] = [];
  const others = read.statements.filter(({ words: [name] }) => !STAYS.has(name ?? ''));
  const writers = others.filter(({ redirects }) => redirects.some(({ op, to }) => op.includes('>') && op !== '>&' && to !== '/dev/null'));
  let made = false;
  for (const { args, words, redirects } of read.statements) {
    const [name, ...rest] = words;
    if (words.includes(null)) return command;
    const texts = words as string[];
    if (name === 'cd' && (rest.length > 1 || !rest.every((to) => PATH.test(to!)))) return command;
    // A cd after an mkdir may lead to a folder that is not there yet, and on from there.
    if (name === 'cd' && made) return command;
    made ||= name === 'mkdir';
    if (STAYS.has(name ?? '')) continue;
    if (ALONE.has(name ?? '') && writers.length && others.length > 1) return command;
    if (name === 'cp') {
      if (redirects.length || rest.length < 2 || !rest.every((path) => PATH.test(path!) && !(made && UP.test(path!)))) return command;
      // The name of a source stays, as the copy takes it.
      for (const [i, { from, to }] of args.slice(1, -1).entries()) cuts.push({ from, to, text: `'${basename(rest[i]!)}'` });
      continue;
    }
    if (!onlyReads(args.map(({ from, to }) => command.slice(from, to)).join(' '), [texts])) return command;
    for (const [i, { from, to }] of args.entries()) cuts.push({ from, to, text: i ? '' : 'true' });
    // A quote that goes on in the next line stands where a here-document may start.
    if (redirects.some(({ doc }) => doc) && read.statements.some((one) => [...one.args, ...one.redirects.map(({ word }) => word)].some(({ from, to }) => command.slice(from, to).includes('\n')))) return command;
    for (const { fd, op, to, word, doc } of redirects) {
      // Another descriptor may lead a later redirection to its file.
      if (!/^[012]?$/.test(fd)) return command;
      if (doc?.quoted) cuts.push({ from: doc.from, to: doc.from + doc.body.length, text: '' });
      else if (to === null) return command;
      else if (op === '<' || op === '<<<') cuts.push({ from: word.from, to: word.to, text: '/dev/null' });
      else if (op === '>&' ? !/^[12]$/.test(to) : !WRITES.has(op) || (to !== '/dev/null' && (!plain(to) || (made && UP.test(to))))) return command;
    }
  }
  let out = '', at = 0;
  for (const { from, to, text } of cuts.toSorted((a, b) => a.from - b.from)) { out += command.slice(at, from) + text; at = to; }
  out += command.slice(at);
  return PLAIN.test(out) && !LOOP.test(out.replace(/'[^']*'|"[^"]*"/g, '')) ? out : command;
}
