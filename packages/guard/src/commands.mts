// Splits a shell line into its simple commands as each shell reads it: quotes, substitutions, redirections and here-documents.
import { PROVIDERS } from '@cedarloom/contracts/session';
import { CLI_FILES, CLI_PACKAGE, FILLED, OVER, program, shown, SPLIT } from '@cedarloom/config/guard-names';
import { fold } from '@cedarloom/shared/fold';
import { NAMED } from './read-shell.mts';
import { reads } from './reads.mts';
import { ASSIGNMENT, filled, KEYWORDS, option, RUN_FILL, unwrap, type Valued } from './unwrap.mts';

export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
// Programs, builtins and loop words that run no file or text they are given as shell commands: a here-document body fed to one is data,
// and a line made of them only runs no body. node, python, perl, ruby, awk and sed run their own code, which the guard does not read; git does with
// -c or --config-env, find with -exec, and a package runner runs a shell its words name. A session provider's CLI takes texts for its workers.
// macOS's open runs some files, such as a .command one: runsWritten (calls.mts) reads the bodies as commands unless it opens a page the command writes.
const SAFE = new Set(['cat', 'tee', 'gh', 'git', 'jq', 'node', 'python', 'python3', 'cd', 'mkdir', 'echo', 'printf', 'true', 'false', 'test', 'ls', 'rm', 'mv', 'cp', 'touch', 'chmod', 'head', 'tail', 'wc', 'grep', 'diff',
  'perl', 'awk', 'sed', 'sort', 'uniq', 'cut', 'tr', 'rg', 'cmp', 'curl', 'ln', 'stat', 'file', 'basename', 'dirname', 'realpath', 'readlink', 'pwd', 'mktemp', 'date', 'sleep', 'seq', 'shasum', '[', '[[', ':', 'for', 'done', 'fi', 'export', 'set', 'unset', 'wait', 'exit', 'break', 'continue', 'return', 'shift', 'local',
  'sha256sum', 'base64', 'od', 'ps', 'which', 'type', 'tar', 'tsc', 'actionlint', 'npx', 'pnpm', 'npm', 'uv', 'uvx',
  'ruby', 'claude', 'find', 'uptime', 'pgrep', 'kill', 'ruff', 'typos', 'du', 'df', 'lsof', 'printenv', 'shellcheck', 'pdftotext', 'pdftoppm', 'rsvg-convert', 'sips', 'ffmpeg', 'open', ...PROVIDERS]);
