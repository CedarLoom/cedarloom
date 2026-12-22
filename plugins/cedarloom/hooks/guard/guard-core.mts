// PreToolUse guard for Bash, Monitor and PowerShell: refuses the calls that are the owner's to make on the repository and issue hosts
// (admin settings, merges outside the merge path, releases, host tokens, removals without the owner's consent, owner labels). It reads
// the shell command into calls and gives each to the judge of its program: one per host CLI (gh in github.mts, glab in gitlab.mts, gt,
// fj and tea in gitea.mts, az in azure.mts, acli in jira.mts), git's for the calls that print the stored credentials, the cedarloom
// CLI's, and the HTTP clients' (http.mts, az rest too) for requests to a provider's API host. It refuses only what it recognizes; a
// command it cannot read within its budget, and any error of its own, it refuses (agents block on its failure too). A config that
// cannot load fails closed: the guard runs as if on, lets no dispatch through and says why. It stops a mistaken session, not one that works around it. Off while the feature guard is off.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { hookConfig } from '../../core/hook-config.mts';
import { type Guarded, ownerSetting, readyClass } from '../../core/config.mts';
import { logReady, readyDecision, type ReadyTarget } from '../../core/ready-label.mts';
import { logBodyEdit, logRemoval } from '../../core/removal-log.mts';
import { type Edited, type Old, readEdits, sentText } from './body-edit.mts';
import { actionOf, type ActionEntry, logActions } from './action-log.mts';
import { OPERATIONS } from '../../providers/call.mts';
import { PROVIDERS } from '../../providers/session/contract.mts';
import { criticalLabel, optionValues, ownerLabel, ownerLabels, ownersRead, readyLabel, riskLabelIn } from '../../core/guard-calls.mts';
import { CALL_WRITE, CLI_EXT_APPROVE, CLI_FILES, CLI_MERGE, CLI_MODEL, CLI_PACKAGE, CLI_SETTINGS, CONFIG_EDIT, HOST_SWITCH, OWNER_FILE, FILLED, GIT_ALIAS, PLAN_UNREAD, LABEL, LABEL_UNREAD, NEXT, READY, RELAXED, RELEASE, REMOVAL, REMOVALS, BODY, type BodyEdit, collectingEdits, RUNNERS, SCRIPT_EXTENSIONS, SHELL_UNREAD, SPLIT, TOKEN, held, passingFor, program, shown } from '../../core/guard-names.mts';
import { consented, dispatchAllowed, firstRefused, ghCategory, REPLY, runGh } from './github.mts';
import { folder, pushFolders, pushedTags } from './git-push.mts';
import { backlogCategory, backlogLabelRefs, unreadPlan } from './backlog.mts';
import { switchedByFile, switchedByShell } from './host-switches.mts';
import { known } from './known-values.mts';
import { disk, namesOwnerFile, writesOwnerFile, writeTargets } from './owner-files.mts';
import { cedarloomReadyRefs, ghReadyRefs, UNREAD_REF, type ReadyRef } from './ready.mts';
import { azCategory } from './azure.mts';
import { fjCategory, gtCategory, teaCategory } from './gitea.mts';
import { acliCategory } from './jira.mts';
import { glabCategory } from './gitlab.mts';
import { azRestCategory, CLIENTS, httpCategory } from './http.mts';

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
// Programs that run their words as a command line.
const EVALS = new Set(['eval', 'iex', 'invoke-expression']);
// Programs that run the command after their own options; the options listed take a value as the next word.
const WRAPPERS = new Map(Object.entries({
  env: new Set(['-u', '--unset', '-C', '--chdir']),
  command: new Set(),
  exec: new Set(['-a']),
  builtin: new Set(),
  nohup: new Set(),
  time: new Set(['-f', '-o']),
  nice: new Set(['-n']),
  stdbuf: new Set(['-i', '-o', '-e']),
  watch: new Set(['-n', '--interval']),
  sudo: new Set(['-u', '-g', '-C', '-D', '-p', '-h', '-r', '-t', '-R', '-T', '-U']),
  timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  // xargs' short options are read letter by letter (xargsOption).
  xargs: new Set(['--max-args', '--max-lines', '--max-procs', '--max-chars', '--delimiter', '--eof', '--arg-file', '--process-slot-var']),
  caffeinate: new Set(['-t', '-w']),
  setsid: new Set(),
  arch: new Set(['-arch', '-d', '-e']),
  // flock and script run the command after a file word (flock's lock, script's typescript), or a -c line.
  flock: new Set(['-w', '--wait', '--timeout', '-E', '--conflict-exit-code']),
  script: new Set(['-t', '-T', '-E', '--echo', '-I', '--log-in', '-O', '--log-out', '-B', '--log-io', '--log-timing', '-m', '--logging-format', '-o', '--output-limit']),
}));
// A word the shell or a wrapper fills in at run time: xargs' and parallel's arguments, find's {}.
const RUN_FILL = `$${SPLIT}`;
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
// The cedarloom command's host call script, which a runner runs by its path (callCategory).
const CALL_FILES = SCRIPT_EXTENSIONS.map((e) => `call${e}`);
const EXT_FILES = new Set(SCRIPT_EXTENSIONS.map((e) => `ext${e}`));
// npm/npx boolean flags that take no following value word when npm strips its own options before --.
const NPM_BOOL = new Set(['-y', '--yes', '--no', '-s', '--silent', '-q', '--quiet', '--verbose', '--offline', '--prefer-offline', '--prefer-online', '--ws', '--workspaces', '--include-workspace-root']);
// Shell words that can stand before a command.
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
// Programs, builtins and loop words that run no file or text they are given as shell commands: a here-document body fed to one is data,
// and a line made of them only runs no body. node, python, perl, ruby, awk and sed run their own code, which the guard does not read; git does with
// -c or --config-env, find with -exec, and a package runner runs a shell its words name. A session provider's CLI takes texts for its workers.
const SAFE = new Set(['cat', 'tee', 'gh', 'git', 'jq', 'node', 'python', 'python3', 'cd', 'mkdir', 'echo', 'printf', 'true', 'false', 'test', 'ls', 'rm', 'mv', 'cp', 'touch', 'chmod', 'head', 'tail', 'wc', 'grep', 'diff',
  'perl', 'awk', 'sed', 'sort', 'uniq', 'cut', 'tr', 'rg', 'cmp', 'curl', 'ln', 'stat', 'file', 'basename', 'dirname', 'realpath', 'readlink', 'pwd', 'mktemp', 'date', 'sleep', 'seq', 'shasum', '[', '[[', ':', 'for', 'done', 'fi', 'export', 'set', 'unset', 'wait', 'exit', 'break', 'continue', 'return', 'shift', 'local',
  'sha256sum', 'base64', 'od', 'ps', 'which', 'type', 'tar', 'tsc', 'actionlint', 'npx', 'pnpm', 'npm', 'uv', 'uvx',
  'ruby', 'claude', 'find', 'uptime', 'pgrep', 'kill', 'ruff', 'typos', ...PROVIDERS]);
