// The own rules of the config (guard.rules.custom-<name>, docs/plugins/guard.md#add-a-rule): which of them a command or a file write matches, by the
// calls the judges read. A part the shell fills in may be any text, so it matches whatever a rule names in its place. The config loader
// checks each rule's examples here too (settings-guard.mts).
import { existsSync, lstatSync, readdirSync, readlinkSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { program, RUNNERS, shown, SPLIT } from '@cedarloom/config/guard-names';
import type { OwnExample, OwnMatch, OwnRule, OwnText } from '@cedarloom/config/guard-rules';
import { diskFold } from '@cedarloom/shared/fold';
import { ANY_NAME, ANY_TEXT, globMatcher } from '@cedarloom/shared/glob';
import { plainCalls, readCalls } from './calls.mts';
import { freshBudget, GIT_VALUES, READINGS, SHELLS } from './commands.mts';
import { known } from './known-values.mts';
import { above, attached, cdTarget, expand, from, home, isFolder, patchFiles, places, readings, standing, toolPath } from './owner-files.mts';
import { reads } from './reads.mts';
import { ASSIGNMENT, IN_FOLDER, RUN_FILL, unwrap } from './unwrap.mts';

// The steps the own rules may take on one tool call, and on all examples of a config file: at most some hundred milliseconds. More refuses the call or the file.
const WORK = 5_000_000;
const SPENT = new Error('its own rules in guard.rules take too long on it: split the call, or give the rules fewer wildcards');
let left = WORK;
const charge = (n: number) => { if ((left -= n) < 0) throw SPENT; };
// The steps of one look at the disk.
const LOOK = 400;
const OPEN = new RegExp(`[${ANY_TEXT}${ANY_NAME}]`);
// A glob as fits reads it. start and end: its text up to the first wildcard and behind the last; holds: the longest text a match holds as it stands; matches: null without a wildcard.
type Glob = { text: string; start: string; end: string; holds: string; matches: ReturnType<typeof globMatcher> };
const compiled = new Map<string, Glob>();
function globOf(text: string): Glob {
  let glob = compiled.get(text);
  if (!glob) {
    const parts = text.split(/\*\*\/?|\*|\?/), start = parts[0]!, end = parts.at(-1)!, wild = text.slice(start.length, text.length - end.length);
    let matches: Glob['matches'] | undefined;
    // One * or ** is read by its two ends.
    const ends = parts.length === 2 && /^\*\*?$/.test(wild) ? (of: string) => of.length >= start.length + end.length && of.startsWith(start) && of.endsWith(end) && (wild === '**' || !of.slice(start.length, of.length - end.length).includes('/')) : null;
    compiled.set(text, glob = { text, start, end, holds: parts.reduce((a, b) => (b.length > a.length ? b : a)), matches: (of, spend) => (ends && !OPEN.test(of) ? ends(of) : (matches ??= globMatcher(text))(of, spend)) });
  }
  return glob;
}
// A text of a call, whose parts the shell fills in are ANY_TEXT or ANY_NAME. sure and last: what stands before the first of them and behind the last.
type Text = { text: string; sure: string; last: string };
const textOf = (text: string): Text => { const at = text.search(OPEN); return { text, sure: at < 0 ? text : text.slice(0, at), last: at < 0 ? text : text.slice(Math.max(text.lastIndexOf(ANY_TEXT), text.lastIndexOf(ANY_NAME)) + 1) }; };
// Whether text may fit glob.
function fits({ text: glob, start, end, holds, matches }: Glob, { text, sure, last }: Text): boolean {
  charge(2);
  if ((!start.startsWith(sure) && !sure.startsWith(start)) || (!end.endsWith(last) && !last.endsWith(end))) return false;
  if (sure === text && start === glob) return glob === text;
  charge(text.length >> 3);
  if (sure === text && !text.includes(holds)) return false;
  charge(20);
  return matches(text, charge);
}

// The end of what a $(, ${ or backtick opens at from, or -1 where a quote or another sign may hide it.
function closing(word: string, start: number, close: string): number {
  let depth = 1;
  for (let i = start; i < word.length; i++) {
    const c = word[i]!;
    if (c === close && --depth === 0) return i;
    if ('\'"\\#'.includes(c) || (close === '}' && '{$`'.includes(c))) return -1;
    if (close === ')' && c === '(') depth++;
  }
  return -1;
}
// A word with ANY_TEXT for each part the shell or a wrapper fills in; past one whose end is unsure, for the rest.
function open(word: string): string {
  if (!/[$`]/.test(word)) return word.replaceAll(SPLIT, '');
  let out = '';
  for (let i = 0; i < word.length; i++) {
    const c = word[i]!, next = word[i + 1];
    if (c !== '$' && c !== '`') { if (c !== SPLIT) out += c; continue; }
    const close = c === '`' ? '`' : next === '(' ? ')' : next === '{' ? '}' : '';
    const name = close ? '' : /^(?:[A-Za-z_]\w*|[=~^+]?[\d@*#?!$-]|[=~^+][A-Za-z_]\w*)/.exec(word.slice(i + 1, i + 257))?.[0] ?? '';
    // A $ that names nothing is one, unless a wrapper put it there for its input.
    if (!close && !name && !word.includes(SPLIT)) { out += c; continue; }
    out += ANY_TEXT;
    if (!close) { i += name.length; continue; }
    const end = closing(word, i + (close === '`' ? 1 : 2), close);
    if (end < 0) return out;
    i = end;
  }
  return out;
}

// The words the shell makes of one with a list in braces ({a,b}), as a quoted one is read too; past 50 the word is one it fills in.
function braced(word: string): string[] {
  let words = [word];
  for (let at = 0; at < words.length;) {
    const [, before = '', list, after = ''] = /^(.*?)\{([^{}\s'"`]*,[^{}\s'"`]*)\}(.*)$/s.exec(words[at]!) ?? [];
    if (list === undefined || words[at]!.endsWith('$', before.length)) at++;
    else words = [...words.slice(0, at), ...list.split(',').map((one) => before + one + after), ...words.slice(at + 1)];
    if (words.length > 50) return ['$@'];
  }
  return words.filter(Boolean);
}
// A word of a call. split: the shell may make several words of it, options among them.
type Word = Text & { word: string; split: boolean };
// A * of a command or an option goes past a /, which only a path has.
const flat = (text: string) => text.replaceAll('/', '\u0005');
const wordOf = (word: string): Word => { const read = open(word); return { ...textOf(flat(read)), word: read, split: word.includes(SPLIT) || /\$@|\$\{@|\[@\]/.test(word) }; };
const isOption = ({ text }: Word) => text.startsWith('-');
// Whether the word after k may be its value: k is an option without one.
const takes = (words: Word[], k: number) => k > 0 && isOption(words[k]!) && !words[k]!.text.includes('=') && words[k]!.text !== '--';

// An entry of a rule's match with its globs read. letter: that of a short option.
type Entry = { command: Glob[] | null; option: { whole: Glob; name: Glob; value: Glob | null; letter: string | null } | null; path: string | undefined };
function entryOf({ command, option, path }: OwnMatch): Entry {
  const [first = '', ...rest] = command?.split(' ') ?? [], cut = option?.indexOf('=') ?? -1, name = cut < 0 ? option ?? '' : option!.slice(0, cut);
  return {
    command: command === undefined ? null : [program(first), ...rest].map((word) => globOf(flat(word))),
    option: option === undefined ? null : { whole: globOf(flat(option)), name: globOf(flat(name)), value: cut < 0 ? null : globOf(flat(option.slice(cut + 1))), letter: /^-[^-*?]$/.test(name) ? name[1]! : null },
    path,
  };
}

// A call by its program and its words, the program first.
type Form = { name: Text; words: Word[] };
const formOf = (words: Word[]): Form => ({ name: textOf(flat(program(words[0]?.word ?? ''))), words });
// Whether a call is of the program and first words that globs name. Options between them are passed over, each alone and with the word after it.
function commandFits([first, ...globs]: Glob[], { name, words }: Form): boolean {
  if (!words.length || (!words[0]!.split && !fits(first!, name))) return false;
  if (words[0]!.split) return true;
  let at = new Set([1]);
  const last = words.findLastIndex((word) => !isOption(word));
  for (const glob of globs) {
    const next = new Set<number>(), reach = [...at], seen = new Set<number>();
    for (const k of reach) {
      const word = words[k];
      if (!word || seen.has(k)) continue;
      seen.add(k);
      if (word.split) return true;
      // A quoted "$NAME" behind an option that may take it is its value, where another word may be the one the rule names.
      if (!(k < last && word.text.startsWith(ANY_TEXT) && takes(words, k - 1)) && fits(glob, word)) next.add(k + 1);
      if (isOption(word) || word.text.startsWith(ANY_TEXT)) reach.push(k + 1);
      if (takes(words, k)) reach.push(k + 2);
    }
    if (!next.size) return false;
    at = next;
  }
  return true;
}
// The letters of a group of short options (-xf), up to what may be a value: -m takes the rest of the word in git commit.
function lettersOf(words: Word[], text: string): string {
  const [, letters = '', name] = /^-([A-Za-z\d]+)(=|-\w)?/.exec(text) ?? [];
  if (words[0]!.text === 'git' && words.some((word) => word.text === 'commit')) return letters.replace(/(?<=[mFCc]).*/, '');
  return name ? '' : letters;
}
// Whether a call has the option a rule names, by its name alone or with a value: --name=value, --name value, -nvalue and a letter among several (-xn).
function optionFits({ whole, name, value, letter }: NonNullable<Entry['option']>, words: Word[]): boolean {
  return words.some((word, k) => {
    if (!k) return false;
    const { text, split } = word;
    if (split) return true;
    // A quoted "$NAME" is a value or an operand, not an option.
    if (!isOption(word)) return false;
    const at = text.indexOf('='), named = at < 0 ? word : textOf(text.slice(0, at));
    if (value === null) return fits(name, named) || (letter !== null && lettersOf(words, text).includes(letter));
    const next = words[k + 1], given = (rest: string) => (rest ? fits(value, textOf(rest)) : next !== undefined && (next.split || fits(value, next)));
    if (fits(whole, word) || (at < 0 && fits(name, word) && given(''))) return true;
    const by = letter === null ? -1 : text.indexOf(letter);
    return by > 0 && /^-[A-Za-z\d]*$/.test(text.slice(0, by)) && given(text.slice(by + 1));
  });
}

// Programs that start the program or script their words name, and the words by which they do.
const STARTERS = /^(?:\.|source|doas|python[\d.]*|ruby|perl|php|uvx?|pipx|pipenv|poetry|pdm|hatch|bundle|mise|asdf|direnv|dotenvx?|cross-env|corepack|conda|mamba|nix|coproc|unbuffer|chronic|strace|ionice|busybox|systemd-run)$/;
const VERBS = /^(?:exec|run|x|dlx|tool|recursive|workspace|develop|shell)$/;
const starts = (name: string) => RUNNERS.has(name) || SHELLS.has(name) || STARTERS.test(name);
const unversioned = (word: Word): Word => ({ ...word, word: word.word.replace(/(?<=[^/])@[^/@]*$/, '') });
// Where in a call another one may start: behind a --, and what a starter starts.
function startsIn(words: Word[]): number[] {
  const out = words.flatMap(({ text }, k) => (k && text === '--' && k + 1 < words.length ? [k + 1] : [])), name = program(words[0]?.word ?? '');
  if (name === 'function' && words[2]?.text === '{' && words.length > 3) out.push(3);
  if (!starts(name)) return out;
  const reach = [1], seen = new Set<number>();
  for (const k of reach) {
    const word = words[k];
    if (!word || seen.has(k)) continue;
    seen.add(k);
    charge(words.length);
    if (isOption(word)) reach.push(k + 1, ...(takes(words, k) ? [k + 2] : []));
    else {
      out.push(k);
      // yarn workspace and direnv exec name a package or a folder first.
      if (VERBS.test(word.text)) reach.push(k + 1, ...(word.text === 'workspace' || name === 'direnv' ? [k + 2] : []));
      else if (ASSIGNMENT.test(word.word) || starts(program(word.word))) reach.push(k + 1);
    }
  }
  return out;
}
// The calls a call may stand for: itself and those that start in it, a package without its version.
const forms = (words: Word[]): Form[] => [formOf(words), ...startsIn(words).map((k) => formOf([unversioned(words[k]!), ...words.slice(k + 1)]))];

// A path a call may write. tree: with what a folder there holds. named: a program the guard does not know names it, so what the shell fills in counts only
// below the folder a rule names. folder: it may name a folder, which a last /** covers too.
type Target = { path: string; tree?: boolean; named?: boolean; folder?: boolean };
type Place = { start: string; env: NodeJS.ProcessEnv; disk: boolean };
type Disk = { rootOf: (folder: string) => string; targetOf: (target: Target) => (glob: string) => boolean };
// The most names of a folder a call moves or removes that are looked at, the nearest first.
const HELD = 1000;
// Folders no rule means by a **/ in front: packages of others, and git's own files.
const NOT_OWN = /\/(?:node_modules|\.git)(?:\/|$)/;
// How paths compare in one tool call: by the text of each and by where its links lead. A relative glob starts at each repository above the file,
// else at the folder the session is in.
function diskOf({ start, env, disk }: Place): Disk {
  // gone: the paths where nothing is, so nothing is below them either.
  const reals = new Map<string, string>(), gone = new Set<string>();
  const real = (path: string, hops = 40): string => {
    const kept = reals.get(path);
    if (kept !== undefined) return kept;
    const up = dirname(path), name = basename(path);
    let to = path;
    if (up !== path) {
      const folder = real(up, hops), at = `${folder === '/' ? '' : folder}/${name}`;
      to = name === '..' ? dirname(folder) : name === '.' ? folder : at;
      if (gone.has(folder)) { if (to === at) gone.add(at); } else if (to === at && hops) {
        charge(LOOK);
        try {
          const found = lstatSync(at, { throwIfNoEntry: false });
          if (!found) gone.add(at);
          else if (found.isSymbolicLink()) to = real(from(folder, readlinkSync(at)), hops - 1);
        } catch { /* below a file */ }
      }
    }
    reals.set(path, to);
    return to;
  };
  // Past what a disk takes a path names no file, and none is looked up for an example.
  const led = (path: string) => (disk && path.length < 8192 ? real(path) : resolve(path));
  const roots = new Map<string, string[]>();
  const above = (folder: string): string[] => {
    let found = roots.get(folder);
    if (found) return found;
    const there = disk && !gone.has(folder);
    if (there) charge(LOOK);
    roots.set(folder, found = [...(there && existsSync(`${folder}/.git`) ? [folder] : []), ...(dirname(folder) === folder ? [] : above(dirname(folder)))]);
    return found;
  };
  // What a folder holds; whole: whether that is all, which no example shows.
  const inside = new Map<string, { paths: Text[]; whole: boolean }>();
  const heldBy = (folder: string) => {
    let found = inside.get(folder);
    if (found) return found;
    inside.set(folder, found = { paths: [], whole: disk });
    const open = disk && !NOT_OWN.test(folder) ? [folder] : [];
    for (const at of open) {
      try {
        for (const one of readdirSync(at, { withFileTypes: true })) {
          const path = `${at === '/' ? '' : at}/${one.name}`;
          if (NOT_OWN.test(path)) continue;
          if (found.paths.length === HELD) return Object.assign(found, { whole: false });
          found.paths.push(textOf(diskFold(path)));
          if (one.isDirectory()) open.push(path);
        }
      } catch { /* not readable, so its files are not the call's to remove either */ }
    }
    return found;
  };
  // Whether path is a folder: an example names one by a name without a dot.
  const folderAt = (path: string) => (disk ? isFolder(path) : !basename(path).includes('.'));
  const own = above(led(start)), bases = own.length ? own : [led(start)];
  // A glob from base on: the folder before its first wildcard, up with those above it, and the whole, each as written and as links lead.
  const globs = new Map<string, Map<string, { folder: string; up: Glob[]; whole: Glob }[]>>();
  const upOf = (folder: string): Glob[] => [globOf(folder), ...(dirname(folder) === folder ? [] : upOf(dirname(folder)))];
  const globsOf = (glob: string, base: string) => {
    let of = globs.get(base);
    if (!of) globs.set(base, of = new Map());
    let found = of.get(glob);
    if (!found) {
      const parts = (glob.startsWith('~/') ? `${home(env)}${glob.slice(1)}` : glob.startsWith('/') ? glob : `${base}/${glob}`).split('/');
      const wild = parts.findIndex((part) => /[*?]/.test(part) && !base.includes(part)), cut = wild < 0 ? parts.length - 1 : wild;
      const folder = parts.slice(0, cut).join('/') || '/', rest = parts.slice(cut).join('/');
      const at = (to: string) => ({ folder: diskFold(to), up: upOf(diskFold(to)), whole: globOf(diskFold(`${to === '/' ? '' : to}/${rest}`)) });
      const all = [at(folder), at(led(folder))];
      if (wild < 0) all.push({ ...all[1]!, whole: globOf(diskFold(led(`${folder}/${rest}`))) });
      of.set(glob, found = [...new Map(all.map((one) => [one.whole, one])).values()]);
    }
    return found;
  };
  const targetOf = ({ path: given, tree, named, folder }: Target) => {
    let end = given.length;
    while (end > 1 && given[end - 1] === '/') end--;
    const path = given.slice(0, end), at = path.search(OPEN), sure = at < 0 ? path : path.slice(0, path.lastIndexOf('/', at) + 1), rest = path.slice(sure.length);
    const texts = sure ? [...new Set([resolve(sure), led(sure)].map((one) => (rest ? `${one === '/' ? '' : one}/${rest}` : one)))] : [path];
    const starts = [...new Set([...texts.flatMap((text) => (sure ? above(dirname(text)) : [])), ...bases])];
    // Each text the path may have, also as that of a folder, which a last /** covers. held: what the folder, or the one before its first fill, holds.
    const seen = texts.map((raw) => {
      const text = diskFold(raw), open = at >= 0, dir = open || (Boolean(tree || folder) && folderAt(raw));
      return { text: textOf(text), slashed: dir ? textOf(`${text === '/' ? '' : text}/`) : null, before: open ? text.slice(0, text.search(OPEN)) : '',
        held: tree && dir && sure ? () => heldBy(open ? raw.slice(0, raw.lastIndexOf('/', raw.search(OPEN))) || '/' : raw) : null,
        within: globOf(`${text.replaceAll(ANY_TEXT, '**').replaceAll(ANY_NAME, '*')}/**`) };
    });
    return (glob: string) => (/^[~/]/.test(glob) ? [''] : starts).some((base) => globsOf(glob, base).some(({ folder: top, up, whole }) => seen.some(({ text, slashed, before, held, within }) => {
      if (named && at >= 0 && !before.startsWith(`${top}/`)) return false;
      if (fits(whole, text) || (slashed && fits(whole, slashed))) return true;
      if (!tree) return false;
      if (at < 0 ? top === text.text || top.startsWith(text.text === '/' ? '/' : `${text.text}/`) : up.some((one) => fits(one, text))) return true;
      if (!held) return false;
      const { paths, whole: all } = held();
      // Of a folder not seen whole, one below a folder the rule names counts.
      return paths.some((one) => fits(whole, one) && fits(within, one)) || (!all && !/^(?:~?\/)?[^/]*[*?]/.test(glob) && text.text.startsWith(`${top}/`) && fits(whole, textOf(`${text.text}/${ANY_TEXT}`)));
    })));
  };
  return { rootOf: (folder) => above(led(folder))[0] ?? led(folder), targetOf };
}

// A shell word as a path: what env gives a variable, and ANY_TEXT or ANY_NAME for what else the shell fills in or matches. wild: what a * stands for.
const pathWord = (word: string, env: NodeJS.ProcessEnv, wild = ANY_NAME) => open(expand(word, env)).replace(/\*\*|\{[^{}]*\}/g, ANY_TEXT).replace(/[*?]|\[[^\]/]*\]/g, wild);
// What a * of a word stands for in a call of a program that may stand in each of folders.
type Wild = (word: string, name: string, folders: string[]) => string;
// A command whose shell is told that a * matches a leading dot.
const DOTS = /dotglob|glob_?dots|GLOB_?DOTS|[*?]\([^()|\s]{0,9}D[^()|\s]{0,9}\)/;
// Programs that run code of their own, whose text may name the files it writes, and the options that give it.
const INTERPRETER = /^(?:python[\d.]*|node|deno|bun|tsx|ruby|perl|php|osascript)$/;
const CODE = /^(?:-\w*[cepr]|--(?:eval|print|run))$/;
// Programs that write no file they name, but where an option says so (OUTPUT): a shell's own words and what looks at files, and what tests or checks them.
const LOOKERS = /^(?:\[\[|export|declare|local|readonly|typeset|unset|tree|du|df|bat|ag|cut|tr|nl|od|hexdump|strings|column|comm|which|open|code|\w+sum|cspell|shellcheck|hadolint|tsc|vitest|jest|mocha|ava|pytest|playwright|rspec|phpunit)$/;
const TEST = /^test(?::[\w:-]+)?$/, TRIES = /^--(?:test|check|dry-run|noEmit)$/, LINTS = /^(?:fd|eslint|oxlint|stylelint|ruff|rubocop|golangci-lint|tflint)$/, FIXES = /^(?:--fix\S*|--auto-?correct\S*|--write|--exec\S*|format|-[wiuAaxX]|--update\S*)$/;
// Those that run a project's own tasks, and their options that name its folder.
const PACKAGES = /^(?:p?npm|yarn|bun|make)$/, ELSEWHERE = /^(?:-[CFw]|--(?:dir|filter|prefix|workspace|cwd|directory))$/;
// Those that send files elsewhere, but for the commands that bring some here. copied: the words behind a cp of theirs.
const SENDS = /^(?:docker|podman|kubectl|helm)$/, BRINGS = /^(?:pull|fetch|create|package)$/;
const copied = (args: string[]) => { const k = args.indexOf('cp'); return k < 0 || args.slice(0, k).some((w, i) => /^(?:run|exec)$/.test(w) && !/^-[^=]*$/.test(args[i - 1] ?? '')) ? null : args.slice(k + 1); };
const OUTPUT = /^(?:-o|--?(?:out|junit|dest|declarationDir)[\w-]*)(?:=(.+))?$/i;
// git's commands that write files of the work tree by their names, and those that write none.
const GIT_WRITES = new Set(['checkout', 'restore', 'clean', 'stash']);
const GIT_KEEPS = new Set(['add', 'reset', 'commit', 'push', 'fetch', 'pull', 'merge', 'switch', 'rebase', 'cherry-pick', 'revert', 'remote', 'config', 'describe', 'reflog', 'ls-remote', 'ls-tree', 'diff', 'log', 'show', 'status', 'blame', 'grep', 'ls-files', 'cat-file', 'rev-parse', 'rev-list', 'merge-base', 'branch', 'tag', 'check-ignore']);
// The programs places reads, but sed, perl and ruby.
const WRITERS = new Set(['mv', 'rm', 'rmdir', 'unlink', 'trash', 'cp', 'ln', 'install', 'rsync', 'ditto', 'tee', 'touch', 'truncate', 'dd', 'sponge', 'patch', 'shred', 'zcompile']);
// The other programs written reads the words of.
const OWN_WORDS = /^(?:git|gh|glab|sed|perl|ruby|find|[gmn]?awk|tar|unzip|rimraf|apply_?patch)$/;
// The words of a program's text.
const tokens = (text: string) => text.split(/[\s'"`(),;=<>|&{}[\]]+/).filter((one) => one && !/^[a-z][\w+.-]*:\/\//i.test(one));
// The files a patch names, as apply_patch and git write one.
const patched = (text: string) => [...patchFiles(text).map(({ file }) => file), ...Array.from(text.matchAll(/^(?:\+\+\+|---|rename to) (?:[ab]\/)?([^\t\r\n]+)/gm), ([, file]) => file!)];
// Whether a call applies a patch, which a here-document or a word may hold.
const applies = (call: string[]) => /^(?:patch|apply_patch|applypatch)$/.test(program(call[0] ?? '')) || (program(call[0] ?? '') === 'git' && call.some((w) => w === 'apply' || w === 'am'));
// Whether a call reads what it names: a test, a check or a linter, unless it is a program whose words written reads or it is told to fix what it finds.
// whole: it is no call another one starts, so its first word may name what it does (cargo test).
function looks([first = '', ...args]: string[], whole: boolean): boolean {
  const name = program(first);
  if (LOOKERS.test(name) || WRITERS.has(name) || OWN_WORDS.test(name)) return LOOKERS.test(name);
  if (SENDS.test(name)) return name === 'helm' ? !args.some((w) => BRINGS.test(w)) : !copied(args);
  const task = PACKAGES.test(name) ? args.find((w, i) => !w.startsWith('-') && w !== 'run' && !ELSEWHERE.test(args[i - 1] ?? '')) : args[0];
  return (TEST.test(name) || (whole && TEST.test(task ?? '')) || LINTS.test(name) || args.some((w) => TRIES.test(w))) && !args.some((w) => FIXES.test(w) && !(w === '-w' && PACKAGES.test(name)));
}
// The paths a call may write from each of folders, as the program it names or one that this one starts. Behind the start of one that only looks, whose
// words name what it reads, a program counts whose words written reads: the first may be the value of an option (uv run --with pytest python).
function writes(call: string[], folders: string[], env: NodeJS.ProcessEnv, wild: Wild): Target[] {
  if (!call.length) return [];
  const starts = [0, ...startsIn(call.map(wordOf))].map((k) => { charge(10 * (call.length - k)); return { k, only: looks(call.slice(k), !k) }; });
  const first = Math.min(...starts.filter(({ only }) => only).map(({ k }) => k), call.length);
  const outputs = first === call.length ? [] : call.flatMap((w, i) => { const [all, value = call[i + 1]] = OUTPUT.exec(w) ?? []; return i > first && all && value ? folders.map((folder) => ({ path: from(folder, pathWord(value, env)), folder: true })) : []; });
  return [...outputs, ...starts.flatMap(({ k, only }) => {
    if (k < first) return written(call.slice(k, first), folders, env, wild);
    const name = program(call[k]!);
    return first && !only && (WRITERS.has(name) || OWN_WORDS.test(name) || INTERPRETER.test(name)) ? written(call.slice(k), folders, env, wild) : [];
  })];
}
function written(call: string[], folders: string[], env: NodeJS.ProcessEnv, wild: Wild): Target[] {
  const words = call.flatMap(braced).map((w) => pathWord(w, env, wild(w, program(call[0]!), folders)));
  const name = program(words[0] ?? ''), args = words.slice(1);
  // A word that starts with what the shell fills in may be an absolute path.
  const joined = (path: string) => { const folder = folders.find((one) => path.startsWith(`${one}/${ANY_TEXT}`)); return folder === undefined ? path : path.slice(folder.length + 1); };
  const placed = (call: string[]): Target[] => { const { gone, made } = places(call, folders, env); return [...gone, ...made].map((path) => ({ path: joined(path), tree: true })); };
  const at = (word: string, more: Omit<Target, 'path'>): Target[] => folders.map((folder) => ({ path: joined(from(folder, word)), ...more }));
  // The files code of the call may name: read before pathWord, as braces hold code there.
  const code = (of: (word: string) => boolean) => call.slice(1).filter(of).flatMap(tokens).map((w) => pathWord(w, env));
  const named = () => {
    // The script an interpreter or a shell runs is read, not written.
    const first = INTERPRETER.test(name) || SHELLS.has(name) || name === 'source' || name === '.' ? args.findIndex((w) => w === '-' || !w.startsWith('-')) : -1, script = args.slice(0, Math.max(first, 0)).some((w) => CODE.test(w)) ? -1 : first;
    const operands = args.filter((_, k) => k !== script);
    return [...operands.flatMap((w) => [...(w.startsWith('-') ? attached(w) : [w]), ...(w.includes('=') ? [w.slice(w.indexOf('=') + 1)] : [])]).filter((one) => one && !one.includes('://')), ...(INTERPRETER.test(name) ? code((w) => script < 0 || pathWord(w, env) !== args[script]) : [])]
      .flatMap((one) => at(one, { named: true, folder: one.includes('/') }));
  };
  if (name === 'git') {
    const k = args.findIndex((w, i) => !w.startsWith('-') && !GIT_VALUES.has(args[i - 1] ?? '')), sub = args[k] ?? '';
    if (sub === 'rm' || sub === 'mv') return placed(words);
    const dashes = args.indexOf('--');
    // A new branch, or one word that names no file: neither one there nor one that may have been, by its folder and a dot in its name that is no version's.
    const [branch = '', ...more] = args.slice(k + 1), file = (path: string) => existsSync(path) || (basename(path).includes('.') && !/(?:^|[-_@])v?\d+(?:\.\d+)+(?:-[a-z]+(?:\.\d+)?)?$/.test(basename(path)) && existsSync(dirname(path)));
    if (sub === 'checkout' && (args.some((w) => /^(?:-[bB]|--orphan)$/.test(w)) || (branch !== '--' && !more.length && !OPEN.test(branch) && !folders.some((folder) => file(from(folder, branch)))))) return [];
    // A name alone, at the end, is read.
    const names = args.slice(k + 1).filter((w, i, all) => !w.startsWith('-') && !/^(?:-f|--file)$/.test(all[i - 1] ?? ''));
    const asked = names.length === 1 && call.at(-1) === names[0] && names[0] !== 'edit' && !args.some((w) => /^(?:-e$|--(?:unset|re|edit))/.test(w));
    if (sub === 'config' && !asked && !args.some((w) => /^(?:--get\S*|--list|-l)$/.test(w)) && !/^(?:get|list)$/.test(names[0] ?? '')) return args.flatMap((w, i) => (/^(?:-f|--file)$/.test(args[i - 1] ?? '') ? at(w, {}) : w.startsWith('--file=') ? at(w.slice(7), {}) : []));
    if (sub === 'restore' && args.some((w) => /^(?:-S|--staged)$/.test(w)) && !args.some((w) => /^(?:-W|--worktree)$/.test(w))) return [];
    // No branch has a * in its name.
    const globs = new Set(call.flatMap(braced).filter((w) => /[*?]/.test(w) && !/[$`]/.test(w)).map((w) => pathWord(w, env, wild(w, name, folders))));
    if (GIT_WRITES.has(sub)) return args.slice(k + 1).flatMap((w, i) => (w.startsWith('-') ? [] : at(w, { tree: true, named: !globs.has(w) && (dashes < 0 || k + 1 + i < dashes) })));
    return GIT_KEEPS.has(sub) ? args.flatMap((w) => (w.startsWith('--output=') ? at(w.slice(9), {}) : [])) : named();
  }
  if (WRITERS.has(name)) return placed(words);
  if (name === 'rimraf') return placed(['rm', ...args]);
  // The first file is read, the second written.
  if (name === 'xxd' || name === 'uniq') return args.filter((w) => w === '-' || !/^(?:-|\d+$)/.test(w)).slice(1).flatMap((w) => at(w, {}));
  if (SENDS.test(name) && name !== 'helm') {
    // Behind the first word with a : stand the target here and values of options, and without one behind the first word.
    const names = (copied(args) ?? []).filter((w) => !w.startsWith('-')), source = Math.max(names.findIndex((w) => w.includes(':')), 0);
    return names.slice(source + 1).flatMap((to) => [to, `${to}/${basename(names[source]!)}`]).flatMap((one) => at(one, { folder: true }));
  }
  if (applies(call)) return call.flatMap(patched).flatMap((w) => at(w, {}));
  // What gh and glab name but for these two is a branch or a text they read.
  if (name === 'gh' || name === 'glab') return args.some((w) => w === 'download' || w === 'clone') ? named() : [];
  if (name === 'sed' || name === 'perl' || name === 'ruby') {
    // The first operand is the script, unless an option gives it.
    const script = args.some((w) => /^(?:-[A-Za-z]*[ef]|--(?:expression|file))/.test(w)) ? -1 : words.findIndex((w, k) => k > 0 && w !== '' && !w.startsWith('-'));
    const edited = placed(words.filter((_, k) => k !== script));
    if (edited.length || name === 'sed') return edited;
  }
  if (name === 'find') {
    if (!args.some((w, k) => w === '-delete' || /^-f(?:print|ls)/.test(w) || (/^-(?:exec|ok)(?:dir)?$/.test(w) && !reads(args.slice(k + 1))))) return [];
    const test = args.findIndex((w) => /^[-(!]/.test(w) && !/^-(?:[EHLPXdsx]+|O\d)$/.test(w)), starts = args.slice(0, test < 0 ? undefined : test).filter((w) => !w.startsWith('-'));
    const by = args.indexOf('-name'), only = by >= 0 && !args.some((w) => /^(?:-o|-or|,|!|-not|[()])$/.test(w)) ? args[by + 1] ?? '' : '';
    return (starts.length ? starts : ['.']).flatMap((w) => at(`${w}/${ANY_TEXT}${only}`, { tree: true }));
  }
  // awk reads its files, and writes one its own text names behind a >.
  if (/^[gmn]?awk$/.test(name)) return args.includes('inplace') ? named() : code((w) => w.includes('>')).flatMap((w) => at(w, { named: true }));
  // One that makes an archive writes the file its f names: in a first word without a dash each letter that takes a value takes the next word.
  const letters = args[0] ?? '', file = /^\w*f/.test(letters) ? 1 + letters.slice(0, letters.indexOf('f')).replace(/[^bCTX]/g, '').length : -1;
  if (name === 'tar' && !args.some((w, i) => (i ? /^-\w*x|^--(?:extract|get)$/ : /^-?\w*x|^--(?:extract|get)$/).test(w))) return args.flatMap((w, i) => (/^(?:-\w*f|--file)$/.test(args[i - 1] ?? '') || i === file ? at(w, {}) : /^(?:--file=|-\w*f)(.+)$/.exec(w)?.slice(1).flatMap((one) => at(one, {})) ?? []));
  if (name === 'tar' || name === 'unzip') return args.flatMap((w) => (w.startsWith('--') ? [w.slice(w.indexOf('=') + 1)] : w.startsWith('-') ? attached(w) : [w])).flatMap((w) => at(w, { tree: true, named: true }));
  return name === IN_FOLDER || !name || reads(words) ? [] : named();
}

// What of a command own rules match by. said: the call's words as a refusal and the log name them, none for a write no call stands for.
// writes: the paths the call itself may write; redirected: those the command's redirections may, as no call stands for one.
type Paths = () => ((glob: string) => boolean)[];
type Read = { said: string[] | null; words: Word[]; forms: Form[]; writes: Paths; redirected: Paths };
// The steps of one path a call may write, beside those of its characters.
const TARGET = 300;
// Text of plain words with one blank between them.
const PLAIN = /^[\w@%+=:,./~-]+(?: [\w@%+=:,./~-]+)*$/;
// The text of a command's here-documents with what its variables are set to, which their code may read, or all of it where one opens in a way this does not read.
function documents(command: string): string {
  const texts = Array.from(command.matchAll(/(?<![^\s;&|(])[A-Za-z_]\w*=(\S+)/g), ([, value]) => value!), opens = /(?<!<)<<(-?)[ \t]*\\?(['"]?)([\w.-]+)\2[^\n]*\n/g;
  let read = 0;
  for (let open = opens.exec(command); open; open = opens.exec(command), read++) {
    const end = new RegExp(`(?<=\\n)${open[1] ? '\\t*' : ''}${open[3]!.replaceAll('.', '\\.')}(?=\\n|$)`, 'g'), from = end.lastIndex = opens.lastIndex, found = end.exec(command);
    texts.push(command.slice(from, found?.index));
    opens.lastIndex = found ? end.lastIndex : command.length;
  }
  return read === command.match(/(?<!<)<<(?!<)/g)?.length ? texts.join('\n') : command;
}
// Two substitutions whose output is known: the repository's root, and a new file or folder outside of it.
const TOP = '$(git rev-parse --show-toplevel)', TEMP = /\$\(mktemp(?: -d)?\)/g;
function readCommand(given: string, place: Place, others: () => string[]): Read[] {
  const { start, env } = place, disk = diskOf(place);
  // The root behind the cds before, read where it is one for all the folders they lead to. A cd starts at the one before it in a plain chain of folders that are there or made, and else
  // at any before it, as one may stand in a subshell or a text.
  const rootBehind = (before: string): string | null => {
    const at = new Set([start]), text = before.replaceAll(`"${TOP}"`, '.').replaceAll(TOP, '.').replace(/(?:\b(?:cd|pushd)\s+)?["']?$/, '');
    let last = start, plain = !/[()`'"|{}\\]|\b(?:do|then)\b|(?<!&)&(?!&)/.test(text);
    for (const [, to = ''] of text.matchAll(/\b(?:cd|pushd)\b\s*["']?([^\s;&|"'()]*)/g)) {
      if (!/^(?!-)[\w@%+=:,./-]+$/.test(to) || at.size > 50) return null;
      if (!isFolder(from(last, to)) && !/\bmkdir\b/.test(text)) plain = false;
      for (const folder of plain ? [last] : [...at]) at.add(last = from(folder, to));
    }
    const roots = new Set([...at].map(disk.rootOf)), [root = ''] = roots;
    return roots.size === 1 && /^[\w@%+=:,./-]+$/.test(root) ? root : null;
  };
  const command = given.replaceAll(TOP, (all, i: number) => rootBehind(given.slice(0, i)) ?? all).replace(TEMP, (all) => (given.includes('TMPDIR') ? all : '/tmp/tmp.new'));
  const texts = !place.disk && PLAIN.test(command) ? [plainCalls(command.split(' '))] : known(command, env, start).map(readCalls);
  if (command !== given) texts.push(plainCalls(['git', 'rev-parse', '--show-toplevel']), plainCalls(['mktemp']));
  // The variables the command itself may set hold no more what env gives them.
  const set = new Set([...command.matchAll(/(\$\{?[!#]?)?\b([A-Za-z_]\w*)/g)].flatMap(([, use, name]) => (use === undefined ? [name] : [])));
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !set.has(name)));
  // A loop over one glob gives its variable what the glob may name, where nothing else sets it and each use takes it whole.
  const named = (by: RegExp) => Array.from(command.matchAll(by), ([, name = '']) => name);
  const loops = Map.groupBy(named(/\bfor ([A-Za-z_]\w*) in\b/g), (name) => name), other = new Set([...named(/\b([A-Za-z_]\w*)\+?=/g), ...named(/\$\{([A-Za-z_]\w*)[^}\w]/g)]);
  if (!/\bread\b|\bprintf\s+-v/.test(command)) for (const [, name = '', list = ''] of command.matchAll(/\bfor ([A-Za-z_]\w*) in ([\w./*?-]+)\s*[;\n]\s*do\b/g)) if (loops.get(name)?.length === 1 && !other.has(name)) kept[name] = list;
  // git reads a quoted * itself, which a dot and a slash fit too, and one the shell leaves as it stands, as no name in a folder it may stand in fits it.
  const dots = DOTS.test(command), literal = /\bset\s+-\w*f|noglob/.test(command), bare = new Set(command.split(/[\s;&|()<>]+/));
  const met = (word: string, folders: string[]) => {
    const at = word.lastIndexOf('/') + 1, folder = word.slice(0, at), fits = globMatcher(word.slice(at));
    return !place.disk || (!/[*?[$`~]/.test(folder) && !word.includes('[', at) && folders.some((one) => {
      charge(LOOK);
      try { const names = readdirSync(from(one, folder || '.')); charge(names.length); return names.some((name) => !name.startsWith('.') && fits(name)); } catch { return false; }
    }));
  };
  const quoted = (word: string) => { charge(command.length >> 3); return literal || !bare.has(word) || command.includes(word + "'") || command.includes(word + '"'); };
  const wild: Wild = (word, name, folders) => (dots || (name === 'git' && /[*?[]/.test(word) && (quoted(word) || !met(word, folders))) ? ANY_TEXT : ANY_NAME);
  const paths = new Map<string, (glob: string) => boolean>();
  const once = (read: () => Target[]): Paths => {
    let found: ReturnType<Paths> | undefined;
    return () => (found ??= [...new Set(read().map((target) => { const key = JSON.stringify(target); if (!paths.has(key)) { charge(TARGET + 3 * target.path.length); paths.set(key, disk.targetOf(target)); } return paths.get(key)!; }))]);
  };
  return texts.flatMap(({ calls: read, raw, written }) => {
    // Each shell reads the text, most alike: its calls once then.
    const size = read.length / READINGS.length, calls = Number.isInteger(size) && read.every((call, i) => call.join('\n') === read[i % size]?.join('\n')) ? read.slice(0, size) : read;
    // Read once a rule asks for a path: each call's words with the folders it may stand in, and the files the redirections name with all of them.
    let stands: { calls: string[][]; at: string[][]; files: string[]; all: string[] }[] | undefined;
    const standsOf = () => (stands ??= readings(command, calls, written, start, kept, others).map((reading) => {
      // The folders a cd leads to that are not there yet, or that the shell fills in.
      const further: string[] = [];
      let at = reading.starts[0] ?? start;
      for (const call of reading.calls) {
        const to = cdTarget(call.map((w) => pathWord(w, kept)), kept);
        if (to === null) continue;
        at = to.startsWith(ANY_TEXT) ? to : from(at, to);
        if (!reading.folders.includes(at) && !further.includes(at) && further.length < 200) further.push(at);
      }
      return { calls: reading.calls, at: standing(command, reading, kept).map((folders) => [...folders, ...further]), files: reading.targets, all: [...reading.folders, ...further] };
    }));
    const writesOf = (i: number) => standsOf().flatMap((one) => writes(one.calls[i]!, one.at[i]!, kept, wild));
    const redirected = once(() => standsOf().flatMap(({ files, all }) => files.filter((file) => !/^&?(?:\d+|-)$/.test(file)).flatMap((file) => {
      const path = pathWord(file, kept);
      return path.startsWith(ANY_TEXT) ? [{ path }] : all.map((folder) => ({ path: from(folder, path) }));
    })));
    const readOf = (words: string[], by: Paths): Read => { const all = words.flatMap(braced).map(wordOf); return { said: words.map(shown), words: all, forms: forms(all), writes: by, redirected }; };
    // A call that stands more than once is judged once, by the paths of each.
    const same = Map.groupBy(calls.flatMap(([name], i) => (name === IN_FOLDER ? [] : [i])), (i) => calls[i]!.join('\n'));
    const ran = [...same.values()].map((of) => readOf(calls[of[0]!]!, once(() => of.flatMap(writesOf))));
    // Each call as written, from each of its wrappers on, for a rule that names one, with the paths of all.
    const each = once(() => calls.flatMap((_, i) => writesOf(i)));
    const wrapped = [...new Map(raw.flatMap((words) => {
      const run = unwrap(words), lead = typeof run === 'string' ? words.length : words.length - run.filter((w) => w !== RUN_FILL).length;
      return words.slice(0, lead).flatMap((w, k) => { charge(words.length - k); return ASSIGNMENT.test(w) || w.startsWith('-') ? [] : [[words.slice(k).join('\n'), words.slice(k)] as const]; });
    })).values()].map((words) => readOf(words, each));
    // A here-document may be the code an interpreter runs.
    const code = () => {
      if (!command.includes('<<')) return [];
      const patches: Target[] = calls.some(applies) ? standsOf().flatMap(({ all }) => patched(command).flatMap((one) => all.map((folder) => ({ path: from(folder, one) })))) : [];
      if (!calls.some((call) => [0, ...startsIn(call.map(wordOf))].some((k) => INTERPRETER.test(program(call[k] ?? ''))))) return patches;
      return standsOf().flatMap(({ all }) => [...new Set(tokens(documents(command)))].flatMap((one) => all.map((folder): Target => ({ path: from(folder, one), named: true })))).concat(patches);
    };
    return [...ran, ...wrapped, { said: null, words: [], forms: [], writes: once(code), redirected }];
  });
}

/** An own rule a tool call matches. calls: the calls that do, none where a write does; filled: whether the shell fills in a part of what was read. */
export type OwnHit = { rule: OwnRule; calls: string[][]; filled: boolean };
/** What a session runs, a command or a file tool with its paths. */
export type OwnCall = { command: string } | { paths: string[] };
const FILLS = /[$`]/;
function hits<R extends Pick<OwnText, 'match'>>(rules: R[], call: OwnCall, place: Place): { rule: R; calls: string[][]; filled: boolean }[] {
  if (!rules.length) return [];
  const globs = rules.flatMap(({ match }) => match.flatMap(({ path }) => path ?? []));
  // The folders above what the rules name, from which a relative path may lead there.
  const others = () => above(globs.map((glob) => resolve(place.start, glob.replace(/^~(?=\/)/, home(place.env)).replace(/[^/]*[*?].*$/, 'x'))));
  const disk = 'paths' in call ? diskOf(place) : null;
  const read: Read[] = 'command' in call ? readCommand(call.command, place, others)
    : [{ said: null, words: [], forms: [], writes: () => call.paths.map((path) => disk!.targetOf({ path: toolPath(path, place.start, place.env) })), redirected: () => [] }];
  // A redirection counts for a call a rule names by its command or option, and else on its own.
  const matches = ({ command, option, path }: Entry, { said, words, forms: all, writes: own, redirected }: Read) =>
    (!command || all.some((form) => commandFits(command, form))) && (!option || optionFits(option, words))
    && (path === undefined || own().some((one) => one(path)) || ((said === null || command || option) && redirected().some((one) => one(path))));
  return rules.flatMap((rule) => {
    const entries = rule.match.map(entryOf), found = read.filter((one) => entries.some((entry) => matches(entry, one)));
    if (!found.length) return [];
    const calls = found.flatMap(({ said }) => (said ? [said] : []));
    // A path may be filled in by the folder a cd before the call leads to.
    return [{ rule, calls, filled: 'command' in call && [...calls.flat(), ...(calls.length && !entries.some(({ path }) => path !== undefined) ? [] : [call.command])].some((text) => FILLS.test(text)) }];
  });
}
/** The own rules that a tool call of a session in folder start matches. */
export function ownHits(rules: OwnRule[], call: OwnCall, start: string, env: NodeJS.ProcessEnv): OwnHit[] {
  freshBudget();
  left = WORK;
  return hits(rules, call, { start, env, disk: true });
}

// Whether a command of plain words matches entries, null where only its calls say so: hundreds of examples are read each time the config is. One that
// matches as it stands does, and one no word of which a glob of each entry fits does not, whatever it starts.
function plainly(entries: Entry[], command: string): boolean | null {
  const words = command.split(' ').map(wordOf), form = formOf(words);
  if (entries.some(({ command: globs, option, path }) => path === undefined && (!globs || commandFits(globs, form)) && (!option || optionFits(option, words)))) return true;
  const programs = words.map((word) => formOf([unversioned(word)]).name);
  const may = ({ command: globs, option }: Entry) => !globs?.some((glob, i) => !(i ? words : programs).some((word) => fits(glob, word))) && (!option || optionFits(option, words));
  return entries.some(may) || /alias|cedarloom/i.test(command) ? null : false;
}
// The same of a file by its path from the repository on.
function plainFile(entries: Entry[], path: string): boolean | null {
  const own = entries.flatMap(({ command, option, path: glob }) => (command || option || glob === undefined ? [] : [glob]));
  if (!/^[\w@%+=:,.-]+(?:\/[\w@%+=:,.-]+)*$/.test(path) || /(?:^|\/)\.\.?(?:\/|$)/.test(path) || own.some((glob) => /^[~/]/.test(glob))) return null;
  const text = textOf(diskFold(path));
  return own.some((glob) => fits(globOf(diskFold(glob)), text));
}
// The folder of a repository that examples run in.
const REPOSITORY = '/cedarloom-example';
/** The examples own rules get wrong, all of one config file at once: the refused ones a rule does not match and the ones it should let pass but matches, each
 *  behind the rule's key by its own and what is wrong. */
export function exampleErrors(rules: [key: string, rule: OwnText][]): string[] {
  const place = { start: REPOSITORY, env: { HOME: home(process.env) }, disk: false };
  left = WORK;
  try {
    return rules.flatMap(([key, rule]) => {
      const entries = rule.match.map(entryOf);
      return (['refused', 'passes'] as const).flatMap((list) => rule.examples[list].flatMap((example: OwnExample, i) => {
        const text = typeof example === 'string' ? `the command ${JSON.stringify(shown(example))}` : `a write of ${JSON.stringify(shown(example.path))}`, at = `${key}.examples.${list}[${i}]`;
        let matched: boolean;
        try {
          freshBudget();
          matched = (typeof example !== 'string' ? plainFile(entries, example.path) : PLAIN.test(example) ? plainly(entries, example) : null) ?? readExample(rule, example, place);
        } catch (error) {
          if (error === SPENT) throw error;
          return [`${at}: ${text} is too long or nested too deep to read`];
        }
        return matched === (list === 'refused') ? [] : [`${at}: ${matched ? `the rule matches ${text}, which should pass` : `the rule does not match ${text}, which it should refuse`}`];
      }));
    });
  } catch (error) {
    if (error !== SPENT) throw error;
    return ['guard.rules: the examples of the own rules take too long to try: give the rules fewer or shorter examples, or fewer wildcards'];
  }
}
function readExample(rule: OwnText, example: OwnExample, place: Place): boolean {
  // Read as a session's call is, whose cost grows faster than its length where it nests.
  charge(1000 + (typeof example === 'string' ? example.length ** 2 : 0));
  return hits([rule], typeof example === 'string' ? { command: example } : { paths: [example.path] }, place).length > 0;
}