// A Markdown file cat writes: a program the guard does not know may stand beside its here-document where no call but one of KEEPS names the file.
const MARKDOWN = /[^/\0\u0001$`*?[\]{}]\.(?:md|markdown)$/i;
const KEEPS = (words: string[]) => { const name = program(words[0] ?? ''); return name === 'gh' || CLI_FILES.has(name) || (name === 'git' && /^(?:add|commit)$/.test(words[1] ?? '')); };
// A program by a path that names an installed one: below a bin folder named from the root, or a project's own packages or Python. Not one the
// command itself may have put there: with a redirection, or a call before it that may write and names it, a folder above it, a bin folder or
// what the shell fills in.
const INSTALLED = /^(?:\/|~\/)(?:[^/]+\/)*\.?bin\/[^/]+$|(?:^|\/)(?:node_modules\/\.bin\/[^/]+|\.?venv\/bin\/python[\d.]*)$/;
// A project's own packages, and what fills them.
const PROJECT = /(?:^|\/)(?:node_modules\/\.|\.?venv\/)bin\//;
const INSTALLERS = new Set(['npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx', 'corepack', 'uv', 'uvx', 'pip', 'pip3', 'poetry', 'tar', 'unzip']);
function installed(path: string, before: string[][]) {
  if (!INSTALLED.test(path)) return false;
  charge(before.length);
  const above = (w: string) => { const named = w.replace(/^-+[\w-]*=?/, ''); return named.length > 1 && (path.startsWith(named) || named.includes(path)); };
  const writers = before.filter((c) => !reads(c) && c[0] !== path && !c.every((w) => ASSIGNMENT.test(w)));
  const names = (c: string[]) => (INSTALLERS.has(program(c[0] ?? '')) && PROJECT.test(path)) || c.some((w, i) => filled(w) || /(?:^|\/)\.?bin\/?$/.test(w) || (i > 0 && (program(w) === program(path) || above(w))));
  return !redirects.some((to) => filled(to) || program(to) === program(path)) && !writers.some(names)
    && !(writers.length && before.some((c) => program(c[0] ?? '') === 'cd' && above(c[1] ?? '')));
}
// An assignment that chooses which program a name runs, how a shell splits a word or what a program loads or runs beside its work.
export const STEERS = /^(?:(?:f|cd|module_)?path|IFS|ENV|HOME|ZDOTDIR|PS4|PROMPT_COMMAND|XDG_\w*|BASH_\w*|LD_\w*|DYLD_\w*|GIT_\w*|NODE_\w*|PYTHON\w*|PERL\w*|AWK\w*|LESS\w*|\w*(?:SHELL|PAGER|EDITOR|VISUAL|BROWSER|OPTS|OPTIONS))\+?=/i;
// Those of them that steer node or python alone, which run their own code without them too: with a value that runs no command itself.
const OWN_CODE = /^(?:XDG_|NODE_|PYTHON)\w*\+?=(?:[^$`<>()]|\$\w|\$\{\w+\})*$/;
// Whether a word is the variable of the loop that starts right before its command, on the same row or not, over names written out, none of which steers.
function looped(word: string, words: string[], before: string[][]): boolean {
  const apart = words[0] !== 'do', [loop = [], alone = []] = before.slice(apart ? -2 : -1), run = apart ? [...alone, ...words] : words;
  const [first, name = '', of, ...turns] = loop.slice(loop.findIndex((w) => !KEYWORDS.has(w)));
  return run[0] === 'do' && run[1] === 'export' && first === 'for' && of === 'in' && [`$${name}`, `\${${name}}`].includes(word.replaceAll(SPLIT, ''))
    && turns.every((w) => /^[A-Za-z_]\w*(?:=[^\s\0\u0001]*)?$/.test(w) && !STEERS.test(w));
}
// export may set any of them where the shell fills in the name.
const steered = (words: string[], head: string, before: string[][]) => words.some((w) => (STEERS.test(w) && !(OWN_CODE.test(w) && /^(?:node|python3?)$/.test(head))) || (head === 'export' && /^[^=]*[$`]/.test(w) && !looped(w, words, before)));
// tar's options that take a value, line for one it runs; the compressors, and the checkpoint actions, that run no text they are given.
const TAR: Valued = {
  ...Object.fromEntries(['b', 'C', 'f', 'g', 'H', 'K', 'L', 'N', 'T', 'V', 'X', '--checkpoint'].map((name) => [name, 'other'])),
  ...Object.fromEntries(['F', 'I', '--checkpoint-action', '--info-script', '--new-volume-script', '--rmt-command', '--rsh-command', '--to-command', '--use-compress-program'].map((name) => [name, 'line'])),
};
const DISPLAYS = /^(?:bell|dot|echo|sleep|totals|ttyout|wait)\b/;
const COMPRESSOR = /^(?:\S*\/)?(?:[lp]?b(?:un)?zip2|[ip]?gzip|gunzip|(?:un)?pigz|p?lzip|lunzip|(?:un)?(?:lz4|lzma|brotli|compress)|lzop|(?:p|un)?xz|pixz|(?:p|un)?zstd|zstdmt|(?:bz|gz|lz4|xz|z|zstd)cat)(?: -[\w=-]+)*$/;
// Whether a tar call runs a program its options name. The letters of a first word without a dash take their values from the words after it, in turn.
function tarRuns([, first = '', ...rest]: string[]): boolean {
  const words = /^\w+$/.test(first) ? [...first.split('').flatMap((letter) => (TAR[letter] ? [`-${letter}`, rest.shift() ?? ''] : [])), ...rest] : [first, ...rest];
  return words.some((word, k) => {
    const { is, value } = option(word, words[k + 1], TAR);
    return is === 'line' && !COMPRESSOR.test(value.replace(/^\$\((?:command -v|which) ([\w-]+)\)/, '$1')) && !DISPLAYS.test(value);
  });
}
// How a shell reads a redirection: what may stand before its < or > (descriptor digits, {name}, the & of &>), whether & before >
// starts one, and whether zsh's ! or | after > or >& belongs to the operator.
type Reading = { prefix: RegExp; amp: boolean; zsh: boolean };
export const READINGS: Reading[] = [
  { prefix: /^(\d*|\{[A-Za-z_][A-Za-z0-9_]*\}|&)$/, amp: true, zsh: false }, // bash 4.1 and later
  { prefix: /^(\d*|&)$/, amp: true, zsh: false }, // bash 3.2
  { prefix: /^(\d?|\{[A-Za-z_][A-Za-z0-9_]*\}|&)$/, amp: true, zsh: true }, // zsh
  { prefix: /^(\d?|\{[A-Za-z_][A-Za-z0-9_]*\})$/, amp: false, zsh: false }, // ksh93
  { prefix: /^\d?$/, amp: false, zsh: false }, // dash
];

// Where a $'...' body holds a NUL, bash ends that body and zsh the program's argument; CUT marks the place in zsh's word.
const CUT = '\uffff';
// zsh also expands $=name, $~name, $^name and $+name.
const EXPANSION = /[A-Za-z_0-9{@*#?$!=~^+-]/;
// ${ cmd; } and ${| cmd; } (bash 5.3, ksh93, mksh) run cmd as a substitution does: a blank or | after ${.
const FUNSUB = /^[ \t\n|]$/;
// git's own options that take a value as the next word (git.c handle_options).
export const GIT_VALUES = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--shallow-file', '--attr-source']);

// The characters the readings of one tool command may scan in all; a nesting past the depth limit throws OVER too. A body is read again from each substitution and an unclosed
// quote reads to the line's end on each row, quadratic in their number: a command over the budget is refused before the readings
// exhaust the memory or the hook's time.
const BUDGET = 2_000_000;
let scanned = 0;
// Starts the budget anew, for a command judged once more.
export const freshBudget = () => { scanned = 0; };
// The targets of the command's redirections, which its calls do not hold (namesOwnerFile); written: those an operator with > may write.
export let redirects: string[] = [];
export let written: string[] = [];
// Whether a here-document of the command read as data; beside: the first program the guard does not know, which may run one.
export let data = false;
export let beside = '';
export const charge = (n: number) => {
  if ((scanned += n) > BUDGET) throw OVER;
};

// What a start of git in the repository counts against the budget, as it takes some 10 ms.
export const GIT_START = 2000;

export type Sub = { text: string; skip: boolean };
// file: the name of the Markdown file cat writes the body to.
type Doc = { delim: string; strip: boolean; quoted: boolean; body: string; file?: string };
// Forgets the redirections of the text read before.
export const forgetRedirects = () => {
  redirects = [];
  written = [];
  data = false;
  beside = '';
};
// The simple commands of a shell line as word lists without their redirections, split at ; & | ( ) and newlines. A substitution
// ($(...), ${ ...; }, `...`) stays in its word, which counts as filled, and its text goes into subs; an unquoted expansion marks its
// word SPLIT.
// A & or | inside a redirection (2>&1, &>, >|) splits nothing, and an unquoted < or > ends the word before it. A redirection that
// ends in an unquoted operator takes the next word as its target. shell says which shell's redirections to read. The text of
// each substitution inside double quotes, which the shell runs too, goes into subs. A here-document body reads as commands, row by
// row as the line goes on, except where skip holds and every command of the line is a SAFE one: then only the substitutions of an
// unquoted body read as commands. The quoted body of a Markdown file cat writes may also stand beside a program the guard does not know
// (MARKDOWN). An unclosed quote takes the rest of its row as its word, so an apostrophe in a here-document
// body hides no later row. scripts: every body reads as commands too, as the command runs a file it writes (calls.mts).
// The text of a $'...' body as bash reads it: \xHH, octal, \u and \U code points, \cX and the letter escapes; another escaped
// character keeps its backslash.
const LETTERS: Record<string, string> = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
const ansiC = (body: string) =>
  body.replace(/\\(?:([0-7]{1,3})|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|c([\s\S])|([\s\S]))/g, (all, octal, hex, u, U, control, other) => {
    const point = octal !== undefined ? parseInt(octal, 8) & 0xff : hex !== undefined ? parseInt(hex, 16) : parseInt(u ?? U ?? 'x', 16);
    if (!Number.isNaN(point)) return point <= 0x10ffff ? String.fromCodePoint(point) : all;
    if (control !== undefined) return String.fromCharCode(control.charCodeAt(0) & 0x1f);
    return LETTERS[other] ?? all;
  });

// The index of the bracket that closes a substitution whose body starts at from, as a shell finds it: quotes and backslashes hide
// brackets, and so do a # comment, a here-document body and a case pattern's ) (one at the depth its case opened at); within a
// case no } closes. The line's length when none closes it.
const WORD_EDGE = /[\s;&|()]/;
function closer(line: string, from: number, open: string, close: string) {
  let depth = 1;
  let quote = '';
  const cases: number[] = [];
  const docs: { delimiter: string; strip: boolean }[] = [];
  const edge = (at: number) => at < from || at >= line.length || WORD_EDGE.test(line[at]!);
  const word = (at: number, w: string) => edge(at - 1) && line.startsWith(w, at) && edge(at + w.length);
  let k = from;
  for (; k < line.length; k++) {
    const c = line[k];
    if (quote === "'") { if (c === "'") quote = ''; }
    else if (c === '\\') k++;
    else if (quote) { if (c === '"') quote = ''; }
    else if (c === "'" || c === '"') quote = c;
    else if (c === '#' && edge(k - 1)) { const nl = line.indexOf('\n', k); k = (nl < 0 ? line.length : nl) - 1; }
    else if (c === '<' && line[k + 1] === '<' && line[k + 2] !== '<') {
      const m = /^<<(-?)[ \t]*((?:'[^']*'|"[^"]*"|\\.|[^\s;&|()<>])+)/.exec(line.slice(k));
      if (m) { docs.push({ delimiter: m[2]!.replace(/['"\\]/g, ''), strip: m[1] === '-' }); k += m[0].length - 1; }
    } else if (c === '\n' && docs.length) {
      // Each body runs to its delimiter's row; the scan goes on after the last one.
      for (const doc of docs.splice(0)) {
        let row = k + 1;
        for (; row < line.length; ) {
          const nl = line.indexOf('\n', row);
          const end = nl < 0 ? line.length : nl;
          const text = line.slice(row, end);
          k = end;
          row = end + 1;
          if ((doc.strip ? text.replace(/^\t+/, '') : text) === doc.delimiter) break;
        }
        if (row >= line.length) k = line.length;
      }
      k--;
      if (k >= line.length - 1) k = line.length;
    } else if (word(k, 'case')) { cases.push(depth); k += 3; }
    // case counts as a word anywhere (a missed one could end the body early), esac only where a command starts (after ; & | or a
    // newline): an esac read too eagerly could end the body early, one read too rarely only lengthens it.
    else if (word(k, 'esac') && cases.length && /(^|[;&|\n])[ \t]*$/.test(line.slice(Math.max(from, k - 64), k))) { cases.pop(); k += 3; }
    // A brace counts only as the reserved word: a { alone, a } after ; & or a newline.
    else if (c === open && (open === '(' || (edge(k - 1) && edge(k + 1)))) depth++;
    else if (c === close && (open === '{' ? cases.length > 0 || !/[;&\n][ \t]*$/.test(line.slice(Math.max(from, k - 64), k)) : cases.at(-1) === depth)) continue;
    else if (c === close && --depth === 0) break;
  }
  charge(k - from);
  return Math.min(k, line.length);
}

export function commands(line: string, subs: Sub[], shell: Reading, skip: boolean, scripts = false): string[][] {
  charge(line.length);
  const out: string[][] = [];
  let words: string[] = [];
  let word = '';
  // cli: one of the first seen words names the CLI. Each word is looked at once, as a call may have thousands the shell fills in.
  let cli = false;
  let seen = 0;
  // quoted: the word has a quoted or escaped part. dollar: it has a $'...' or $"..." part. operator: the word's length after its
  // last unquoted redirection character. delimiter: the target is a here-document delimiter; strip: its operator is <<-.
  let quoted = false;
  let dollar = false;
  let redirection = false;
  let operator = 0;
  // tail: the last three characters of the word's operator run, all that open reads: a test of the whole word copies it each time.
  let tail = '';
  let target = false;
  let writing = false;
  let delimiter = false;
  let strip = false;
  // code: a command here may run a here-document body or another command's output. keep: a shell may end a body elsewhere than
  // this reading does. Either keeps every body read as commands.
  let code = !skip;
  let keep = false;
  // unknown: a program outside SAFE that is given nothing but words written out may stand here, which runs a body only where it gets its file.
  let unknown = false;
  // fed: the command being read takes the output of the one before it. own, outputs: its here-documents and the files it writes.
  let fed = false;
  let own: Doc[] = [];
  let outputs: string[] = [];
  const docs: Doc[] = [];
  let pending: Doc[] = [];
  const found: Sub[] = [];
  // filled: a substitution or a parameter expansion outside single quotes fills in part of the word.
  let filled = false;
  const fill = () => {
    filled = true;
  };
  // split: an unquoted expansion fills in part of the word, which the shell may split into several words.
  let split = false;
  const spread = () => {
    filled = true;
    split = true;
  };
  // A substitution whose end this reading and a shell's may place apart, read to that end too: no body on the line reads as data.
  const apart = (text: string, skips: boolean) => {
    found.push({ text, skip: skips });
    keep = true;
  };
  // An unquoted substitution whose bracket opens at at and whose body starts at from: its body up to the matching bracket reads as
  // commands, and so does the body up to the bracket a shell takes, where a quote inside hides one from the count. Where it ends.
  const substitution = (at: number, from: number, open: string, close: string) => {
    let depth = 0;
    let k = at;
    for (; k < line.length; k++) {
      if (line[k] === open) depth++;
      else if (line[k] === close && --depth === 0) break;
    }
    const end = closer(line, from, open, close);
    const skips = ASSIGNMENT.test(word) && !redirection && !target;
    found.push({ text: line.slice(from, k), skip: skips });
    if (end !== k) apart(line.slice(from, end), skips);
    return Math.min(end, line.length - 1);
  };
  // bash, zsh, dash and ksh read a delimiter written with $'...' or $"..." differently.
  const heredoc = (delim: string, dash: boolean) => {
    if (dollar || !/^[\w.-]+$/.test(delim)) keep = true;
    else {
      own.push({ delim, strip: dash, quoted, body: '' });
      pending.push(own.at(-1)!);
    }
  };
  const redirect = (to: string) => {
    redirects.push(to);
    if (writing) {
      written.push(to);
      outputs.push(to);
    }
  };
  // test: the word [[ stands open (1), or its ]] was the last word (2).
  let test = 0;
  // Whether a command starts at a word without a separator before it: behind a test's ]], and at the { behind a function's name, always or another body.
  const starts = (to: string) => {
    const behind = test === 2, first = behind ? undefined : words.find((w) => !KEYWORDS.has(w));
    if (behind) test = 0;
    if (quoted) return behind;
    if (to === '[[' && first === undefined) test = 1;
    else if (to === ']]' && test === 1) test = 2;
    return behind || (to === '{' && (first === 'function' || /^(?:always|\})$/.test(words.at(-1) ?? '')));
  };
  const end = () => {
    if (redirection) {
      writing = word.slice(0, operator).includes('>');
      target = !quoted && operator === word.length;
      const op = /(^|[^<])<<(-?)$/.exec(word.slice(0, operator));
      delimiter = op !== null && target;
      strip = op?.[2] === '-';
      if (op && !target) heredoc(word.slice(operator), strip);
      if (!target) redirect(word.slice(operator));
    } else if (word || quoted) {
      const kept = word.includes(CUT) ? word.slice(0, word.indexOf(CUT)) : word;
      while (!cli && seen < words.length) cli = CLI_FILES.has(program(words[seen]!)) || CLI_PACKAGE.test(shown(words[seen++]!));
      if (!target && starts(kept)) command();
      // Only a query field (query=, HTTPie's query:=) or a JSON body's query member ("query") carries the mark: the judges read it there alone.
      if (!target) words.push((filled && (/query:?=|"query"/.test(kept) || cli) ? kept + FILLED : kept) + (split ? SPLIT : ''));
      else if (delimiter) heredoc(word, strip);
      else redirect(kept);
      target = false;
    }
    word = '';
    quoted = false;
    dollar = false;
    redirection = false;
    filled = false;
    split = false;
  };
  const cut = () => {
    end();
    target = false;
    command();
  };
  // The command of the words read so far.
  const command = () => {
    if (words.length) {
      // Any other command may run a body or redefine a program: an assignment that steers one (PATH=.), a wrapper option whose value this reading
      // may take for the program (nice -n takes a number), a program by path (./cat) or another keyword.
      const run = unwrap(words);
      const lead = typeof run === 'string' ? words : words.slice(0, words.length - run.filter((w) => w !== RUN_FILL).length);
      const head = typeof run === 'string' ? '' : run[0] ?? '';
      const steers = typeof run === 'string' || lead.some((w, k) => w.startsWith('-') && !(head && w === '-n' && lead[k - 1] === 'nice' && /^\d+$/.test(lead[k + 1] ?? ''))) || steered(words, head, out) || (head.includes('/') && !installed(head, out));
      if (steers || !(SAFE.has(program(head)) || (!head && lead.length))) {
        if (steers || fed || SHELLS.has(program(head)) || NAMED.has(head) || [...lead, ...run].some((w) => /[$`*?[{]/.test(w))) code = true;
        else unknown = true;
        if (skip && typeof run !== 'string' && !SAFE.has(program(head))) beside ||= [head, ...(SHELLS.has(program(head)) ? run.slice(1, 2) : [])].map((w) => shown(w).split('/').pop()).join(' ');
      }
      if (typeof run !== 'string') {
        const sub = run.findIndex((w, k) => k > 0 && !w.startsWith('-') && !GIT_VALUES.has(run[k - 1]!));
        if (program(head) === 'git' && run.slice(0, sub < 0 ? undefined : sub).some((w) => w.startsWith('-c') || w.startsWith('--config-env'))) code = true;
        // set gives its words to a later call, as "$1".
        if (['find', 'set'].includes(program(head)) && run.some((w) => /^-(?:exec|ok)/.test(w))) code = true;
        if (['npx', 'pnpm', 'npm', 'uv', 'uvx', 'set'].includes(program(head)) && run.some((w) => SHELLS.has(program(w)) || /^(?:-c|--call|--shell-mode)/.test(w))) code = true;
        if (program(head) === 'tar' && tarRuns(run)) code = true;
      }
      out.push(words);
      const [to = ''] = outputs;
      if (words.length === 1 && words[0] === 'cat' && outputs.length === 1 && MARKDOWN.test(to)) for (const doc of own) if (doc.quoted) doc.file = fold(shown(to).split('/').pop()!);
    }
    own = [];
    outputs = [];
    words = [];
    cli = false;
    seen = 0;
  };
  // The word is a redirection that ends in an operator character matching last, with no quoted part (an empty quote adds none).
  const open = (last: RegExp) => redirection && !quoted && operator === word.length && last.test(tail);
  const rowEnd = (from: number) => { const n = line.indexOf('\n', from); return n < 0 ? line.length : n; };
  // Takes the bodies of the pending here-documents out of the line from the row start from on; returns where the next row starts.
  // A body ends before the first row equal to its delimiter, with its leading tabs stripped after <<-.
  const bodies = (from: number) => {
    for (const doc of pending) {
      const start = from;
      let stop = line.length;
      while (from < line.length) {
        const next = rowEnd(from);
        const row = line.slice(from, next);
        if ((doc.strip ? row.replace(/^\t+/, '') : row) === doc.delim) {
          stop = from;
          from = next + 1;
          break;
        }
        // bash and zsh join a row that ends in a backslash with the next one before they compare it, dash and ksh do not.
        if (!doc.quoted && row.endsWith('\\')) keep = true;
        from = next + 1;
      }
      doc.body = line.slice(start, stop);
    }
    for (const doc of pending) docs.push(doc);
    pending = [];
    return from;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" || (c === '$' && line[i + 1] === "'")) {
      // $'...' takes backslash escapes, a plain single quote none.
      const ansi = c === '$';
      dollar ||= ansi;
      const start = i + (ansi ? 2 : 1);
      let j = start;
      for (; j < line.length && line[j] !== "'"; j++) if (ansi && line[j] === '\\') j++;
      let stop = Math.min(j, line.length);
      if (j >= line.length) {
        charge(j - i);
        stop = rowEnd(i);
        j = stop - 1;
      }
      const body = ansi ? ansiC(line.slice(start, stop)) : line.slice(start, stop);
      const nul = body.indexOf('\0');
      word += nul < 0 ? body : shell.zsh ? `${body.slice(0, nul)}${CUT}` : body.slice(0, nul);
      quoted = true;
      i = j;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < line.length && line[j] !== '"'; j++) {
        if (line[j] === '\\' && '"\\$`'.includes(line[j + 1] ?? '')) j++;
        else if (line[j] === '$' && line[j + 1] === '(') {
          let depth = 0;
          let k = j + 1;
          for (; k < line.length; k++) {
            if (line[k] === '(') depth++;
            else if (line[k] === ')' && --depth === 0) break;
          }
          found.push({ text: line.slice(j + 2, k), skip: !redirection && !target });
          // A quote or escape inside can hold the ) the count took as the end: the body up to the ) a shell takes reads too.
          const end = closer(line, j + 2, '(', ')');
          if (end !== k) apart(line.slice(j + 2, end), !redirection && !target);
          word += line.slice(j, k + 1);
          fill();
          j = k;
          continue;
        } else if (line[j] === '`') {
          const close = line.indexOf('`', j + 1);
          const stop = close < 0 ? line.length : close;
          found.push({ text: line.slice(j + 1, stop), skip: !redirection && !target });
          word += line.slice(j, stop + 1);
          fill();
          j = stop;
          continue;
        } else if (line[j] === '$' && line[j + 1] === '{' && FUNSUB.test(line[j + 2] ?? '')) {
          let depth = 0;
          let k = j + 1;
          for (; k < line.length; k++) {
            if (line[k] === '{') depth++;
            else if (line[k] === '}' && --depth === 0) break;
          }
          found.push({ text: line.slice(j + (line[j + 2] === '|' ? 3 : 2), k), skip: !redirection && !target });
          const end = closer(line, j + 2, '{', '}');
          if (end !== k) apart(line.slice(j + (line[j + 2] === '|' ? 3 : 2), end), !redirection && !target);
          word += line.slice(j, k + 1);
          fill();
          j = k;
          continue;
        } else if (line[j] === '$' && EXPANSION.test(line[j + 1] ?? '')) fill();
        word += line[j];
      }
      if (j >= line.length) {
        charge(j - i);
        j = rowEnd(i) - 1;
      }
      quoted = true;
      i = j;
    } else if (c === '\\') {
      if (line[i + 1] !== undefined && line[i + 1] !== '\n') {
        word += line[i + 1];
        quoted = true;
      }
      i++;
    } else if (c === '$' && line[i + 1] === '"') {
      // $"..." reads as its quote.
      dollar = true;
    } else if (c === '$' && (line[i + 1] === '(' || (line[i + 1] === '{' && FUNSUB.test(line[i + 2] ?? '')))) {
      if (!ASSIGNMENT.test(word)) code = true;
      spread();
      const brace = line[i + 1] === '{';
      const end = brace ? substitution(i + 1, i + (line[i + 2] === '|' ? 3 : 2), '{', '}') : substitution(i + 1, i + 2, '(', ')');
      word += line.slice(i, end + 1);
      i = end;
    } else if (c === '`') {
      // An unquoted backtick substitution, as the $( one.
      if (!ASSIGNMENT.test(word)) code = true;
      spread();
      const close = line.indexOf('`', i + 1);
      const stop = close < 0 ? line.length : close;
      found.push({ text: line.slice(i + 1, stop), skip: ASSIGNMENT.test(word) && !redirection && !target });
      word += line.slice(i, stop + 1);
      i = stop;
    } else if (c === '#' && !word && !quoted) {
      while (i + 1 < line.length && line[i + 1] !== '\n') i++;
    } else if (line[i + 1] === '(' && (((c === '<' || c === '>') && !open(/[<>]$/)) || (c === '=' && shell.zsh && !word && !quoted))) {
      // A process substitution is part of its word, which reads as filled in, and the call goes on after it.
      code = true;
      fill();
      const end = substitution(i + 1, i + 2, '(', ')');
      word += `$${line.slice(i + 1, end + 1)}`;
      i = end;
    } else if (c === '<' || c === '>') {
      // >> << <<< <> stay one operator.
      const joined = open(/[<>]$/);
      if (!joined) {
        if (quoted || redirection || !shell.prefix.test(word)) end();
        redirection = true;
      }
      word += c;
      operator = word.length;
      tail = ((joined ? tail : '') + c).slice(-3);
    } else if ((c === '&' && open(/[<>]$/)) || (c === '|' && open(shell.zsh ? />&?$/ : />$/))) {
      word += c;
      operator = word.length;
      tail = (tail + c).slice(-3);
    } else if (c === '&' && shell.amp && line[i + 1] === '>') {
      end();
      word = c;
    } else if (c !== undefined && ';&|()\n'.includes(c)) {
      // A ( after a word defines a function, which may redefine a program; one that starts a command opens a subshell.
      if (c === '(' && (words.length || word)) code = true;
      const idle = !words.length && !word && !quoted;
      cut();
      fed = c === '|' ? line[i - 1] !== '|' && line[i + 1] !== '|' : idle && fed;
      if (c === '\n' && skip) i = bodies(i + 1) - 1;
    } else if (c === ' ' || c === '\t') {
      // Space and tab are the shell blanks; a carriage return stays in its word.
      end();
    } else {
      // <<- takes a target like <<, and so do zsh's >! >>! >&! &>!.
      const more = (c === '-' && open(/(^|[^<])<<$/)) || (c === '!' && shell.zsh && open(/(^|[^<])>&?$/));
      // ${ ... } other than ${name} may hold a << that is no here-document, or run commands (ksh's ${ cmd; }).
      if (c === '$' && line[i + 1] === '{' && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(line.slice(i, i + 80))) code = true;
      if (c === '$' && EXPANSION.test(line[i + 1] ?? '')) spread();
      word += c;
      if (more) {
        operator = word.length;
        tail = (tail + c).slice(-3);
      }
    }
  }
  cut();
  for (const sub of found) subs.push({ text: sub.text, skip: sub.skip && !code && !unknown });
  // Whether an unknown program may get the file: a call names it, or a redirection reads it.
  const passedOn = (file: string) => {
    const names = (w: string) => fold(shown(w)).includes(file);
    return out.some((call) => !KEEPS(call) && call.some(names)) || redirects.filter(names).length > written.filter(names).length;
  };
  for (const doc of docs) {
    const read = code || keep || (unknown && (!doc.file || passedOn(doc.file)));
    if (!read) data = true;
    if (read || scripts) for (const words of commands(doc.body, subs, shell, false)) out.push(words);
    // The shell runs each substitution in an unquoted body; reading from its start keeps a quote before it from hiding it. ${name}
    // and an escaped mark run nothing, and a later substitution has its own read. Each read runs to the body's end, quadratic: BUDGET bounds it.
    if (!read && !doc.quoted) for (const m of doc.body.matchAll(/\\[\s\S]|\$\(|\$\{(?![A-Za-z_][A-Za-z0-9_]*\})|`/g)) if (!m[0].startsWith('\\')) for (const words of commands(doc.body.slice(m.index + m[0].length), subs, shell, false)) out.push(words);
  }
  return out;
}