// A program by a path that names an installed one: below a bin folder named from the root, or a project's own packages or Python. Not one the
// command itself may have put there: with a redirection, or a call before it that may write and names it, a folder above it, a bin folder or
// what the shell fills in.
const INSTALLED = /^(?:\/|~\/)(?:[^/]+\/)*\.?bin\/[^/]+$|(?:^|\/)(?:node_modules\/\.bin\/[^/]+|\.?venv\/bin\/python[\d.]*)$/;
// A project's own packages, and what fills them.
const PROJECT = /(?:^|\/)(?:node_modules\/\.|\.?venv\/)bin\//;
const INSTALLERS = new Set(['npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx', 'corepack', 'uv', 'uvx', 'pip', 'pip3', 'poetry', 'tar', 'unzip']);
function installed(path: string, before: string[][]) {
  const above = (w: string) => { const named = w.replace(/^-+[\w-]*=?/, ''); return named.length > 1 && (path.startsWith(named) || named.includes(path)); };
  const writers = before.filter((c) => !reads(c) && c[0] !== path && !c.every((w) => ASSIGNMENT.test(w)));
  const names = (c: string[]) => (INSTALLERS.has(program(c[0] ?? '')) && PROJECT.test(path)) || c.some((w, i) => filled(w) || /(?:^|\/)\.?bin\/?$/.test(w) || (i > 0 && (program(w) === program(path) || above(w))));
  return INSTALLED.test(path) && !redirects.some((to) => filled(to) || program(to) === program(path)) && !writers.some(names)
    && !(writers.length && before.some((c) => program(c[0] ?? '') === 'cd' && above(c[1] ?? '')));
}
// An assignment that chooses which program a name runs, how a shell splits a word or what a program loads or runs beside its work.
const STEERS = /^(?:(?:f|cd|module_)?path|IFS|ENV|HOME|ZDOTDIR|PS4|PROMPT_COMMAND|XDG_\w*|BASH_\w*|LD_\w*|DYLD_\w*|GIT_\w*|NODE_\w*|PYTHON\w*|PERL\w*|AWK\w*|LESS\w*|\w*(?:SHELL|PAGER|EDITOR|VISUAL|BROWSER|OPTS|OPTIONS))\+?=/i;
// How a shell reads a redirection: what may stand before its < or > (descriptor digits, {name}, the & of &>), whether & before >
// starts one, and whether zsh's ! or | after > or >& belongs to the operator.
type Reading = { prefix: RegExp; amp: boolean; zsh: boolean };
const READINGS: Reading[] = [
  { prefix: /^(\d*|\{[A-Za-z_][A-Za-z0-9_]*\}|&)$/, amp: true, zsh: false }, // bash 4.1 and later
  { prefix: /^(\d*|&)$/, amp: true, zsh: false }, // bash 3.2
  { prefix: /^(\d?|\{[A-Za-z_][A-Za-z0-9_]*\}|&)$/, amp: true, zsh: true }, // zsh
  { prefix: /^(\d?|\{[A-Za-z_][A-Za-z0-9_]*\})$/, amp: false, zsh: false }, // ksh93
  { prefix: /^\d?$/, amp: false, zsh: false }, // dash
];

