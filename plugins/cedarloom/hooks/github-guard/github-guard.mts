// PreToolUse guard for Bash, Monitor and PowerShell: refuses the gh calls that are the owner's to make on GitHub (admin settings,
// merges outside the merge path, releases, the gh token, removals without the owner's consent) and the git calls that print the stored
// credentials. It refuses only what
// it recognizes; a command it cannot read within its budget, and any error of its own, it refuses (agents block on its failure too). A
// config that cannot load fails closed: the guard runs as if on, lets no dispatch through and says why.
// It stops a mistaken session, not one that works around it. Off while the feature guard is off.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { hookConfig } from '../hook-config.mts';
import { gitProgram, program as onPath } from '../../core/git.mts';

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
  xargs: new Set(['-I', '-n', '-P', '-L', '-s', '-d', '-E', '-a']),
}));
// Programs that run a package's command or a script file named after them: cedarloom's, as cedarloom merge (CLI_FILES).
const RUNNERS = new Set(['node', 'tsx', 'npx', 'bunx', 'pnpm', 'npm', 'yarn', 'bun', 'deno']);
const CLI_FILES = new Set(['cedarloom', 'cedarloom.mts', 'cedarloom.mjs', 'cedarloom.js']);
// Shell words that can stand before a command.
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Programs that run no file or text they are given as commands: a here-document body fed to one is data, and a line made of them
// only runs no body. node and python run their own code, which the guard does not read; git does with -c or --config-env.
const SAFE = new Set(['cat', 'tee', 'gh', 'git', 'jq', 'node', 'python', 'python3', 'cd', 'mkdir', 'echo', 'printf', 'true', 'false', 'test', 'ls', 'rm', 'mv', 'cp', 'touch', 'chmod', 'head', 'tail', 'wc', 'grep', 'diff']);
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

const MERGE = 'a merge outside the merge path';
const RELEASE = 'a release';
const ADMIN = 'a GitHub admin operation';
const TOKEN = 'a command that prints or changes the gh token';
const UNREAD = 'a GraphQL query from a file or stdin, which the guard cannot read';
const GIT_ALIAS = 'a git alias the guard cannot read: from an environment variable, or in a chain of aliases too long';
// Removals, which need the owner's consent unless the user config's allowRemovals is on: closing an issue as not planned or as a
// duplicate, deleting it, and an issue body edit that drops Done when items. BODY: a body edit the guard cannot show keeps them.
// LABEL: an owner's label set by a session: the consent label, unless allowRemovals is on, and the labels that accept a plan
// (plan.mts PLAN_ACCEPTED) and lift a task's usage caps (UNCAPPED), always.
const REMOVAL = "a removal of an issue without the owner's consent (a close as not planned or as a duplicate, or a delete)";
const BODY = 'an issue body edit that may drop Done when items';
const LABEL = "a change that sets an owner's label";
const CLI_MERGE = "cedarloom merge, the owner's merge of the pull requests they confirm";
const CONSENT = 'cl:removal-ok';
const PLAN_ACCEPTED = 'cl:plan-accepted';
const UNCAPPED = 'cl:uncapped';
// What a session does instead of a refused call, by category.
const NEXT: Record<string, string> = {
  [REMOVAL]: `Ask the owner: they close it on GitHub, or add the label ${CONSENT} to the issue; then \`gh issue close <n> -R <owner/repo> --reason "not planned"\` (or \`--duplicate-of <m>\`) alone passes. A duplicate passes once its canonical issue holds each of its Done when items, else its body, else its title.`,
  [BODY]: `Edit an issue body only as \`gh issue edit <n> -R <owner/repo> --body-file <absolute path>\` alone: it passes while the new body keeps as many Done when items, or the issue carries the owner's label ${CONSENT}.`,
  [LABEL]: `Only the owner sets ${CONSENT}, ${PLAN_ACCEPTED} and ${UNCAPPED}, on GitHub.`,
  [CLI_MERGE]: 'The owner runs `cedarloom merge` in a terminal: tell them which pull requests wait for it.',
};
// The call aliased gives for an alias past its depth limit, which gitCategory refuses as GIT_ALIAS.
const DEEP_ALIAS = '\0alias';
// The mark commands() puts in a query= word that a substitution or a parameter expansion outside single quotes fills in, so api()
// counts its query as unread. EXPANSION: a character after $ that makes it an expansion.
const FILLED = '\0';
// Where a $'...' body holds a NUL, bash ends that body and zsh the program's argument; CUT marks the place in zsh's word.
const CUT = '\uffff';
// zsh also expands $=name, $~name, $^name and $+name.
const EXPANSION = /[A-Za-z_0-9{@*#?$!=~^+-]/;
// ${ cmd; } and ${| cmd; } (bash 5.3, ksh93, mksh) run cmd as a substitution does: a blank or | after ${.
const FUNSUB = /^[ \t\n|]$/;

// The mutation fields of a GraphQL text: a name counts anywhere in a text that also holds the word mutation, so no comma, comment
// or fragment before its arguments hides it. Each test scans the text once.
const MUTATION = /\bmutation\b/;
// closeIssue's not planned and duplicate reasons, and deleteIssue (not deleteIssueComment).
const CLOSE_MUTATION = /\bcloseIssue\b/;
const CLOSE_REASONS = /\b(NOT_PLANNED|DUPLICATE|duplicateIssueId)\b/;
const DELETE_MUTATION = /\bdeleteIssue\b/;
const BODY_MUTATION = /\bupdateIssue\b/;
const BODY_FIELD = /\bbody\b/;
const MERGE_MUTATIONS = /\b(mergePullRequest|mergeBranch|enablePullRequestAutoMerge|enqueuePullRequest|dismissPullRequestReview)\b/;
const ADMIN_MUTATIONS = /\b((create|update|delete)BranchProtectionRule|(create|update|delete)RepositoryRuleset|updateRepository|(un)?archiveRepository)\b/;
type Mutations = { mutation: boolean; merge: boolean; admin: boolean; removal: boolean; body: boolean };
const mutations = (text: string): Mutations => ({
  mutation: MUTATION.test(text), merge: MERGE_MUTATIONS.test(text), admin: ADMIN_MUTATIONS.test(text),
  removal: (CLOSE_MUTATION.test(text) && CLOSE_REASONS.test(text)) || DELETE_MUTATION.test(text), body: BODY_MUTATION.test(text) && BODY_FIELD.test(text),
});
// The settings directly below repos/<owner>/<repo>/ that a write changes.
const ADMIN_PARTS = new Set(['transfer', 'rulesets', 'collaborators', 'invitations', 'hooks', 'keys', 'environments', 'pages', 'vulnerability-alerts', 'automated-security-fixes', 'private-vulnerability-reporting']);
const ORG_PARTS = new Set(['secrets', 'variables', 'rulesets', 'hooks', 'members', 'memberships', 'outside_collaborators', 'invitations', 'teams', 'actions']);
// gh api options that take a value as the next word.
const API_VALUES = new Set(['-H', '--header', '-q', '--jq', '-t', '--template', '--cache', '-p', '--preview', '--hostname']);
// git's own options that take a value as the next word (git.c handle_options).
const GIT_VALUES = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--shallow-file', '--attr-source']);

// The characters the readings of one tool command may scan in all. A body is read again from each substitution and an unclosed
// quote reads to the line's end on each row, quadratic in their number: a command over the budget is refused before the readings
// exhaust the memory or the hook's time.
const BUDGET = 2_000_000;
let scanned = 0;
const OVER = new Error('over budget');
const charge = (n: number) => {
  if ((scanned += n) > BUDGET) throw OVER;
};

type Sub = { text: string; skip: boolean };
type Doc = { delim: string; strip: boolean; quoted: boolean; body: string };

// The simple commands of a shell line as word lists without their redirections, split at ; & | ( ) newlines, backticks and $(.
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
  let delimiter = false;
  let strip = false;
  // code: a command here may run a here-document body or another command's output. keep: a shell may end a body elsewhere than
  // this reading does. Either keeps every body read as commands.
  let code = !skip;
  let keep = false;
  const docs: Doc[] = [];
  let pending: Doc[] = [];
  const found: Sub[] = [];
  const fill = () => {
    if (word.includes('query=')) word += FILLED;
  };
  // bash, zsh, dash and ksh read a delimiter written with $'...' or $"..." differently.
  const heredoc = (delim: string, dash: boolean) => {
    if (dollar || !/^[\w.-]+$/.test(delim)) keep = true;
    else pending.push({ delim, strip: dash, quoted, body: '' });
  };
  const end = () => {
    if (redirection) {
      target = !quoted && operator === word.length;
      const op = /(^|[^<])<<(-?)$/.exec(word.slice(0, operator));
      delimiter = op !== null && target;
      strip = op?.[2] === '-';
      if (op && !target) heredoc(word.slice(operator), strip);
    } else if (word || quoted) {
      if (!target) words.push(word.includes(CUT) ? word.slice(0, word.indexOf(CUT)) : word);
      else if (delimiter) heredoc(word, strip);
      target = false;
    }
    word = '';
    quoted = false;
    dollar = false;
    redirection = false;
  };
  const cut = () => {
    end();
    target = false;
    if (words.length) {
      // Any other command may run a body or redefine a program: an assignment (PATH=.), a wrapper option whose value this reading
      // may take for the program, a program by path (./cat) or a keyword other than KEYWORDS (for, done).
      const run = unwrap(words);
      const lead = typeof run === 'string' ? words : words.slice(0, words.length - run.length);
      const head = typeof run === 'string' ? '' : run[0] ?? '';
      if (lead.some((w) => w.startsWith('-') || ASSIGNMENT.test(w)) || head.includes('/') || !SAFE.has(program(head))) code = true;
      if (typeof run !== 'string' && program(head) === 'git' && run.some((w) => w === '-c' || w.startsWith('--config-env'))) code = true;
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
          if (end !== k) found.push({ text: line.slice(j + 2, end), skip: !redirection && !target });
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
          if (end !== k) found.push({ text: line.slice(j + (line[j + 2] === '|' ? 3 : 2), end), skip: !redirection && !target });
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
      code = true;
      fill();
      cut();
      i += line[i + 1] === '{' && line[i + 2] === '|' ? 2 : 1;
    } else if (c === '#' && !word && !quoted) {
      while (i + 1 < line.length && line[i + 1] !== '\n') i++;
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
    } else if (c !== undefined && ';&|()`\n'.includes(c)) {
      if ('()`'.includes(c)) code = true;
      if (c === '`') fill();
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
      if (c === '$' && EXPANSION.test(line[i + 1] ?? '')) fill();
      word += c;
      if (more) {
        operator = word.length;
        tail = (tail + c).slice(-3);
      }
    }
  }
  cut();
  for (const sub of found) subs.push({ text: sub.text, skip: sub.skip && !code });
  // The double-quote reader counts a substitution's parentheses also in its quotes, comments, case patterns and here-documents.
  if (found.some((sub) => /['"\\`#]|<<|\bcase\b/.test(sub.text))) keep = true;
  for (const doc of docs) {
    if (code || keep) for (const words of commands(doc.body, subs, shell, false)) out.push(words);
    // The shell runs each substitution in an unquoted body; reading from its start keeps a quote before it from hiding it. ${name}
    // runs nothing, and a later substitution has its own read. Each read runs to the body's end, quadratic: BUDGET bounds it.
    else if (!doc.quoted) for (const m of doc.body.matchAll(/\$\(|\$\{(?![A-Za-z_][A-Za-z0-9_]*\})|`/g)) for (const words of commands(doc.body.slice(m.index + m[0].length), subs, shell, false)) out.push(words);
  }
  return out;
}

const program = (word: string) => (word.split(/[/\\]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '');

// The words of the command a simple command runs after its keywords, assignments and wrappers, or the command line that env -S or
// watch runs.
function unwrap(words: string[]): string[] | string {
  let i = 0;
  while (i < words.length) {
    const word = words[i] ?? '';
    const name = program(word);
    const takes = WRAPPERS.get(name);
    if (ASSIGNMENT.test(word) || KEYWORDS.has(word)) i++;
    else if (takes) {
      i++;
      while (i < words.length && ((words[i] ?? '').startsWith('-') || (name === 'env' && ASSIGNMENT.test(words[i] ?? '')) || (name === 'timeout' && /^\d/.test(words[i] ?? '')))) {
        const split = /^(?:-S|--split-string)(?:=?(.+))?$/.exec(words[i] ?? '');
        // env appends the words after the split string to it.
        if (name === 'env' && split) return [split[1] ?? words[++i] ?? '', ...words.slice(i + 1)].join(' ');
        if (takes.has(words[i] ?? '')) i++;
        i++;
      }
      // watch runs its words as one sh -c line.
      if (name === 'watch') return words.slice(i).join(' ');
    } else break;
  }
  return words.slice(i);
}

// The words of a gh, git or cedarloom call after its keywords, wrappers and assignments, the text of sh -c, env -S or eval read again;
// [] for any other program. A RUNNERS call reads as cedarloom from its first word that names the cedarloom command (CLI_FILES, or the
// package @cedarloom/cli), the runner's own options skipped whatever values they take. A credential helper run as
// git-credential[-<name>] reads as git credential[-<name>]. A text read again reads every here-document body as commands, since its
// output may run.
function guarded(words: string[], depth: number): string[][] {
  const rest = unwrap(words);
  if (typeof rest === 'string') return guardLine(rest, depth + 1, false);
  const name = program(rest[0] ?? '');
  if (EVALS.has(name)) return guardLine(rest.slice(1).join(' '), depth + 1, false);
  if (name === 'pwsh' || name === 'powershell') {
    // pwsh runs every word after -Command as the command.
    const flag = rest.findIndex((w, k) => k > 0 && /^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i.test(w));
    return flag > 0 ? guardLine(rest.slice(flag + 1).join(' '), depth + 1, false) : [];
  }
  if (SHELLS.has(name)) {
    // Letters, then includes: one regex with c between two letter runs backtracks quadratically on a long word.
    const flag = rest.findIndex((w, k) => k > 0 && /^-[A-Za-z]*$/.test(w) && w.includes('c'));
    const script = rest[flag + 1] === '--' ? rest[flag + 2] : rest[flag + 1];
    return flag > 0 && script !== undefined ? guardLine(script, depth + 1, false) : [];
  }
  if (/^git-credential(-|$)/.test(name)) return [['git', name.slice(4), ...rest.slice(1)]];
  if (CLI_FILES.has(name)) return [['cedarloom', ...rest.slice(1)]];
  if (RUNNERS.has(name)) {
    let at = rest.findIndex((w, k) => k > 0 && (CLI_FILES.has(program(w)) || /^@cedarloom\/cli(@|$)/i.test(w)));
    if (at < 1) return [];
    // A package given by -p or --package names no command: the command is the first word after it, or after a -- that follows it,
    // that names the cedarloom command, as in npx -p @cedarloom/cli --loglevel silent cedarloom merge. A package given as the
    // command, as in npx @cedarloom/cli merge, runs with the words after it.
    if (/^(-p|--package)$/.test(rest[at - 1] ?? '')) {
      const dash = rest.indexOf('--', at + 1);
      at = rest.findIndex((w, k) => k > (dash > 0 ? dash : at) && CLI_FILES.has(program(w)));
      if (at < 0) return [];
    }
    while (rest[at + 1]?.startsWith('-') || CLI_FILES.has(program(rest[at + 1] ?? ''))) at += 1;
    return [['cedarloom', ...rest.slice(at + 1)]];
  }
  return name === 'gh' || name === 'git' ? [rest, ...(name === 'git' ? aliased(rest, depth) : [])] : [];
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

// skip: a here-document body may read as data.
function guardLine(line: string, depth: number, skip: boolean): string[][] {
  if (depth > 3) return [];
  // A call refused in any shell's reading is refused, and a substitution reads its bodies as data only where every reading lets it.
  const found: Sub[] = [];
  // bash and zsh drop a backslash-newline outside single quotes before they expand, so $\<newline>( is $(: a second reading drops them all.
  const lines = line.includes('\\\n') ? [line, line.replaceAll('\\\n', '')] : [line];
  const calls = lines.flatMap((text) => READINGS.flatMap((shell) => commands(text, found, shell, skip))).flatMap((words) => guarded(words, depth));
  const subs = new Map<string, boolean>();
  for (const sub of found) subs.set(sub.text, (subs.get(sub.text) ?? true) && sub.skip);
  return [...calls, ...[...subs].flatMap(([text, free]) => guardLine(text, depth + 1, free))];
}

// The positional words of a gh call without its empty words, option values and options; its help flags; and its arguments
// without the first positional word. Without values only the -R/--repo value is skipped. With values every --name without = and
// every two-letter -x takes the next word, as cobra finds the subcommand (stripFlags: an option it does not know as a bool takes
// a value). gh prints help and exits on -h or --help (cobra Command.execute, pflag ErrHelp). A help flag counts before -- and
// without --help=, and not after a word that may make it a value: an option, a word the shell fills in, or a word holding < or >.
function positionals(args: string[], values: boolean) {
  const words: string[] = [];
  const help = new Set<string>();
  let options = true;
  let before = '';
  let first = -1;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--') options = false;
    if (options && (a === '-h' || a === '--help') && !/^[-@]|[$`{*?[<>]/.test(before)) help.add(a);
    if (options && a.startsWith('--help=')) help.add('--help=');
    before = a;
    if (values ? /^(-[^-=]|--[^=]+)$/.test(a) : a === '-R' || a === '--repo') before = args[++i] ?? '';
    else if (a && !a.startsWith('-')) {
      if (first < 0) first = i;
      words.push(a);
    }
  }
  return { words, help: help.has('--help=') ? new Set<string>() : help, rest: args.filter((_, k) => k !== first) };
}

// The category of a gh api call, or null. graphql is judged on whole, the mutations of the whole tool command, so a query in a
// here-document counts too, and on the call's words, so quotes that split a name hide nothing. A query the guard cannot read
// (--input, a query a command substitution fills in, a typed query field from a file or with a placeholder gh fills in) is refused
// unless the command shows a merge or admin mutation. Unless allow (allowRemovals) holds, a removal mutation and a write of an issue's
// state_reason other than completed or reopened, of its body or from --input are refused too; and a write of labels that names an
// owner's label (ownerLabel) or sends them from --input.
function api(args: string[], whole: Mutations, allow: boolean) {
  let method = '';
  let body = false;
  let unread = false;
  let input = false;
  let endpoint = '';
  // The key=value words of the fields sent.
  const fields: string[] = [];
  for (let i = 0; i < args.length; i++) {
    // -i, the one switch of gh api with a short name, may stand bundled before another short option.
    const a = (args[i] ?? '').replace(/^-i+(?=[A-Za-z])/, '-');
    const m = /^(?:-X|--method)(?:=?(.+))?$/.exec(a);
    const field = /^(-f|-F|--field|--raw-field|--input)(?:=?(.+))?$/.exec(a);
    if (m) method = (m[1] ?? args[++i] ?? '').toUpperCase();
    else if (field) {
      body = true;
      const value = field[2] ?? args[++i] ?? '';
      if (field[1] === '--input') input = true;
      else fields.push(value);
      // A query= value the shell fills in reads as an empty word or carries the mark FILLED.
      if (field[1] === '--input' || value === 'query=' || (value.startsWith('query=') && value.includes(FILLED)) || ((field[1] === '-F' || field[1] === '--field') && /^query=(@|[\s\S]*(:(owner|repo|branch)\b|\{(owner|repo|branch)\}))/.test(value))) unread = true;
    } else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith('-') && !endpoint) endpoint = a;
  }
  // gh sends no #fragment; GitHub Enterprise Server serves GraphQL at /api/graphql.
  const parts = endpoint.toLowerCase().replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0]?.split('/').filter(Boolean) ?? [];
  if (parts[0] === 'api' && parts[1] === 'v3') parts.splice(0, 2);
  if (parts[0] === 'api' && parts[1] === 'graphql') parts.splice(0, 1);
  if (parts.join('/') === 'graphql') {
    const own = mutations(args.join(' '));
    const mutation = whole.mutation || own.mutation;
    if (mutation && (whole.merge || own.merge)) return MERGE;
    if (mutation && (whole.admin || own.admin)) return ADMIN;
    if (!allow && mutation && (whole.removal || own.removal)) return REMOVAL;
    if (!allow && mutation && (whole.body || own.body)) return BODY;
    return unread ? UNREAD : null;
  }
  if ((method || (body ? 'POST' : 'GET')) === 'GET') return null;
  // repos/<owner>/<repo>/issues[/<n>[/labels]]: a field's key and value, the value in lower case as GitHub matches label names.
  if (parts[0] === 'repos' && parts[3] === 'issues' && parts.length <= 6) {
    const sent = fields.map((f) => { const at = f.indexOf('='); return at < 0 ? { key: f, value: '' } : { key: f.slice(0, at), value: f.slice(at + 1) }; });
    const issue = parts.length === 5 && /^\d+$/.test(parts[4] ?? '');
    if (!allow && issue && sent.some((f) => f.key === 'state_reason' && !['completed', 'reopened'].includes(f.value))) return REMOVAL;
    if (!allow && issue && (input || sent.some((f) => f.key === 'body'))) return BODY;
    // A new issue's labels from --input go unread: closing an issue a session just filed removes nothing of the owner's, and a plan
    // filed already accepted is not run (plan.mts acceptPlan).
    if ((parts.length === 4 || issue || parts[5] === 'labels') && ((input && parts.length > 4) || ownerLabel(sent.map((f) => f.value), allow))) return LABEL;
  }
  if (parts[0] === 'user') return ADMIN;
  if (parts[0] === 'orgs') return parts.length === 2 || parts.some((p) => ORG_PARTS.has(p)) ? ADMIN : null;
  if (parts[0] !== 'repos') return null;
  const [first, second, third] = parts.slice(3);
  if ((first === 'pulls' && third === 'merge') || first === 'merges' || (first === 'pulls' && parts.includes('dismissals'))) return MERGE;
  if ((first === 'releases' && second !== 'generate-notes') || first === 'dispatches' || (first === 'actions' && second === 'workflows' && parts.at(-1) === 'dispatches')) return RELEASE;
  const secrets = ['actions', 'dependabot', 'codespaces'].includes(first ?? '') && ['secrets', 'variables', 'permissions'].includes(second ?? '');
  return first === undefined || ADMIN_PARTS.has(first) || secrets || (first === 'branches' && parts.includes('protection')) ? ADMIN : null;
}

// Whether a gh auth status flag, without its =value, shows the token: --show-token, or -t among short flags.
const token = (flag: string) => flag === '--show-token' || (/^-[a-z]+$/.test(flag) && flag.includes('t'));

// The values a gh call gives an option, by its short and long name: -x v, -x=v, -xv, --name v and --name=v.
function optionValues(args: string[], short: string, long: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--') break;
    if (a === `--${long}` || (short && a === `-${short}`)) out.push(args[++i] ?? '');
    else if (a.startsWith(`--${long}=`)) out.push(a.slice(long.length + 3));
    else if (short && a.startsWith(`-${short}`) && !a.startsWith('--')) out.push(a.slice(2).replace(/^=/, ''));
  }
  return out;
}
// Whether label values (each a comma-separated list) name an owner's label: PLAN_ACCEPTED, UNCAPPED, or CONSENT unless allow
// (allowRemovals) holds.
const ownerLabel = (values: string[], allow: boolean) => values.some((v) => v.toLowerCase().split(',').some((name) => name.trim() === PLAN_ACCEPTED || name.trim() === UNCAPPED || (!allow && name.trim() === CONSENT)));
// Whether a gh issue or pr call adds an owner's label: edit --add-label, create -l/--label.
const addsOwnerLabel = (sub: string | undefined, rest: string[], allow: boolean) => (sub === 'edit' && ownerLabel(optionValues(rest, '', 'add-label'), allow)) || (sub === 'create' && ownerLabel(optionValues(rest, 'l', 'label'), allow));

// The category of a gh issue call, or null: an owner's label added (ownerLabel); unless allow (allowRemovals) holds, also a close with
// a reason other than completed or as a duplicate, a delete and a body edit.
function issueCategory(sub: string | undefined, rest: string[], allow: boolean) {
  if (addsOwnerLabel(sub, rest, allow)) return LABEL;
  if (allow) return null;
  if (sub === 'close' && (optionValues(rest, 'r', 'reason').some((r) => r.toLowerCase().replace(/[_-]/g, ' ') !== 'completed') || optionValues(rest, '', 'duplicate-of').length)) return REMOVAL;
  if (sub === 'delete') return REMOVAL;
  if (sub === 'edit' && (optionValues(rest, 'b', 'body').length || optionValues(rest, 'F', 'body-file').length)) return BODY;
  return null;
}

// The category of one reading of a gh call, or null.
function judge({ words, help, rest }: ReturnType<typeof positionals>, whole: Mutations, allow: boolean) {
  const [group, sub, third] = words;
  // shortcut: -h is --hostname in gh auth and --homepage in gh repo edit as of gh 2.106.1; recheck when gh gives -h to another command.
  if (help.has('--help') || (help.has('-h') && group !== 'auth' && !(group === 'repo' && sub === 'edit'))) return null;
  if (group === 'api') return api(rest, whole, allow);
  if (group === 'issue') return issueCategory(sub, rest, allow);
  if (group === 'pr' && sub === 'merge') return MERGE;
  if (group === 'pr' && addsOwnerLabel(sub, rest, allow)) return LABEL;
  if ((group === 'release' && ['create', 'new', 'edit', 'delete', 'upload', 'delete-asset'].includes(sub ?? '')) || (group === 'workflow' && sub === 'run')) return RELEASE;
  if (group === 'repo' && (['edit', 'delete', 'archive', 'unarchive', 'rename'].includes(sub ?? '') || (sub === 'deploy-key' && ['add', 'delete'].includes(third ?? '')))) return ADMIN;
  if ((group === 'ssh-key' || group === 'gpg-key') && ['add', 'delete'].includes(sub ?? '')) return ADMIN;
  if ((group === 'secret' || group === 'variable') && ['set', 'delete', 'remove'].includes(sub ?? '')) return ADMIN;
  if (group === 'auth' && (['token', 'login', 'refresh', 'logout', 'switch', 'git-credential'].includes(sub ?? '') || (sub === 'status' && rest.some((a) => token(a.split('=', 1)[0] ?? '') && !/^(-t|--show-token)=(0|f|false)$/i.test(a))))) return TOKEN;
  return null;
}

// The category of one gh call (its words after gh), or null. It refuses what either reading refuses: one that skips only the
// -R/--repo value, and one that reads the call as gh finds the subcommand, so no option value before it hides it.
function category(args: string[], whole: Mutations, allow: boolean) {
  return judge(positionals(args, false), whole, allow) ?? judge(positionals(args, true), whole, allow);
}

// The category of one git call (its words after git), or null: git credential fill and a credential helper's get print the stored
// credentials, the gh token among them where gh is the helper.
function gitCategory(args: string[]) {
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
  return (sub === 'credential' && rest.includes('fill')) || (sub.startsWith('credential-') && rest.includes('get')) ? TOKEN : null;
}

// The one dispatch that passes, as a whole tool command: nothing before gh, no other option and no character a shell expands, so the
// shell changes no word of it and gh runs it in the hook's folder.
const DISPATCH = /^gh +workflow +run +([A-Za-z0-9_][A-Za-z0-9._-]*) +--ref(?: +|=)([A-Za-z0-9_][A-Za-z0-9._/-]*)$/;
// Variables that point gh or git at another repository than the hook's folder.
const ELSEWHERE = ['GH_REPO', 'GH_HOST', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS'];

// Whether the tool call is gh workflow run of a workflow file on the allowed list with --ref on a pushed branch of origin other than
// its default branch (origin/HEAD), in this folder's repository and no other. folders: the folders the hook input names (the session's,
// OpenCode's workdir). Any error in the check refuses.
function dispatchAllowed(command: string, folders: unknown[], allowed: string[], runGit: (git: string, folder: string, args: string[]) => string) {
  try {
    const [, file = '', ref = ''] = DISPATCH.exec(command.trim()) ?? [];
    if (!allowed.includes(file) || /^(head|refs|heads|tags|remotes)(\/|$)/i.test(ref) || ELSEWHERE.some((name) => process.env[name] !== undefined)) return false;
    if (!folders.every((folder) => folder === undefined || (typeof folder === 'string' && realpathSync(resolve(folder)) === realpathSync('.')))) return false;
    const program = gitProgram();
    if (!program) return false;
    const git = (...args: string[]) => runGit(program, '.', args);
    // gh picks another remote, or the repository gh repo set-default named, over origin.
    if (git('remote') !== 'origin') return false;
    try {
      if (git('config', '--get-regexp', '^remote\\..*\\.gh-resolved$').split('\n').some((line) => line.split(' ').slice(1).join(' ') !== 'base')) return false;
    } catch (error) {
      // Exit 1: no such setting.
      if ((error as { status?: number }).status !== 1) return false;
    }
    // origin/HEAD names a branch of origin that still exists: a stale one, left by a rename and a prune, would hide the default.
    const target = git('symbolic-ref', 'refs/remotes/origin/HEAD');
    const head = target.replace(/^refs\/remotes\/origin\//, '');
    if (head === target || !head || ref.toLowerCase() === head.toLowerCase()) return false;
    git('show-ref', '--verify', '--quiet', target);
    git('show-ref', '--verify', '--quiet', `refs/remotes/origin/${ref}`);
    // GitHub may read a name that is also a tag as the tag.
    return git('for-each-ref', '--format=%(refname)', `refs/tags/${ref}`) === '';
  } catch {
    return false;
  }
}

// The removal form that may pass on the owner's consent, as a whole tool command: gh issue close or edit with no character a shell
// expands, so gh gets the words the guard reads.
// No comma either: PowerShell, whose commands the guard reads by sh rules, splits a word at one into several arguments.
const PLAIN = /^gh +issue +(close|edit) +[A-Za-z0-9 ._/:=+"'-]+$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// An issue number as gh reads one, so two spellings never name one issue.
const NUMBER = /^[1-9]\d*$/;
// The options of each plain form, each taking a value.
const PLAIN_OPTIONS: Record<string, Record<string, string>> = {
  close: { '-R': 'repo', '--repo': 'repo', '-r': 'reason', '--reason': 'reason', '--duplicate-of': 'duplicate', '-c': 'comment', '--comment': 'comment' },
  edit: { '-R': 'repo', '--repo': 'repo', '-F': 'file', '--body-file': 'file', '-t': 'title', '--title': 'title' },
};
// A text's Done when items without their list marker, its whitespace runs as one space.
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

// Whether the owner consented to the removal command makes: the command is one plain gh issue close or edit of one issue with -R, and
// gh shows that issue with the label CONSENT; a close as a duplicate whose canonical issue (--duplicate-of, of the same repository)
// holds each Done when item of the issue, else its whole body, else its title; or an edit by --body-file of an absolute path whose body
// has at least as many Done when items as the issue's. gh: runs gh and gives its output. A lookup that fails, such as of an issue gh
// cannot read or a file that does not exist, shows no consent.
async function consented(command: string, calls: string[][], gh: (args: string[]) => string) {
  try {
    return await consentShown(command, calls, gh);
  } catch {
    return false;
  }
}
async function consentShown(command: string, calls: string[][], gh: (args: string[]) => string) {
  const [, form = ''] = PLAIN.exec(command.trim()) ?? [];
  const unique = [...new Set(calls.map((c) => JSON.stringify(c)))];
  if (!form || unique.length !== 1) return false;
  const words: string[] = JSON.parse(unique[0]!).slice(3);
  const given: Record<string, string> = {};
  const numbers: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const [flag = '', inline] = (words[i] ?? '').startsWith('--') ? (words[i] ?? '').split(/=(.*)/s) : [words[i] ?? ''];
    const name = PLAIN_OPTIONS[form]?.[flag];
    // An option given twice shows no consent: which value gh takes is not this reading's to guess.
    if (name && given[name] === undefined) given[name] = inline ?? words[++i] ?? '';
    else if (NUMBER.test(flag) && inline === undefined) numbers.push(flag);
    else return false;
  }
  const [n] = numbers;
  if (numbers.length !== 1 || !n || !REPO.test(given['repo'] ?? '')) return false;
  const view = (number: string) => JSON.parse(gh(['issue', 'view', number, '-R', given['repo']!, '--json', 'labels,body,title'])) as { labels: { name: string }[]; body: string; title: string };
  const issue = view(n);
  if (issue.labels.some((l) => l.name.toLowerCase() === CONSENT)) return true;
  const { doneItems } = await import('../../skills/workflow/scripts/text.mts');
  const items = (body: string) => doneItems(body).map((item) => flat(item.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')));
  if (form === 'close') {
    const canonical = given['duplicate'];
    if (!canonical || !NUMBER.test(canonical) || canonical === n || !['duplicate', undefined].includes(given['reason']?.toLowerCase())) return false;
    const target = flat(view(canonical).body);
    const needed = items(issue.body);
    // Without Done when items the whole body is the requirement, and the title where the body is blank.
    return (needed.length ? needed : [flat(issue.body) || flat(issue.title)]).every((item) => item !== '' && target.includes(item));
  }
  const file = given['file'] ?? '';
  return isAbsolute(file) && items(readFileSync(file, 'utf8')).length >= items(issue.body).length;
}

// The category of a cedarloom call, or null: cedarloom merge merges pull requests; merge on | off writes the config.
const cliCategory = (args: string[]) => (args[0] === 'merge' && !['on', 'off'].includes(args[1] ?? '') ? CLI_MERGE : null);

// The refusal for a tool command, or null. allow: allowRemovals; consent: whether the owner consented to the command's removal.
async function refusal(command: string, allow: boolean, consent: (calls: string[][]) => Promise<boolean>) {
  let calls: string[][];
  try {
    calls = guardLine(command, 0, true);
  } catch (error) {
    if (error !== OVER) throw error;
    return "CedarLoom GitHub guard refused a command too long for it to read. Split it into shorter commands, or quote a here-document's delimiter (<<'EOF') where its body needs no expansion.";
  }
  // The whole tool command is read for mutations once, so a query in a here-document counts too.
  const whole = mutations(command);
  for (const words of calls) {
    const head = program(words[0] ?? '');
    const found = head === 'git' ? gitCategory(words.slice(1)) : head === 'cedarloom' ? cliCategory(words.slice(1)) : category(words.slice(1), whole, allow);
    if ((found === REMOVAL || found === BODY) && (await consent(calls))) continue;
    if (found) return `CedarLoom GitHub guard refused ${found}: \`${words.join(' ').replaceAll(FILLED, '').slice(0, 120)}\`. ${NEXT[found] ?? 'The owner does this on GitHub.'}`;
  }
  return null;
}

// gh's output for args, run as the session's gh would be; a failure or a missing gh throws.
function runGh(args: string[]) {
  const gh = onPath('gh');
  if (!gh) throw new Error('gh is in no absolute folder of PATH');
  return execFileSync(gh, args, { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}

const loaded = await hookConfig('GitHub guard');
// The agents whose hook input names the folder the shell command runs in; the others (--agent codex, antigravity) dispatch nothing.
const argv = process.argv.slice(2);
const unseen = !['claude', 'opencode'].includes(argv.includes('--agent') ? (argv[argv.indexOf('--agent') + 1] ?? '') : 'claude');
if ('warning' in loaded || loaded.settings.features.guard) {
  let reason = null;
  try {
    const input = JSON.parse(await text(process.stdin));
    const command = input?.tool_input?.command;
    const folders = [input?.cwd, input?.tool_input?.workdir, input?.tool_input?.cwd];
    const allow = !('warning' in loaded) && loaded.settings.allowRemovals;
    // The consent lookup runs once per command, and only for a removal it would refuse.
    let consent: Promise<boolean> | undefined;
    reason = typeof command === 'string' && ('warning' in loaded || unseen || !dispatchAllowed(command, folders, loaded.settings.dispatchWorkflows, loaded.config.runGit)) ? await refusal(command, allow, (calls) => (consent ??= consented(command, calls, runGh))) : null;
  } catch (error) {
    // Fails closed: a call the guard could not check is refused.
    reason = `CedarLoom GitHub guard could not check this command (${(error as Error).message}), so it is refused.`;
  }
  // The model gets the fixed notice, the user the warning with the error.
  const warned = 'warning' in loaded ? { systemMessage: loaded.warning } : {};
  const denied = reason ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'warning' in loaded ? `${reason} ${loaded.notice}` : reason } } : {};
  if (reason || 'warning' in loaded) process.stdout.write(JSON.stringify({ ...warned, ...denied }));
}