// The call aliased gives for an alias past its depth limit, which gitCategory refuses as GIT_ALIAS.
const DEEP_ALIAS = '\0alias';
// Where a $'...' body holds a NUL, bash ends that body and zsh the program's argument; CUT marks the place in zsh's word.
const CUT = '\uffff';
// zsh also expands $=name, $~name, $^name and $+name.
const EXPANSION = /[A-Za-z_0-9{@*#?$!=~^+-]/;
// ${ cmd; } and ${| cmd; } (bash 5.3, ksh93, mksh) run cmd as a substitution does: a blank or | after ${.
const FUNSUB = /^[ \t\n|]$/;
// git's own options that take a value as the next word (git.c handle_options).
const GIT_VALUES = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--shallow-file', '--attr-source']);

// The characters the readings of one tool command may scan in all; a nesting past the depth limit throws OVER too. A body is read again from each substitution and an unclosed
// quote reads to the line's end on each row, quadratic in their number: a command over the budget is refused before the readings
// exhaust the memory or the hook's time.
const BUDGET = 2_000_000;
let scanned = 0;
// The targets of the command's redirections, which its calls do not hold (namesOwnerFile); written: those an operator with > may write.
let redirects: string[] = [];
let written: string[] = [];
const OVER = new Error('over budget');
const charge = (n: number) => {
  if ((scanned += n) > BUDGET) throw OVER;
};

type Sub = { text: string; skip: boolean };
type Doc = { delim: string; strip: boolean; quoted: boolean; body: string };

// The simple commands of a shell line as word lists without their redirections, split at ; & | ( ) and newlines. A substitution
// ($(...), ${ ...; }, `...`) stays in its word, which counts as filled, and its text goes into subs; an unquoted expansion marks its
// word SPLIT.
// A & or | inside a redirection (2>&1, &>, >|) splits nothing, and an unquoted < or > ends the word before it. A redirection that
// ends in an unquoted operator takes the next word as its target. shell says which shell's redirections to read. The text of
// each substitution inside double quotes, which the shell runs too, goes into subs. A here-document body reads as commands, row by
// row as the line goes on, except where skip holds and every command of the line is a SAFE one: then only the substitutions of an
// unquoted body read as commands. An unclosed quote takes the rest of its row as its word, so an apostrophe in a here-document
// body hides no later row.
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

function commands(line: string, subs: Sub[], shell: Reading, skip: boolean): string[][] {
  charge(line.length);
  const out: string[][] = [];
  let words: string[] = [];
  let word = '';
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
    else pending.push({ delim, strip: dash, quoted, body: '' });
  };
  const redirect = (to: string) => {
    redirects.push(to);
    if (writing) written.push(to);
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
      // Only a query field (query=, HTTPie's query:=) or a JSON body's query member ("query") carries the mark: the judges read it there alone.
      if (!target) words.push((filled && (/query:?=|"query"/.test(kept) || words.some((w) => CLI_FILES.has(program(w)) || CLI_PACKAGE.test(shown(w)))) ? kept + FILLED : kept) + (split ? SPLIT : ''));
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
    if (words.length) {
      // Any other command may run a body or redefine a program: an assignment that steers one (PATH=.), a wrapper option whose value this reading
      // may take for the program, a program by path (./cat) or another keyword.
      const run = unwrap(words);
      const lead = typeof run === 'string' ? words : words.slice(0, words.length - run.filter((w) => w !== RUN_FILL).length);
      const head = typeof run === 'string' ? '' : run[0] ?? '';
      if (lead.some((w) => w.startsWith('-')) || words.some((w) => STEERS.test(w)) || (head.includes('/') && !installed(head, out)) || typeof run === 'string' || !(SAFE.has(program(head)) || (!head && lead.length))) code = true;
      if (typeof run !== 'string') {
        const sub = run.findIndex((w, k) => k > 0 && !w.startsWith('-') && !GIT_VALUES.has(run[k - 1]!));
        if (program(head) === 'git' && run.slice(0, sub < 0 ? undefined : sub).some((w) => w.startsWith('-c') || w.startsWith('--config-env'))) code = true;
        if (program(head) === 'find' && run.some((w) => /^-(?:exec|ok)/.test(w))) code = true;
        if (['npx', 'pnpm', 'npm', 'uv', 'uvx'].includes(program(head)) && run.some((w) => SHELLS.has(program(w)) || /^(?:-c|--call|--shell-mode)/.test(w))) code = true;
      }
      out.push(words);
    }
    words = [];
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
      cut();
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
  for (const sub of found) subs.push({ text: sub.text, skip: sub.skip && !code });
  for (const doc of docs) {
    if (code || keep) for (const words of commands(doc.body, subs, shell, false)) out.push(words);
    // The shell runs each substitution in an unquoted body; reading from its start keeps a quote before it from hiding it. ${name}
    // and an escaped mark run nothing, and a later substitution has its own read. Each read runs to the body's end, quadratic: BUDGET bounds it.
    else if (!doc.quoted) for (const m of doc.body.matchAll(/\\[\s\S]|\$\(|\$\{(?![A-Za-z_][A-Za-z0-9_]*\})|`/g)) if (!m[0].startsWith('\\')) for (const words of commands(doc.body.slice(m.index + m[0].length), subs, shell, false)) out.push(words);
  }
  return out;
}

// Whether the shell fills in part of a word: a substitution, a parameter expansion or a wrapper's argument.
const filled = (word: string) => /[$`]/.test(word) || word.includes(FILLED) || word.includes(SPLIT);

// The words of the command a simple command runs after its keywords, assignments and wrappers, or the command line that env -S,
// watch, flock -c or script -c runs. xargs adds its input's words (RUN_FILL) at the end, or in place of its -I, -i, --replace or -J string.
function unwrap(words: string[]): string[] | string {
  let i = 0;
  let replace: string | null = null;
  let xargs = false;
  // xargs without a command runs echo.
  const filledIn = (rest: string[]) => !xargs || !rest.length ? rest : replace === null ? [...rest, RUN_FILL] : rest.map((w) => (w.includes(replace!) ? w.replaceAll(replace!, '$') + SPLIT : w));
  while (i < words.length) {
    const word = words[i] ?? '';
    const name = program(word);
    const takes = WRAPPERS.get(name);
    if (ASSIGNMENT.test(word) || KEYWORDS.has(word)) i++;
    else if (takes) {
      i++;
      while (i < words.length && ((words[i] ?? '').startsWith('-') || (name === 'env' && ASSIGNMENT.test(words[i] ?? '')) || (name === 'timeout' && /^\d/.test(words[i] ?? '')))) {
        // -- ends a wrapper's options.
        if (words[i] === '--') {
          i++;
          break;
        }
        const split = /^(?:-S|--split-string)(?:=?(.+))?$/.exec(words[i] ?? '');
        // env appends the words after the split string to it.
        if (name === 'env' && split) return [split[1] ?? words[++i] ?? '', ...words.slice(i + 1)].join(' ');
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

// The words of a call a judge reads (JUDGES) after its keywords, wrappers and assignments, the text of sh -c, env -S, eval or
// npx/npm -c/--call read again; [] for any other program. A RUNNERS call reads every word that names cedarloom (CLI_FILES or
// @cedarloom/cli) or ext.mts (EXT_FILES) as a candidate cedarloom call, skipping runner options (including npm/npx options placed
// before --). A credential helper run as git-credential[-<name>] reads as git credential[-<name>]. A text read again reads every
// here-document body as commands, since its output may run. find -exec, parallel and gh alias set read the command they run or
// store too, a program the shell fills in also the call after it, as a wrapper's.
function guarded(words: string[], depth: number): string[][] {
  const rest = unwrap(words);
  if (typeof rest === 'string') return guardLine(rest, depth + 1, false);
  const name = program(rest[0] ?? '');
  if (EVALS.has(name)) return guardLine(rest.slice(1).join(' '), depth + 1, false);
  // A program the shell fills in may be a wrapper, a shell or eval.
  if (filled(rest[0] ?? '')) return [rest, ...guarded(rest.slice(1), depth + 1), ...guarded(['sh', ...rest.slice(1)], depth), ...guarded(['eval', ...rest.slice(1)], depth)];
  // find runs each -exec, -execdir, -ok and -okdir command up to ; or +, a path in place of each {}.
  if (name === 'find') return [rest, ...rest.flatMap((w, k) => {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(w)) return [];
    const end = rest.findIndex((e, j) => j > k && (e === ';' || e === '+'));
    return guarded(rest.slice(k + 1, end < 0 ? rest.length : end).map((e) => (e.includes('{}') ? e.replaceAll('{}', '$') + SPLIT : e)), depth + 1);
  })];
  // parallel runs its command up to ::: through a shell, an input in place of each {...} or after it, or the input itself without
  // a command; read from each word that may start it, as the guard does not know every option of parallel's that takes a value.
  if (name === 'parallel') {
    const end = rest.findIndex((w) => /^:::[:+]*$/.test(w));
    const command = rest.slice(1, end < 0 ? rest.length : end);
    const first = command.findIndex((w) => !w.startsWith('-'));
    if (first < 0) return [rest, [RUN_FILL]];
    return [rest, ...command.flatMap((w, k) => {
      if (w.startsWith('-') || k < first || (k > first && /^\{[^{}\s]*\}$/.test(w))) return [];
      const line = command.slice(k).join(' ');
      const placed = line.replace(/\{[^{}\s]*\}/g, '$P');
      return guardLine(placed === line ? `${line} $P` : placed, depth + 1, false);
    })];
  }
  // gh alias set stores a command that gh expands later: its words, or with --shell or ! a shell line; one from stdin, and gh alias
  // import's, the guard cannot read (a RUN_FILL program).
  if (name === 'gh' && rest[1] === 'alias' && (rest[2] === 'set' || rest[2] === 'import')) {
    const [, expansion] = rest.slice(3).filter((w) => !w.startsWith('-'));
    if (rest[2] === 'import' || expansion === undefined || expansion === '-') return [rest, [RUN_FILL]];
    const shell = expansion.startsWith('!') || rest.some((w) => w === '--shell' || /^-[A-Za-z]*s[A-Za-z]*$/.test(w));
    return [rest, ...(shell ? guardLine(expansion.replace(/^!/, ''), depth + 1, false) : guarded(['gh', ...aliasWords(expansion)], depth + 1))];
  }
  if (name === 'pwsh' || name === 'powershell') {
    // pwsh runs every word after -Command as the command.
    const flag = rest.findIndex((w, k) => k > 0 && /^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i.test(w));
    return flag > 0 ? guardLine(rest.slice(flag + 1).join(' '), depth + 1, false) : [rest];
  }
  if (SHELLS.has(name)) {
    // Letters, then includes: one regex with c between two letter runs backtracks quadratically on a long word.
    const flag = rest.findIndex((w, k) => k > 0 && /^-[A-Za-z]*$/.test(w) && w.includes('c'));
    const script = rest[flag + 1] === '--' ? rest[flag + 2] : rest[flag + 1];
    return flag > 0 && script !== undefined ? guardLine(script, depth + 1, false) : [rest];
  }
  if (/^git-credential(-|$)/.test(name)) return [['git', name.slice(4), ...rest.slice(1)]];
  if (CLI_FILES.has(name)) return [['cedarloom', ...rest.slice(1)]];
  if (EXT_FILES.has(name)) return [['cedarloom', 'ext', ...rest.slice(1)]];
  if (RUNNERS.has(name)) {
    const out: string[][] = [];
    const npmLike = name === 'npm' || name === 'npx';
    const dash = npmLike ? rest.indexOf('--') : -1;
    const npmEnd = npmLike ? (dash > 0 ? dash : rest.length) : 0;
    const pushWithNpmVariants = (prefix: string[], tail: string[], beforeDash: number) => {
      out.push([...prefix, ...tail]);
      if (!npmLike || beforeDash < 0) return;
      const head = tail.slice(0, beforeDash);
      const hasDash = tail[beforeDash] === '--';
      if (!hasDash && !head.some((w) => w.startsWith('-'))) return;
      const after = hasDash ? tail.slice(beforeDash + 1) : tail.slice(beforeDash);
      let variants: string[][] = [[]];
      for (let j = 0; j < head.length; j++) {
        const w = head[j]!;
        if (!w.startsWith('-')) {
          variants = variants.map((v) => [...v, w]);
          continue;
        }
        const unambiguousBool = w.includes('=') || w.startsWith('--no-') || NPM_BOOL.has(w) || /^-[ysqdvgl]+$/.test(w);
        if (unambiguousBool || j + 1 >= head.length || head[j + 1]!.startsWith('-')) continue;
        // Ambiguous npm flag without '=': emit both 0-arg (keep next word) and 1-arg (consume next word), capped at 16.
        const nextWord = head[j + 1]!;
        const expanded: string[][] = [];
        for (const v of variants) {
          expanded.push(v);
          if (expanded.length < 16) expanded.push([...v, nextWord]);
        }
        variants = expanded;
        j += 1;
      }
      for (const v of variants) out.push([...prefix, ...v, ...after]);
    };
    if (npmLike) {
      for (let k = 1; k < npmEnd; k++) {
        const w = rest[k]!;
        if ((w === '--call' || /^-[A-Za-z]*c$/.test(w)) && rest[k + 1] !== undefined) {
          out.push(...guardLine(rest[k + 1]!, depth + 1, false));
        } else if (/^(?:--call|-[A-Za-z]*c)=/.test(w)) {
          out.push(...guardLine(w.slice(w.indexOf('=') + 1), depth + 1, false));
        }
      }
    }
    // node and its like run the first script file; CedarLoom after it, written as the organization's name, is an argument, unless that file is
    // a package runner's own.
    const script = npmLike || ['npx', 'pnpm', 'yarn', 'bunx'].includes(name) ? -1 : rest.findIndex((w, k) => k > 0 && /^[^-].*\.[cm]?[jt]s$/.test(w) && !rest[k - 1]!.startsWith('-'));
    const runner = /^(?:p?np[mx]|yarn|bunx?|corepack|tsx)\b/.test(program(rest[script] ?? ''));
    for (let k = 1; k < rest.length; k++) {
      const w = rest[k]!;
      if (script > 0 && k > script && !runner && w === 'CedarLoom') continue;
      // A word that names a call script (CALL_FILES) hides neither the script the runner runs nor a cedarloom command (node --title call.mts <call.mts>
      // ..., node --import <call.mts> cedarloom.mts merge): each reading is judged.
      if (CALL_FILES.includes(program(w))) out.push(rest.slice(k));
      // A package given by -p or --package names no command: the command is the later word that names cedarloom or ext.mts.
      // A package given as the command, as in npx @cedarloom/cli merge, runs with the words after it.
      const isPkg = CLI_PACKAGE.test(shown(w)) && !/^(-p|--package)$/.test(rest[k - 1] ?? '');
      if (CLI_FILES.has(program(w)) || isPkg) {
        let next = k + 1;
        while (rest[next]?.startsWith('-') || CLI_FILES.has(program(rest[next] ?? ''))) next += 1;
        pushWithNpmVariants(['cedarloom'], rest.slice(next), npmEnd - next);
        if (npmLike && k < npmEnd && next > k + 1) pushWithNpmVariants(['cedarloom'], rest.slice(k + 1), npmEnd - (k + 1));
      }
      if (EXT_FILES.has(program(w))) {
        let next = k + 1;
        while (rest[next]?.startsWith('-')) next += 1;
        pushWithNpmVariants(['cedarloom', 'ext'], rest.slice(next), npmEnd - next);
        if (npmLike && k < npmEnd && next > k + 1) pushWithNpmVariants(['cedarloom', 'ext'], rest.slice(k + 1), npmEnd - (k + 1));
      }
    }
    // The runner call itself too: node -e or npx may write a file the owner's-file check looks for.
    return [rest, ...out];
  }
  // Every call returns, judged or not: the owner's-file check asks whether each one only reads.
  return [rest, ...(name === 'git' ? aliased(rest, depth) : [])];
}

// The words of a git alias value as git splits it (split_cmdline): at blanks outside quotes, ' and " grouping, a backslash outside
// single quotes taking the next character as is. An unclosed quote, which git refuses, gives the words read so far.
function aliasWords(value: string): string[] {
  const out: string[] = [];
  let word: string | null = null;
  let quote = '';
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (!quote && /\s/.test(c)) { if (word !== null) out.push(word); word = null; continue; }
    if (!quote && (c === "'" || c === '"')) quote = c;
    else if (c === quote) quote = '';
    else word = (word ?? '') + (c === '\\' && quote !== "'" ? (value[++i] ?? '') : c);
    word ??= '';
  }
  return word === null ? out : [...out, word];
}

// The calls of the git aliases a git call runs or stores: the -c alias.<name>=<value> set for its subcommand, or each word after
// git config that names an alias key with the word after it (an option's value may name one too), judged as if run. A value's words
// with the call's arguments, or its text after ! read as a shell line; [] for none. Past the depth limit an alias is DEEP_ALIAS.
function aliased(words: string[], depth: number): string[][] {
  const set = new Map<string, string>();
  let i = 1;
  for (; (words[i] ?? '').startsWith('-'); i += GIT_VALUES.has(words[i] ?? '') ? 2 : 1) {
    const [key = '', ...value] = words[i] === '-c' ? (words[i + 1] ?? '').split('=') : [];
    if (/^alias\./i.test(key)) set.set(key.slice(6).toLowerCase(), value.join('='));
  }
  const sub = (words[i] ?? '').toLowerCase();
  // A chain of -c aliases that comes back to one of its names makes git stop with an alias loop: nothing runs.
  for (let name = sub, seen = new Set<string>(); set.has(name); ) {
    if (seen.has(name)) return [];
    seen.add(name);
    const value = set.get(name)!;
    if (value.startsWith('!')) break;
    name = (aliasWords(value)[0] ?? '').toLowerCase();
  }
  const runs: [string, string[], string[]][] = sub === 'config'
    ? words.flatMap((w, k) => (k > i && /^alias\./i.test(w) && words[k + 1] !== undefined ? [[words[k + 1]!, [], []] as [string, string[], string[]]] : []))
    : set.has(sub) ? [[set.get(sub)!, words.slice(1, i), words.slice(i + 1)]] : [];
  if (runs.length && depth > 3) return [['git', DEEP_ALIAS]];
  return runs.flatMap(([value, options, args]) => value.startsWith('!') ? guardLine([value.slice(1), ...args].join(' '), depth + 1, false) : guarded(['git', ...options, ...aliasWords(value), ...args], depth + 1));
}

// The substitutions $((...)) runs, in place of its text, which is a sum and no command: numbers, names and brackets with an operator
// between any two, so a subshell's command there stays one.
function arithmetic(sub: Sub): Sub[] {
  if (!/^\([\s\S]*\)$/.test(sub.text)) return [sub];
  const inner: Sub[] = [];
  const sum = sub.text.slice(1, -1).replace(/\$\(([^()]*)\)|\$\{?\w+\}?/g, (_, text?: string) => { if (text !== undefined) inner.push({ text, skip: false }); return '0'; });
  return /^[\w\s()+*/%<>=!&|^~?:,-]*$/.test(sum) && !/[\w)]\s+[\w(]|\w\(/.test(sum) ? inner : [sub];
}

// skip: a here-document body may read as data.
function guardLine(line: string, depth: number, skip: boolean): string[][] {
  // Past the depth limit the line cannot be read: refuse it, since its calls may be any judge's.
  if (depth > 6) throw OVER;
  // A call refused in any shell's reading is refused, and a substitution reads its bodies as data only where every reading lets it.
  const found: Sub[] = [];
  // bash and zsh drop a backslash-newline outside single quotes before they expand, so $\<newline>( is $(: a second reading drops them all.
  const lines = line.includes('\\\n') ? [line, line.replaceAll('\\\n', '')] : [line];
  const calls = lines.flatMap((text) => READINGS.flatMap((shell) => commands(text, found, shell, skip))).flatMap((words) => guarded(words, depth));
  const subs = new Map<string, boolean>();
  for (const sub of found.flatMap(arithmetic)) subs.set(sub.text, (subs.get(sub.text) ?? true) && sub.skip);
  return [...calls, ...[...subs].flatMap(([text, free]) => guardLine(text, depth + 1, free))];
}

// A command that makes tags before its push may: git tag, clone, a fetch or pull of tags (--tags, --tag, -t among bundled switches, a tag
// refspec), an update-ref of refs/tags or from --stdin, fast-import and an unbundle, as the subcommand after git's own options (each with
// an optional value, quoted or not). Read as typed, with a quoted or escaped git as git, and with its quotes and backslashes removed,
// anywhere in the command text: one after the push, or in an echo, counts too. The tags a plain fetch or pull follows are not read.
const WORD = String.raw`(?:"[^"]*"|'[^']*'|\\.|[^\s;&|)"'\\])+`;
const GIT_OPTION = String.raw`-${WORD}(?:\s+(?!-)${WORD})?`;
// A command that sets what a push sends before it pushes: git config of push.followTags or a remote's push or mirror, a remote added as a
// mirror, a file that sets them (-c include.path, the environment's own config files and settings, a write to .git/config, ~/.gitconfig or
// a git config file). Anywhere in the command text, as MAKES_TAGS is, and with its quotes removed. A write by other means (a link, a script)
// is not read.
const SETS_PUSH = /\bpush\.followtags\b|\bremote\.[^=;&|\n]*?\.(?:push|mirror)\b|\bremote\b[^;&|\n]*--mi\w*|\binclude(?:if)?\.[^=\n]*path\b|\b(?:GIT_CONFIG\w*|XDG_CONFIG_HOME|HOME)=|(?:>|\b(?:tee|sed|cp|mv|perl|python\d*|node|echo|printf|ln|dd|install)\b|\bgit\s+config\s+(?:-f|--file))[^\n]*(?:\.git\/config|\.gitconfig|\bgit\/config)\b/i;
const MAKES_TAGS = new RegExp(String.raw`\bgit\s+(?:${GIT_OPTION}\s+)*(?:(?:tag|clone|fast-import)(?=[\s;&|)]|$)|bundle\s+unbundle(?=[\s;&|)]|$)|(?:fetch|pull)\s[^;&|\n]*(?:(?<=\s)--ta\w*|(?<=\s)-[a-zA-Z0-9]*t[a-zA-Z0-9]*(?=[\s;&|)]|$)|(?<=\s)tag\s|refs\/tags\/)|update-ref\s[^;&|\n]*(?:tags\/|--s\w*)|symbolic-ref\s[^;&|\n]*tags\/)`);
const bare = (command: string) => command.replace(/["'\\]/g, '');
// The command with each quoted or escaped piece that holds no space unquoted (g'i't, git "" , 'tag'), so a quoted space elsewhere does not split a word.
const plainGit = (command: string) => command.replace(/"[^"\s]*"|'[^'\s]*'|\\[^\s]/g, (m) => (m[0] === '\\' ? m.slice(1) : m.slice(1, -1)));
// A command this long is not read: the guard takes it for one that makes tags and sets config, and places no folder.
const LONGEST = 20_000;
// The category of one git call (its words after git), or null: git credential fill and a credential helper's get print the stored
// credentials, the gh token among them where gh is the helper.
function gitCategory(args: string[], command: string) {
  let i = 0;
  // Aliases --config-env sets from an environment variable, whose value the guard cannot see.
  const unread = new Set<string>();
  for (; (args[i] ?? '').startsWith('-'); i += GIT_VALUES.has(args[i] ?? '') ? 2 : 1) {
    const env = args[i] === '--config-env' ? args[i + 1] : args[i]?.startsWith('--config-env=') ? args[i]?.slice(13) : undefined;
    if (env !== undefined && /^alias\./i.test(env)) unread.add((env.slice(6).split('=')[0] ?? '').toLowerCase());
  }
  // A case-insensitive file system finds git-credential-<name> in any case.
  const sub = (args[i] ?? '').toLowerCase();
  if (unread.has(sub) || args[0] === DEEP_ALIAS) return GIT_ALIAS;
  const rest = args.slice(i + 1);
  // A -c value the shell fills in may set an alias.
  if (args.slice(0, i).some((a, k) => args[k - 1] === '-c' && filled(a))) return GIT_ALIAS;
  if (sub.startsWith('credential') && (rest.includes(sub === 'credential' ? 'fill' : 'get') || rest.some(filled))) return TOKEN;
  // A push of a tag is a release, as gh release create is; a tag the call does not name as one tag is judged without one. A setting that
  // makes every push follow tags or sets a remote's refspecs or mirror names none either: set with -c or in the command (a git config
  // or GIT_CONFIG_* it runs first), or read from the repository's config by git-push.mts. fresh: the command makes tags first.
  const options = args.slice(0, i);
  const huge = command.length > LONGEST;
  const set = options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))(=|$)/i.test(a) && options[k - 1] === '-c') || options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))=/i.test(options[k - 1] === '--config-env' ? a : a.startsWith('--config-env=') ? a.slice(13) : '')) || huge || SETS_PUSH.test(bare(command));
  const fresh = huge || [command, plainGit(command), bare(command)].some((text) => MAKES_TAGS.test(text));
  const pushed = sub === 'push' ? pushedTags(rest, huge ? null : pushFolders(command, options), fresh, set) : null;
  return pushed && [...pushed.tags, ...(pushed.unread ? [undefined] : [])].some((tag) => held(RELEASE, tag)) ? RELEASE : null;
}

// The category of a cedarloom call, or null: cedarloom merge merges pull requests (merge on | off writes the config) and gate approve |
// reject records the owner's decision on one; backlog apply is judged by its plan (backlog.mts); cedarloom model set | clear sets or clears a task's model override (the CLI's and the watcher script's alike), and only its list and choices read;
// cedarloom ext approve approves outside extension code, ext grant lets the app run an action without asking and ext run --confirm runs
// one without a grant (always the owner's step, so is an ext run whose words the shell fills in); issue edit and issue split cannot set owner-only labels.
// config set of an owner setting or a key above one outside the project scope, ext set, merge on, watch add, resume and cap widen what CedarLoom
// does without the owner or what it spends; merge off, watch remove and pause only narrow it. Any other config set, and a trigger's
// enable, disable or remove, outside the project scope is a config edit, which actions.configEdits passes.
function cliCategory(args: string[], _command: string, allow: boolean) {
  if (args[0] === 'merge' && !['on', 'off'].includes(args[1] ?? '')) return CLI_MERGE;
  if (args[0] === 'gate' && (['approve', 'reject'].includes(args[1] ?? '') || filled(args[1] ?? ''))) return CLI_MERGE;
  if (args[0] === 'backlog' && args[1] === 'apply') return backlogCategory(args.slice(2), allow);
  if ((args[0] === 'merge' && args[1] === 'on') || (args[0] === 'watch' && args[1] === 'add') || args[0] === 'resume' || args[0] === 'cap') return CLI_SETTINGS;
  // A command or a merge or watch subcommand the shell fills in may be any of them.
  if ((args[0] ?? '').includes(FILLED) || (['merge', 'watch', 'config'].includes(args[0] ?? '') && (args[1] ?? '').includes(FILLED))) return CLI_SETTINGS;
  const edit = (args[0] === 'config' && args[1] === 'set') || (args[0] === 'triggers' && ['enable', 'disable', 'remove'].includes(args[1] ?? ''));
  if (edit && !['--help', '-h'].includes(args.slice(2).join(' '))) {
    const [scope, key = ''] = scoped(args.slice(2));
    // A scope or key the shell fills in may name any scope or setting.
    if (scope?.includes(FILLED) || key.includes(FILLED)) return CLI_SETTINGS;
    if (args[0] === 'config' && scope !== 'project' && ownerSetting(key.split('.'))) return CLI_SETTINGS;
    if (scope !== 'project' && held(CONFIG_EDIT, args[0] === 'config' ? key : undefined)) return CONFIG_EDIT;
  }
  // A user template names commands the watcher runs on this machine: only the owner saves or deletes one (project is save's default).
  if (args[0] === 'flow' && (args[1] === 'save' || args[1] === 'delete' || (args[1] ?? '').includes(FILLED))) {
    // Every --scope counts, as a parser may take any of them (Node's the last).
    const rest = args.slice(2);
    const scopes = rest.flatMap((a, i) => (a === '--scope' ? [rest[i + 1]] : a.startsWith('--scope=') ? [a.slice('--scope='.length)] : []));
    if (scopes.some((scope) => scope === undefined || scope === 'user' || scope.includes(FILLED))) return CLI_SETTINGS;
  }
  if (args[0] === 'model' && !['choices', 'list'].includes(args.slice(1).find((a) => a !== '--json') ?? 'list')) return CLI_MODEL;
  if (args[0] === 'ext' && args[1] === 'set') return CLI_SETTINGS;
  if (args[0] === 'ext' && (args[1] === 'approve' || args[1] === 'grant' || (args[1] === 'run' && args.slice(2).some((a) => a === '--confirm' || filled(a))) || filled(args[1] ?? ''))) return CLI_EXT_APPROVE;
  // cedarloom ready adds the ready label, as issue edit --add-label and issue split --label may.
  if (args[0] === 'ready' && !['--help', '-h'].includes(args[1] ?? '')) return READY;
  if (args[0] === 'issue' && (args[1] === 'edit' || args[1] === 'split')) {
    const flag = args[1] === 'edit' ? 'add-label' : 'label';
    const labels = optionValues(args.slice(2), '', flag).flatMap((v) => v.split(/[;,]/));
    if (ownerLabel(labels)) return LABEL;
    if (args[1] === 'edit' && riskLabelIn(optionValues(args.slice(2), '', 'remove-label'))) return LABEL;
    if (readyLabel(labels)) return READY;
  }
  return null;
}
// The targets of a call that adds the ready label, as the judge read it (ready.mts); record: whether the guard records the pass,
// which cedarloom issue edit and split do themselves once their own checks pass (providers/tracker/issue.mts checkReady).
function readyCall(words: string[]): { refs: ReadyRef[]; record: boolean } {
  const [name = '', ...args] = words;
  if (program(name) === 'gh') return { refs: ghReadyRefs(args), record: true };
  if (program(name) === 'cedarloom') return { refs: args[0] === 'backlog' ? backlogLabelRefs(args.slice(2), readyLabel) : cedarloomReadyRefs(args), record: args[0] !== 'issue' };
  return { refs: [UNREAD_REF], record: true };
}
// The issues a call names beside the critical risk label, the one risk label a session may add.
const criticalRefs = (words: string[]) =>
  program(words[0] ?? '') === 'cedarloom' && words[1] === 'backlog' ? backlogLabelRefs(words.slice(3), criticalLabel) : criticalLabel(words) ? readyCall(words).refs : [];
// The texts a command gives issues, by <repo>#<n>, a null for one the guard cannot read; null where it cannot tell which issues.
type Sent = Map<string, (string | null)[]> | null;
// The refs as targets with the labels each issue has, read once with gh: a new issue has none, one gh cannot show has none read.
function readyTargets(refs: ReadyRef[], sent: Sent): ReadyTarget[] {
  const seen = new Set<string>();
  return refs.filter((r) => !seen.has(JSON.stringify(r)) && seen.add(JSON.stringify(r))).map(({ repo, n, created, unread }) => {
    if (created) return { repo, n: null, labels: unread ? null : [], bodies: [''] };
    if (n === null || repo === null || unread || sent === null) return { repo, n, labels: null, bodies: [''] };
    try {
      const issue = JSON.parse(runGh(['issue', 'view', n, '-R', repo, '--json', 'labels,body'])) as { labels: { name: string }[]; body: string };
      return { repo, n, labels: issue.labels.map((l) => l.name), bodies: [issue.body, ...(sent.get(`${repo}#${n}`) ?? [])] };
    } catch {
      return { repo, n, labels: null, bodies: [''] };
    }
  });
}
// The scope of a config write's words (--scope <s> or --scope=<s>, else user), the first other than project where several are given
// (node's parseArgs takes the last), and its first word besides.
function scoped(rest: string[]): [string | undefined, string | undefined] {
  const at = rest.flatMap((a, i) => (a === '--scope' || a.startsWith('--scope=') ? [i] : []));
  const scopes = at.map((i) => (rest[i] === '--scope' ? rest[i + 1] : rest[i]?.slice('--scope='.length)));
  const scope = scopes.length ? scopes.find((s) => s !== 'project') ?? 'project' : 'user';
  return [scope, rest.filter((_, i) => !at.some((j) => i === j || (rest[j] === '--scope' && i === j + 1)))[0]];
}
// The category of a call.mts call, or null: its writes merge, label and file from stdin; its reads change nothing.
const callCategory = ([capability = '', operation = '']: string[]) =>
  (capability === 'repository' || capability === 'issues') && (OPERATIONS[capability].writes as readonly string[]).includes(operation) ? CALL_WRITE : null;

// How many words name the command of a host CLI's call (gh pr merge); api, rest and invoke end it, and an option's value is no part.
const COMMAND_WORDS: Record<string, number> = { gh: 2, glab: 2, gt: 2, fj: 2, tea: 2, az: 3, acli: 3, git: 1 };
const OPTION_VALUES: Record<string, Set<string>> = { gh: new Set(['-R', '--repo']), glab: new Set(['-R', '--repo']), gt: new Set(['-R', '--repo', '--host', '--remote', '--cwd']), tea: new Set(['-r', '--repo', '-l', '--login', '-R', '--remote']), git: GIT_VALUES };
// The command words of the calls that only read, whatever options they get.
const READS = new Set(['view', 'list', 'ls', 'status', 'diff', 'checks', 'show', 'search', 'watch']);
// SHELL_UNREAD for a call the shell builds in a form no judge reads, else null:
// - a program an unquoted expansion fills in, which may hold a whole command line;
// - before a host CLI's last command word, a word the shell may split, or a command word it fills in (an option the guard does not know
//   to take a value takes none, so a filled word after it is a command word);
// - in a host CLI call that writes, or an HTTP client's, a word an unquoted expansion or a wrapper's argument fills in: the shell
//   splits it wherever the expansion stands (6$(printf '/merge -X PUT')), so it may hold options.
// git's option values may be split: its judge reads only credential and alias calls. words: a call's words with the SPLIT marks.
// shortcut: a quoted "$value" stays one word and passes, though it may be one option (--add-label=x); refuse it too if sessions build options so.
function shellCategory(words: string[]) {
  const [first = '', ...args] = words;
  if (first.includes(SPLIT)) return SHELL_UNREAD;
  const name = program(first);
  const depth = COMMAND_WORDS[name];
  if (depth === undefined) return name in CLIENTS && args.some((w) => w.includes(SPLIT)) && !(name === 'curl' && readsOnly(args, CURL_WRITES)) ? SHELL_UNREAD : null;
  const command: string[] = [];
  let k = 0;
  while (k < args.length && command.length < depth) {
    const w = args[k++]!;
    if (w.includes(SPLIT) && (name !== 'git' || !w.startsWith('-'))) return SHELL_UNREAD;
    if (w.startsWith('-')) {
      if (!w.includes('=') && OPTION_VALUES[name]?.has(w)) {
        if (name !== 'git' && (args[k] ?? '').includes(SPLIT)) return SHELL_UNREAD;
        k++;
      }
      continue;
    }
    command.push(w);
    if (['api', 'rest', 'invoke'].includes(w)) break;
  }
  if (command.some(filled)) return SHELL_UNREAD;
  if (name === 'git' || command.some((w) => READS.has(w))) return null;
  const rest = args.slice(k);
  return rest.some((w) => w.includes(SPLIT)) && !(name === 'gh' && command[0] === 'api' && (readsOnly(rest, GH_WRITES) || namedWrite(rest))) ? SHELL_UNREAD : null;
}
// Whether a request only reads: no option that writes, and each word the shell may split starts as written and is filled by plain variables
// alone, an id or a name within a path, or names curl's output file. A variable that stands alone, a substitution and a word that starts with one may be an option.
const readsOnly = (args: string[], writes: RegExp) => !args.some((w) => writes.test(w)) && args.every((w, i) => !w.includes(SPLIT) || WITHIN.test(shown(w)) || (/^(?:-[A-Za-z]*o|--output)$/.test(args[i - 1] ?? '') && /^\$(?:\w+|\{\w+\})[\w./-]*$/.test(shown(w))));
const WITHIN = /^[\w./:@][^$`]*(?:\$(?:\w|\{\w+\})[^$`]*)+$/;
// Whether the shell fills only named values into a GraphQL call, whose query the judge reads, or into a reply to a review comment.
const namedWrite = (args: string[]) => (args.includes('graphql') || args.some((w) => REPLY.test(shown(w)))) && args.every((w) => !w.includes(SPLIT) || REPLY.test(shown(w)) || (/^(?!query=)\w+=/.test(w) && WITHIN.test(shown(w))));
const GH_WRITES = /^-(?:i*[XfF]|-(?:method|field|raw-field|input))/;
// curl's options that send a method, a body, a file or a request the guard does not see, also bundled after switches.
const CURL_WRITES = /^(?:-[A-Za-z0-9#]*[XdFTK]|--(?:req|data|json|form|upload|config|url-query|next|variable|expand))/;

// The judge of each program the guard reads, by its name: the category of a call's words after the program, or null. command: the
// whole tool command, read for GraphQL mutations so a query in a here-document counts too; allow: whether actions.removals passes the
// call's removal, which skips the removal categories (REMOVALS) and nothing else.
type Judge = (args: string[], command: string, allow: boolean) => string | null;
const JUDGES: Record<string, Judge> = {
  gh: ghCategory,
  glab: glabCategory,
  gt: gtCategory,
  fj: fjCategory,
  tea: teaCategory,
  az: (args, command, allow) => azCategory(args, command, allow) ?? azRestCategory(args, command, allow),
  acli: acliCategory,
  git: gitCategory,
  cedarloom: cliCategory,
  ...Object.fromEntries(CALL_FILES.map((name): [string, Judge] => [name, callCategory])),
  ...Object.fromEntries(Object.keys(CLIENTS).map((name): [string, Judge] => [name, (args, command, allow) => httpCategory(name, args, command, allow)])),
};
// The judge of a program the shell fills in, which may be any program: the first category of any program's judge.
const PROGRAMS = Object.entries(JUDGES).filter(([name]) => !CALL_FILES.includes(name)).map(([, judge]) => judge);
const anyJudge: Judge = (args, command, allow) => firstRefused(PROGRAMS.map((judge) => judge(args, command, allow)));

// The words of a call as the watcher log may hold them: the value of a header, user, auth or cookie option, where a curl or HTTPie
// call to a tracker carries its token, left out, as a word after the option, attached to a short one (-uuser:pass) or after = on a long one.
const SECRET_OPTION = /^(?:-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer))$/;
const logged = (words: string[]) => shown(words.map((w, i) => (SECRET_OPTION.test(words[i - 1] ?? '') ? '[redacted]' : w.replace(/^(-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer)=).+/s, '$1[redacted]'))).join(' '));

// The action log's entries of a command's calls (hooks/guard/action-log.mts), once each: every shell reading gives the calls again.
function actions(calls: string[][], command: string, refused: boolean): ActionEntry[] {
  const seen = new Set<string>();
  const entries: ActionEntry[] = [];
  for (const words of calls) {
    const text = logged(words);
    if (seen.has(text)) continue;
    seen.add(text);
    const found = actionOf(words, JUDGES[program(words[0] ?? '')]?.(words.slice(1), command, false) ?? null);
    if (found) entries.push({ ...found, refused, command: text });
  }
  return entries;
}

// The repository and the issue a removal call names, as -R or --repo, a repos/ endpoint or a URL, and the first number or tracker key
// (ENG-12) show them; the repository else, for a CLI that reads the checkout's remote, its origin; "?" for what it does not show. A guess
// for the watcher log only: it decides nothing.
const REMOVAL_REPO = /(?:^|\s)(?:-R|--repo)[ =](\S+)|\brepos\/([\w.-]+\/[\w.-]+)|\/\/[^/\s]+\/([\w.-]+\/[\w.-]+)\/(?:-\/)?(?:issues|pull)/;
const REMOVAL_ISSUE = /(?:^|[\s/#=])(\d+|[A-Z][A-Z0-9]*-\d+)(?=$|[\s?/"'])/;
function removalTarget(call: string, origin: () => string | undefined): [string, string] {
  const [, flag, endpoint, url] = REMOVAL_REPO.exec(call) ?? [];
  return [flag ?? endpoint ?? url ?? (/^(?:gh|glab|gt|fj|tea) /.test(call) ? origin() : undefined) ?? '?', REMOVAL_ISSUE.exec(call)?.[1] ?? '?'];
}

// The refusal for a tool command with the values it gives its own variables written out (known-values.mts): what any of its texts is refused for.
async function refusal(command: string, ...[allow, consent, ready, read, env = process.env, cwd]: Tail<typeof textRefusal>) {
  const found = [];
  // Agents give a hook 30 seconds or more, and one lookup may take 10.
  const until = Date.now() + 15_000;
  const olds = new Map<string, Old>();
  for (const text of known(command, env, cwd ?? '.')) {
    const one = await textRefusal(text, allow, consent, ready, read, env, cwd, until, olds);
    if (one.reason) return one;
    found.push(one);
  }
  const once = <T,>(things: T[]) => [...new Map(things.map((t) => [JSON.stringify(t), t])).values()];
  return { reason: null, removals: once(found.flatMap((f) => f.removals)), readied: once(found.flatMap((f) => f.readied)), edited: once(found.flatMap((f) => f.edited ?? [])) };
}
type Tail<F extends (first: string, ...rest: never[]) => unknown> = Parameters<F> extends [string, ...infer R] ? R : never;

// The refusal for one text of a tool command, or null, and each removal it lets through because allow passes its action (guard-names.mts RELAXED;
// actions.<action> in every watched repository, core/config.mts hookSettings). consent: whether the owner consented to the command's
// removal. read: gets the command's calls, for the action log. until: when the lookups of old texts end; olds: those read.
async function textRefusal(command: string, allow: (action: Guarded, thing?: string | null) => boolean, consent: (calls: string[][]) => Promise<boolean>, ready: (words: string[], sent: Sent) => ReturnType<typeof readyDecision>, read: string[][], env: NodeJS.ProcessEnv = process.env, cwd = '.', until = Infinity, olds = new Map<string, Old>()) {
  const removals = new Set<string>();
  // The calls that edit an issue's or a pull request's text, each with its edits (heldEdit).
  const edits: { words: string[]; held: BodyEdit[] }[] = [];
  folder(cwd);
  // The ready decision of each call as written: every shell reading gives the call again, and gh reads an issue once for it.
  const readied = new Map<string, { words: string[]; decided: ReturnType<typeof ready> }>();
  // marked: each call's words with the SPLIT marks, which shellCategory reads; calls: as the judges read them.
  let marked: string[][];
  redirects = [];
  written = [];
  try {
    marked = guardLine(command, 0, true);
  } catch (error) {
    if (error !== OVER) throw error;
    return { reason: "CedarLoom guard refused a command too long or nested too deep for it to read. Split it into shorter commands, or quote a here-document's delimiter (<<'EOF') where its body needs no expansion.", removals: [], readied: [] };
  }
  const calls = marked.map((words) => words.map((w) => w.replaceAll(SPLIT, '')));
  read.push(...calls);
  const writes = WRITE_REDIRECT.test(command.replace(QUIET_REDIRECT, ''));
  const plan = unreadPlan(command, marked, reads, writes);
  if (plan) return { reason: `CedarLoom guard refused ${PLAN_UNREAD}: \`${shown(plan.join(' ')).slice(0, 120)}\`. ${NEXT[PLAN_UNREAD]}`, removals: [], readied: [] };
  const keys = disk();
  if (namesOwnerFile(command, calls, redirects, cwd, env, keys) && (writes || calls.some((words) => !reads(words)))) {
    return { reason: `CedarLoom guard refused ${OWNER_FILE}: \`${shown(command).slice(0, 120)}\`. ${NEXT[OWNER_FILE]}`, removals: [], readied: [] };
  }
  if (switchedByShell(command, calls, written, cwd, env, keys)) {
    return { reason: `CedarLoom guard refused ${HOST_SWITCH}: \`${shown(command).slice(0, 120)}\`. ${NEXT[HOST_SWITCH]}`, removals: [], readied: [] };
  }
  for (const [n, words] of calls.entries()) {
    const judge = JUDGES[program(words[0] ?? '')] ?? (filled(marked[n]![0] ?? '') ? anyJudge : undefined);
    const held: BodyEdit[] = [];
    const strict = collectingEdits(held, () => judge?.(words.slice(1), command, false) ?? null);
    if (held.length) edits.push({ words, held });
    // Only a removal, a release, a run or a config edit reads the actions, which resolves the config; passed, the call is judged again
    // with the passes, which go on to the rest of the call: what else it holds is still refused.
    // The strict reading names no thing: its pass reads the action's row alone, and the judge again each thing against its lists.
    const pass = (category: string, thing?: string) => RELAXED[category] !== undefined && allow(RELAXED[category], thing);
    const again = strict !== null && (REMOVALS.has(strict) || (RELAXED[strict] !== undefined && allow(RELAXED[strict], null)));
    const allowed = again && allow('removals');
    const rejudge = (removals: boolean) => collectingEdits([], () => passingFor(pass, () => judge?.(words.slice(1), command, removals) ?? null));
    const found = again ? rejudge(allowed) : strict;
    if (found === REMOVAL && (await consent(calls))) continue;
    // The ready label passes where actions.ready answers other than ask for each issue the call names, at its class.
    let passed = false;
    if (found === READY) {
      const text = logged(words);
      const decided = readied.get(text)?.decided ?? ready(words, new Map());
      readied.set(text, { words, decided });
      passed = !decided.refused;
    }
    // A label refused because no owner's label was read names the unread config, not an owner's label.
    const named = passed ? null : (found === LABEL || found === READY) && !ownersRead() ? LABEL_UNREAD : found;
    if (named) return { reason: `CedarLoom guard refused ${named}: \`${shown(words.join(' ')).slice(0, 120)}\`. ${NEXT[named] ?? 'The owner does this themselves.'}`, removals: [], readied: [] };
    // A removal it passed, logged: the one the strict reading found, or one a passed release or run stood before.
    if (allowed && (REMOVALS.has(strict ?? '') || REMOVALS.has(rejudge(false) ?? ''))) removals.add(logged(words));
  }
  // A call no judge refused but the shell builds unread, after the judges' refusals, which name more.
  const unread = calls.find((_, n) => shellCategory(marked[n]!) !== null);
  if (unread) return { reason: `CedarLoom guard refused ${SHELL_UNREAD}: \`${shown(unread.join(' ')).slice(0, 120)}\`. ${NEXT[SHELL_UNREAD]}`, removals: [], readied: [] };
  // Last, as it asks GitHub for each item's old text.
  const edited = new Map<string, Edited>();
  const shell = { command, calls, reads, cwd, olds, until };
  let sent: Sent = new Map();
  const sends = (repo: string | null, n: string | null, text: string | null) => { sent?.set(`${repo?.toLowerCase()}#${n}`, [...(sent.get(`${repo?.toLowerCase()}#${n}`) ?? []), text]); };
  for (const { words, held } of edits) {
    const read = readEdits(held, shell);
    if (read) for (const { text, ...e } of read) { edited.set(JSON.stringify(e), e); sends(e.repo, e.n, text); }
    else if (allow('removals')) { removals.add(logged(words)); sent = null; }
    else return { reason: `CedarLoom guard refused ${BODY}: \`${shown(words.join(' ')).slice(0, 120)}\`. ${NEXT[BODY]}`, removals: [], readied: [] };
  }
  // A text the command gives the issue beside the ready label counts as the one it has, in whatever order the two run.
  for (const [name = '', ...args] of readied.size ? calls : []) {
    if (program(name) !== 'cedarloom' || args[0] !== 'issue' || args[1] !== 'edit') continue;
    const [texts, files] = [optionValues(args.slice(2), '', 'body').map(shown), optionValues(args.slice(2), '', 'body-file').map(shown)];
    if (texts.length + files.length) for (const { repo, n } of cedarloomReadyRefs(args)) {
      if (repo === null || n === null) sent = null;
      else sends(repo, n, sentText({ texts, files }, shell));
    }
  }
  // So does the critical risk label a call adds: the issue is critical, in whatever order the labels stand, and an edit of an issue it cannot tell counts for each.
  for (const words of readied.size ? calls : []) {
    const edits = words[1] === 'api' || (words[1] === 'issue' && words[2] === 'edit');
    for (const { repo, n, created } of criticalRefs(words)) {
      if (repo !== null && n !== null) sends(repo, n, null);
      else if (edits && !created) sent = null;
    }
  }
  for (const [text, { words }] of sent?.size === 0 ? [] : readied) {
    const decided = ready(words, sent);
    if (decided.refused) return { reason: `CedarLoom guard refused ${READY}: \`${shown(words.join(' ')).slice(0, 120)}\`. ${NEXT[READY]}`, removals: [], readied: [] };
    readied.set(text, { words, decided });
  }
  return { reason: null, removals: [...removals], readied: [...readied.values()].flatMap(({ decided }) => (decided.refused ? [] : decided.passes)), edited: [...edited.values()] };
}

// A shell command that names an owner's file passes only when every call reads and no output goes to a file: a redirect other than to
// another descriptor or /dev/null counts as a write.
const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'rg', 'wc', 'ls', 'stat', 'file', 'jq', 'diff', 'cmp', 'shasum', 'sha256sum', 'md5', 'md5sum', 'test', '[', 'realpath', 'readlink', 'dirname', 'basename', 'echo', 'printf', 'cd', 'true', 'false']);
// git's subcommands that only read, without --output, which writes the diff to a file.
const GIT_READS = new Set(['diff', 'log', 'show', 'status', 'blame', 'grep', 'ls-files']);
const reads = (words: string[]) => READERS.has(program(words[0] ?? '')) || (program(words[0] ?? '') === 'git' && GIT_READS.has(words.slice(1).find((w) => !w.startsWith('-')) ?? '') && !words.some((w) => w.startsWith('--output')));
const QUIET_REDIRECT = /\d*>&\d+|\d*>\s*\/dev\/null\b/g;
const WRITE_REDIRECT = />/;
type GuardLoaded = Awaited<ReturnType<typeof hookConfig>>;
export type GuardOptions = { argv?: string[]; env?: NodeJS.ProcessEnv; cwd?: string; loaded?: GuardLoaded };

export async function runGuard(rawInput: string | (() => Promise<string>), options: GuardOptions = {}): Promise<{ stdout: string; stderr: string }> {
  const loaded = options.loaded ?? await hookConfig('guard', options.cwd ?? '.', options.env ?? process.env, true);
  const stderr = 'warning' in loaded ? `${loaded.warning}\n` : '';
  // The agents whose hook input names the folder the shell command runs in; the others (--agent codex, antigravity) dispatch nothing.
  const argv = options.argv ?? [];
  const { values: { agent } } = parseArgs({ args: argv, options: { agent: { type: 'string' } }, strict: false });
  const unseen = !['claude', 'opencode'].includes(typeof agent === 'string' ? agent : agent === undefined ? 'claude' : '');
  if (!('warning' in loaded || loaded.settings.features.guard)) return { stdout: '', stderr };
  let reason = null;
  const env = options.env ?? process.env;
  // The calls of the command, for the action log; a dispatch the settings allow is its one call.
  const calls: string[][] = [];
  let line: string | null = null;
  try {
    const input = JSON.parse(typeof rawInput === 'function' ? await rawInput() : rawInput);
    // Codex's apply_patch carries its patch in command, which is no shell command.
    const command = input?.tool_name === 'apply_patch' ? undefined : input?.tool_input?.command;
    if (typeof command === 'string') line = command;
    const folders = [input?.cwd, input?.tool_input?.workdir, input?.tool_input?.cwd];
    const folder = resolve(typeof input?.cwd === 'string' ? input.cwd : options.cwd ?? '.', ...[input?.tool_input?.workdir, input?.tool_input?.cwd].filter((f) => typeof f === 'string'));
    const origin = () => { try { return 'warning' in loaded ? undefined : loaded.config.originRepo(folder); } catch { return undefined; } };
    const allow = (action: Guarded, thing?: string | null) => !('warning' in loaded) && loaded.settings.passes(action, thing);
    // A config it could not load names no owner's label: every label a call names counts as one.
    ownerLabels('warning' in loaded ? null : loaded.settings.owners);
    // The consent lookup runs once per command, and only for a removal it would refuse.
    let consent: Promise<boolean> | undefined;
    if (typeof command === 'string' && ('warning' in loaded || unseen || !dispatchAllowed(command, folders, loaded.settings.dispatchWorkflows, loaded.config.runGit, options.cwd ?? '.', env))) {
      const ready = (words: string[], sent: Sent) => {
        const call = readyCall(words);
        const owners = 'warning' in loaded ? null : loaded.settings.owners;
        const decided = readyDecision(readyTargets(call.refs, sent), logged(words), (labels, body) => readyClass(owners, labels, body), (thing, risk) => ('warning' in loaded ? { answer: 'ask', level: 'always' } : loaded.settings.ready(thing, risk)));
        return call.record ? decided : { ...decided, passes: [] };
      };
      const found = await refusal(command, allow, (read) => (consent ??= consented(command, read, runGh)), ready, calls, env, folder);
      reason = found.reason;
      // Each removal that passes by actions.removals goes in the watcher log before it runs; a failed write refuses the command (the catch below).
      for (const call of found.removals) logRemoval(...removalTarget(call, origin), call, options.env);
      for (const e of 'edited' in found ? found.edited ?? [] : []) logBodyEdit(e.repo, e.n, e.change, options.env);
      for (const pass of found.readied) logReady(pass, options.env);
    } else if (typeof command === 'string') calls.push(command.trim().split(/ +/));
    const tool = input?.tool_input;
    if (typeof command !== 'string' && tool !== null && typeof tool === 'object') {
      const keys = disk();
      const refused = writesOwnerFile(writeTargets(input?.tool_name, tool), folder, env, keys) ? OWNER_FILE : switchedByFile(input?.tool_name, tool, folder, env, keys) ? HOST_SWITCH : null;
      if (refused) reason = `CedarLoom guard refused ${refused}. ${NEXT[refused]}`;
    }
  } catch (error) {
    // Fails closed: a call the guard could not check is refused.
    reason = `CedarLoom guard could not check this command (${(error as Error).message}), so it is refused.`;
  }
  // The action log only observes: a call it cannot classify changes no decision.
  try { if (line !== null) logActions(actions(calls, line, reason !== null), env); } catch { /* not logged */ }
  // The model gets the fixed notice, the user the warning with the error.
  const warned = 'warning' in loaded ? { systemMessage: loaded.warning } : {};
  const denied = reason ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'warning' in loaded ? `${reason} ${loaded.notice}` : reason } } : {};
  const stdout = reason || 'warning' in loaded ? JSON.stringify({ ...warned, ...denied }) : '';
  return { stdout, stderr };
}
