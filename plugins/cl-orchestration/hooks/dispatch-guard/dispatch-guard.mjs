// PreToolUse hook for Bash, Monitor and PowerShell. It refuses, in every
// session that loads this plugin, the commands that docs/worker-bounds.md lists, each refusal naming its rule; a command it cannot
// read for a rule (a variable, a command substitution) is refused under that rule. It reads the command text with the role guard's
// reading (shell-commands.mjs): a script, a file a command names or a program that runs git or gh as a child is not seen.
// Rule away-off: no session hands /cl-workflow:away off to another session through Orca's CLI (worker-start and send give a session
// its prompt, typed into its terminal). Such a session could set the answer flag of the local question queue and end the away of
// every session, since its hook input looks like a typed command (cl-workflow's ask hook). This rule reads the text as written: a
// command that names orca is refused when it holds /cl-workflow:away off (one that only mentions both words too) or a word the shell
// fills in, which could hold it: a variable, a command or process substitution, a here-document or here-string, a brace expansion,
// a glob pattern, words xargs adds or text piped into a shell, anywhere in the command, and in quoted text too where the command may
// run that text again (a shell, eval, sudo -s, another program, an Orca launch line), which it reads as that shell decodes it; an
// Orca message or an agent's prompt stays text where nothing on the line runs text as commands. An exit status and a loop variable over words written out pass. A file the command names (--spec-file, an input redirection) and text piped into it are not seen.
// Rules orca-app and item-store: merge.mjs lands an owner-only pull request at the owner's answer on an Orca item, so no session drives Orca's
// own window with orca computer (its --app Orca, com.stablyai.orca, or an app the guard cannot name) or names Orca's item store, bot-items.sqlite, in any command.
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { ansiC } from '../ansi-c-quote.mts';
import { CHANGE_DIR, LAUNCHERS, launcher, plain, program, programIndex, readings, runsText, WRAPPERS } from './shell-commands.mjs';

// The command's own and its short form, as cl-workflow's role guard reads them.
const QUESTIONS = /(^|[^\w-])\/(cl-workflow:)?away\s+off(?![\w.-])/i;
// A word ends at blanks, shell separators and quotes.
const WORDS = /[\s;&|()`'"{}<>=]+/;
// Inside double quotes bash drops a backslash only before these (https://www.gnu.org/software/bash/manual/html_node/Double-Quotes.html).
const QUOTED_ESCAPES = '$`"\\\n';

// The command as the shell of mode ('bash', 'bash3' or 'zsh') joins its words: quotes removed, backslash escapes and line
// continuations resolved and ANSI-C quoted strings ($'...') decoded (ansi-c-quote.mts).
function joined(command, mode) {
  let out = '', quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else out += c;
    } else if (c === '"' && quote) quote = null;
    else if (c === '\\' && (!quote || QUOTED_ESCAPES.includes(command[i + 1] ?? ''))) {
      const next = command[++i] ?? '';
      if (next !== '\n') out += next;
    } else if (quote) out += c;
    else if (c === '$' && command[i + 1] === "'") {
      const { value, end } = ansiC(command, i + 2, mode);
      out += value;
      i = end;
    } else if (c === "'" || c === '"') quote = c;
    // bash reads $"..." as a double-quoted string, translated for the locale.
    else if (!(c === '$' && command[i + 1] === '"')) out += c;
  }
  return out;
}

// PowerShell's escapes in double-quoted text (https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_special_characters),
// `u{x} besides; it takes the curly quotes as quotes too.
const PS_ESCAPES = new Map(Object.entries({ 0: '\0', a: '\x07', b: '\b', e: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }));
const PS_SINGLE = /['\u2018-\u201b]/;
const PS_DOUBLE = /["\u201c-\u201e]/;

// The command as PowerShell joins its words: quotes removed and backtick escapes decoded outside single quotes.
function psJoined(command) {
  let out = '', quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote === "'") {
      if (!PS_SINGLE.test(c)) out += c;
      else if (PS_SINGLE.test(command[i + 1] ?? '')) out += command[++i];
      else quote = null;
    } else if (c === '`') {
      const point = /^u\{([\da-f]{1,6})\}/i.exec(command.slice(i + 1));
      if (point) {
        out += String.fromCodePoint(Math.min(parseInt(point[1], 16), 0x10ffff));
        i += point[0].length;
      } else {
        const next = command[++i] ?? '';
        out += PS_ESCAPES.get(next) ?? next;
      }
    } else if (PS_DOUBLE.test(c)) quote = quote ? null : '"';
    else if (PS_SINGLE.test(c) && !quote) quote = "'";
    else out += c;
  }
  return out;
}

// The text as written, as current bash and bash 3.2 join it, as zsh joins it for a program (each word up to its first NUL) and for a
// builtin (here without the NUL), as PowerShell joins it, and without any quote, a $ before one or a backslash ("/cl-workflow:away"' off').
function texts(text) {
  const zsh = joined(text, 'zsh');
  return [text, joined(text, 'bash'), joined(text, 'bash3'), zsh.replace(/\0\S*/g, ''), zsh.replaceAll('\0', ''), psJoined(text), text.replace(/\$?["'\\]/g, '')];
}
const phrase = (text) => texts(text).some((t) => QUESTIONS.test(t));

// The owner's answers on items live in this store: a command that names it, however quoted, is refused.
const itemStore = (command) => (texts(command).some((t) => /bot-items\.sqlite/i.test(t))
  ? ['item-store: Orca\'s item store, bot-items.sqlite, holds the owner\'s answers that merge.mjs lands a pull request on; no session reads or writes it, so a command that names it, also in a message or a search, is refused (take such text from a file).']
  : []);

// A command that names orca and holds the phrase, or a word the shell fills in, or orca run with words xargs adds, is refused. Each
// loop over words written out is read once per value of its variable.
function awayOff(command, powershell) {
  if (!texts(command).some((t) => t.split(WORDS).some((word) => program(word) === 'orca'))) return [];
  const runs = runsQuoted(command, powershell);
  const found = loopVariants(command, powershell).map((variant) => (phrase(variant) ? 'phrase' : hidden(variant, powershell, runs, false)));
  if (found.includes('phrase')) return ['away-off: an Orca command with /cl-workflow:away off in it would hand that command to a session, which could then write answers into the local question queue (.cedarloom/questions/) and end the away of every session; only the owner runs it, typed into their own terminal session. Text a session receives names it without the leading slash. This rule reads text only, also as a shell decodes quoted text it runs again (bash -c, ssh, an Orca launch line), so a command that merely mentions orca and the command, as a commit message or a search may, is refused too: take that text from a file (git commit -F, gh --body-file, rg -f).'];
  if (!found.includes('fills') && !fed(command, powershell)) return [];
  return ['away-off: an Orca command with a word the shell fills in (a variable, a command or process substitution, a here-document or here-string, a brace expansion, a glob pattern, words xargs adds) could hand a session /cl-workflow:away off that the guard never sees: write every word out. This rule reads the whole command, so such a word anywhere in a command that names orca is refused, also in quoted text where the command may run that text (a shell, eval, another program, an Orca launch line).'];
}

// A loop over words written out (for NAME in WORD...;): where the command names the variable nowhere else, so nothing assigns it again,
// each of its uses ($NAME, ${NAME}) after the loop header holds one of those words. The command once per combination of values, the
// command alone past 64.
const LOOP = /(?:^|[;&|\n({]|\b(?:do|then|else)\s)\s*for\s+([A-Za-z_]\w*)\s+in((?:[ \t]+[\w.:/@%+,=-]+)+)[ \t]*[;\n]/g;
function loopVariants(command, powershell) {
  let variants = [command];
  if (powershell) return variants;
  for (const { 0: header, 1: name, 2: list, index } of command.matchAll(LOOP)) {
    // A use with a colon or a bracket after it is no use: zsh's modifiers ($t:r) and subscripts ($t[1]) change the value.
    const use = new RegExp(`\\$\\{${name}\\}(?![:[])|\\$${name}(?![\\p{L}\\p{N}\\w:[])`, 'gu');
    // Any word that ends in the name counts, so an option that takes it glued (printf -vNAME) does too.
    const mentions = command.match(new RegExp(`${name}(?![\\p{L}\\p{N}\\w])`, 'gu'))?.length ?? 0;
    // A use before the header reads the value the variable had before the loop.
    if (mentions !== (command.match(use)?.length ?? 0) + 1 || command.slice(0, index + header.length).search(use) >= 0) continue;
    const values = list.trim().split(/\s+/);
    if (variants.length * values.length > 64) return [command];
    variants = variants.flatMap((v) => values.map((value) => v.replace(use, value)));
  }
  return variants;
}

// orca run by xargs or GNU parallel (gxargs and sem besides), which add words they read from stdin or a file.
const FEEDERS = new Set(['xargs', 'gxargs', 'parallel', 'sem']);
const fed = (command, powershell) =>
  readings(command, powershell).some((parsed) =>
    parsed.some(({ words }) => {
      const at = words.findIndex((w) => FEEDERS.has(program(w)));
      return at >= 0 && words.slice(at + 1).some((w) => program(w) === 'orca');
    }),
  );

// After $ the shell fills in a variable, a parameter, a command substitution or arithmetic (bash, zsh); in PowerShell a variable or a
// subexpression. zsh and PowerShell take letters and digits of any script in a name.
const SHELL_EXPANDS = /[\p{L}\p{N}\w{([@*#?$!+=~^-]/u;
const PS_EXPANDS = /[\p{L}\p{N}\w{(?^:$]/u;
// The unquoted characters of a word that make it a glob or a brace expansion ({a,b}, {1..3}; find's and xargs' {} as well), which
// bash, zsh and fish 3.1 or later make only of braces with a comma or a range in them.
const PATTERN = /[*?]|\[.*\]|\{\}|\{.*(,|\.\.).*\}/;
// Parameters that hold a number or a flag, never text: the exit status, a process ID, the argument count; in PowerShell the exit
// status and the last program's exit code.
const NUMBERS = /^\$[?$!#]/;
const PS_NUMBERS = /^\$(\?|lastexitcode(?![\p{L}\p{N}\w]))/iu;
// PowerShell keywords whose condition stands in parentheses, which run no pipeline of their own.
const PS_CONDITIONS = /^(if|elseif|while|until|switch|for|foreach)$/i;

// Before the program, eval, ssh and watch join the words into a command text, and so does sudo with -s or -i (--shell, --login, in
// any abbreviation getopt takes), which hands them to a shell.
const JOINERS = new Set(['eval', 'ssh', 'watch']);
const SUDO_SHELL = (w) => /^-[A-Za-z]*[si]/.test(w) || (w.length >= 4 && ['--shell', '--login'].some((option) => option.startsWith(w)));
const joins = (words, at) => words.slice(0, at).some((w, j) => JOINERS.has(program(w)) || (SUDO_SHELL(w) && words.slice(0, j).some((x) => program(x) === 'sudo')));

// The programs a line may pipe text into, which print or store what they read and run none of it: a plain reader, jq, tee, tr,
// column, pbcopy, orca, PowerShell's ConvertFrom-Json, Out-File, Out-Null, Set-Content, Select-String and Select-Object, and
// sed -n with one script that only prints lines (1,5p, /x/p). Any other program may run what it reads: a shell, an interpreter (also
// with a script file, which can open stdin under another name), awk, sed's e, ssh, make, a container, git and gh (a config alias),
// less (LESSOPEN, which a lesskey file can set).
const PIPE_TAKERS = new Set(['jq', 'tee', 'tr', 'column', 'pbcopy', 'orca', 'convertfrom-json', 'out-file', 'out-null', 'set-content', 'select-string', 'select-object']);
const SED_PRINT = /^(\d+|\$|\/[^/]*\/)(,(\d+|\$|\/[^/]*\/))?p$/;
function takesPipe(c, ps) {
  if (plain(c, ps)) return true;
  const at = programIndex(c.words, ps);
  if (at < 0) return false;
  const name = program(c.words[at]);
  const rest = c.words.slice(at + 1);
  if (PIPE_TAKERS.has(name)) return true;
  const options = rest.filter((w) => w.startsWith('-'));
  const scripts = rest.filter((w) => !w.startsWith('-'));
  return name === 'sed' && options.includes('-n') && options.every((w) => ['-n', '-E', '-r'].includes(w)) && SED_PRINT.test(scripts[0] ?? '');
}

// Programs that take a quoted argument as text and run none of it: orca (but its --command launch line), jq, an agent, a folder
// change and a plain reader, where no joiner stands before them.
const LAUNCH_WORD = /^--com(m(a(nd?)?)?)?$/;
function takesText(words, ps) {
  const at = programIndex(words, ps);
  if (at < 0 || at === words.length - 1 || joins(words, at)) return false;
  const name = program(words[at]);
  if (name === 'orca') return !LAUNCH_WORD.test(words.at(-2) ?? '') && !LAUNCH_WORD.test(words.at(-1).split('=', 1)[0]);
  return name === 'jq' || CHANGE_DIR.has(name) || LAUNCHERS.has(launcher(words[at])) || plain({ words }, ps);
}

// The text read once as the shell of mode ('bash', 'bash3', 'zsh' or 'powershell') reads it, with or without comments: fills is true
// for a word the shell fills in from outside the text, parts are the words with a quote or escape in them, each as the shell joins it
// (quotes removed, an ANSI-C quoted text decoded), which a command may run again; with exempt, a word a program only takes as text
// (takesText) is none. In a text read again (nested) any parenthesis may run a command, as fish's command substitution does.
function scan(source, mode, comments, nested, exempt) {
  const ps = mode === 'powershell';
  const escape = ps ? '`' : '\\';
  const expands = ps ? PS_EXPANDS : SHELL_EXPANDS;
  const number = (i) => (ps ? PS_NUMBERS : NUMBERS).exec(source.slice(i, i + 14))?.[0] ?? '';
  /** @type {string[]} */
  const parts = [];
  const filled = { fills: true, parts };
  // bare: the word's unquoted characters; word: the whole word as the shell joins it; quoted: it holds a quote or an escape; last:
  // the last unquoted word, while only blanks follow it; words: the words of the command so far.
  let bare = '', word = '', started = false, quoted = false, last = '';
  /** @type {string[]} */
  let words = [];
  const ends = () => {
    const pattern = PATTERN.test(bare);
    if (started) words.push(word);
    if (quoted && !(exempt && takesText(words, ps))) parts.push(word);
    if (started) last = quoted ? '' : word;
    bare = word = '';
    started = quoted = false;
    return pattern;
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1] ?? '';
    if (c === escape) {
      if (next !== '\n') word += next;
      i++;
      started = quoted = true;
    } else if (ps ? PS_SINGLE.test(c) : c === "'") {
      // PowerShell closes a string at any single quote, straight or curly, and reads a doubled one as a quote.
      let j = i + 1;
      for (; j < source.length && !(ps ? PS_SINGLE.test(source[j]) && !PS_SINGLE.test(source[j + 1] ?? '') : source[j] === "'"); j += ps && PS_SINGLE.test(source[j]) ? 2 : 1) word += source[j];
      i = Math.min(j, source.length);
      started = quoted = true;
    } else if (!ps && c === '$' && next === "'") {
      const { value, end } = ansiC(source, i + 2, mode);
      word += value;
      i = end;
      started = quoted = true;
    } else if ((ps ? PS_DOUBLE.test(c) : c === '"') || (!ps && c === '$' && next === '"')) {
      let j = c === '$' ? i + 2 : i + 1, part = '';
      const closes = (k) => (ps ? PS_DOUBLE.test(source[k] ?? '') : source[k] === '"');
      for (; j < source.length && !(closes(j) && !(ps && closes(j + 1))); j++) {
        const d = source[j];
        if (ps && closes(j)) part += source[++j];
        else if (d === escape && (ps || QUOTED_ESCAPES.includes(source[j + 1] ?? ''))) part += source[++j] ?? '';
        else if (d === '$' && number(j)) {
          part += number(j);
          j += number(j).length - 1;
        } else if ((d === '`' && !ps) || (d === '$' && expands.test(source[j + 1] ?? ''))) return filled;
        else part += d;
      }
      word += part;
      i = j;
      started = quoted = true;
    } else if (c === '$' && number(i)) {
      word += number(i);
      i += number(i).length - 1;
      started = true;
    } else if ((c === '`' && !ps) || (c === '$' && expands.test(next))) return filled;
    // PowerShell's splatting (@args), array subexpression @( ) and here-strings (@' and @").
    else if (ps && c === '@' && !started && /[\p{L}\p{N}\w({'"]/u.test(next)) return filled;
    // A here-document or here-string, and a process substitution.
    else if (!ps && ((c === '<' && (next === '<' || next === '(')) || (c === '>' && next === '('))) return filled;
    // A parenthesis inside a word (zsh's glob qualifiers, which run code, and =( ), bash's extglob; any in PowerShell but a condition's:
    // a subexpression.
    else if (c === '(' && (started || nested || (ps && !PS_CONDITIONS.test(last)))) return filled;
    else if (comments && !started && (c === '#' || (ps && c === '<' && next === '#'))) {
      const block = ps && c === '<';
      const end = source.indexOf(block ? '#>' : '\n', i + 1);
      i = end < 0 ? source.length : end + (block ? 1 : 0);
      if (!block) words = [];
    } else if (/[\s;&|()<>]/.test(c)) {
      if (ends()) return filled;
      if (!/\s/.test(c)) last = '';
      if (/[;&|\n()]/.test(c)) words = [];
    } else {
      bare += c;
      word += c;
      started = true;
    }
  }
  return { fills: ends(), parts };
}

// What the text hides, as bash, bash 3.2 and zsh or as PowerShell read it, with comments and without (a shell that reads # as a
// word): 'fills' for a word the shell fills in or for text piped into a program that may run it (not takesPipe), which any program can
// build (jq's \u escapes, printf); with runs, 'phrase' for a quoted word, read again as a command text, that holds
// /cl-workflow:away off as a shell decodes it, or what that word hides in turn; '' for nothing. A word a program takes as text
// counts as none only where nothing in the text runs text as commands (runsText), since a reader's output may reach a shell.
const SHELLS = ['bash', 'bash3', 'zsh'];
/** @type {Map<string, string>} */
const hiddenCache = new Map();
function hidden(source, powershell, runs, nested) {
  const key = JSON.stringify([source, powershell, runs, nested]);
  if (!hiddenCache.has(key)) {
    const lines = readings(source, powershell);
    // A pipe inside a quoted word (a jq filter, a grep alternation) is text: readings() gives such commands an owner. A quoted
    // word a program runs is read again on its own below.
    const feeds = lines.some((parsed) => parsed.some((c) => c.piped && c.owner === undefined && !takesPipe(c, powershell)));
    const exempt = !feeds && !lines.some((parsed) => runsText(parsed, source, powershell));
    const reads = (powershell ? ['powershell'] : SHELLS).flatMap((mode) => [true, false].map((comments) => scan(source, mode, comments, nested, exempt)));
    let found = feeds || reads.some((r) => r.fills) ? 'fills' : '';
    if (!found && runs) {
      const parts = reads.flatMap((r) => r.parts);
      if (parts.some(phrase)) found = 'phrase';
      else found = parts.map((p) => hidden(p, false, true, true) || (powershell ? hidden(p, true, true, true) : '')).find(Boolean) ?? '';
    }
    hiddenCache.set(key, found);
  }
  return hiddenCache.get(key);
}

// Orca's launch line, --command in any abbreviation down to --com.
const LAUNCH_OPTION = /(^|[\s'"])--com(m(a(nd?)?)?)?(?=$|[\s='"])/;
// The command may run its quoted text as commands: it holds a program other than gh, git, orca, a folder change, a plain reader or jq
// (whose filter is jq, not a command) (a shell, eval, an interpreter), a joiner before its program (sudo -s), or an Orca launch line,
// which Orca's terminal runs.
function runsQuoted(command, powershell) {
  return texts(command).some((t) => LAUNCH_OPTION.test(t)) || readings(command, powershell).some((parsed) => parsed.some((c) => {
    if (c.owner !== undefined || !c.words.length || plain(c, powershell)) return false;
    const at = programIndex(c.words, powershell);
    return at < 0 || joins(c.words, at) || !(KNOWN.has(program(c.words[at])) || CHANGE_DIR.has(program(c.words[at])) || program(c.words[at]) === 'jq');
  }));
}

// The folders the guard follows in one command, as the role guard does.
const MAX_FOLDERS = 64;
const SHA = /^[0-9a-f]{40}$/;
// A word the shell fills in when it runs: a variable, a command substitution or a backtick.
const expands = (word) => /[$`]/.test(word);
// A word of gh pr merge the shell may also turn into another one: a brace ({--auto,--squash}) or a pattern (--[a]uto) as well.
const fills = (word) => /[$`{}[\]*?]/.test(word);
// Flags and values that bypass or skip permission prompts: Claude Code's --dangerously-skip-permissions,
// --allow-dangerously-skip-permissions and bypassPermissions mode (https://code.claude.com/docs/en/cli-reference), Codex's
// --dangerously-bypass-approvals-and-sandbox with its --yolo alias, the danger-full-access sandbox and the never approval policy
// (https://developers.openai.com/codex/cli/reference). --dan covers an abbreviation; disableBypassPermissionsMode, the setting
// that turns bypass mode off, passes.
const BYPASS = /^--(allow-)?dan|^--yolo(=|$)|(?<![a-z])bypass_?permissions(?!mode)|danger-full-access|approval_policy\W*never/i;
// Codex's approval flag, whose value never skips every prompt.
const APPROVAL = new Set(['-a', '--ask-for-approval']);
// git accepts an unambiguous abbreviation of a long option (--f for --force) and a cluster of short ones (-ff).
const forces = (w) => /^--f(o(r(ce?)?)?)?(=.*)?$/.test(w) || /^-[A-Za-z]*f[A-Za-z]*$/.test(w);
// The git commands that write the working files of a clone, which a scratch clone holds none of.
const CHECKOUTS = new Set(['checkout', 'switch', 'restore', 'worktree']);
// gh pr merge's options that take the next word as their value, and gh's repository option.
const MERGE_VALUES = new Set(['-b', '--body', '-F', '--body-file', '-t', '--subject', '-A', '--author-email', '--match-head-commit', '-R', '--repo']);
const GH_VALUES = new Set(['-R', '--repo']);
// A gh api call that merges: the REST merge endpoint and the GraphQL mutations that merge or turn on auto-merge.
const MERGE_API = /(^|\/)pulls\/[^/]+\/merge(?![\w-])|\b(mergePullRequest|enablePullRequestAutoMerge)\b/;
// A command whose program the guard cannot read is refused when it holds a word of a rule.
const TRIGGERS = new Map([
  ['merge', 'direct-merge'],
  ['--admin', 'no-admin'],
  ['--auto', 'no-auto'],
  ['--delete-branch', 'no-delete-branch'],
  ['update-branch', 'update-branch-rebase'],
  ['--rebase', 'update-branch-rebase'],
  ['checkout', 'clone-checkout'],
  ['switch', 'clone-checkout'],
  ['restore', 'clone-checkout'],
  ['worktree', 'worktree-force'],
  ['--command', 'launch-env'],
]);
const KNOWN = new Set(['gh', 'git', 'orca']);
// A gh, git, orca or agent word after a program the guard does not list may be a command that program runs (caffeinate, find -exec).
const runsKnown = (words, at) => words.slice(at + 1).some((w) => KNOWN.has(program(w)) || LAUNCHERS.has(launcher(w)));
function unlistedRules(words, at, refuse) {
  if (KNOWN.has(program(words[at])) || LAUNCHERS.has(launcher(words[at]))) return;
  for (const w of words) if (TRIGGERS.has(w)) refuse(TRIGGERS.get(w), `a command of a program the guard does not list, on a line that runs text as commands or before a gh, git, orca or agent word, holds ${w}: write the program out`);
}

// A word the guard cannot read where an option may stand: one that expands, unless it is the value of the option before it
// (--worktree "$p") or an option's own value after = (--subject="$s").
function unreadOption(words, j, values) {
  const w = words[j];
  if (!expands(w)) return false;
  if (/^--[\w-]+=/.test(w)) return expands(w.slice(0, w.indexOf('=')));
  const before = words[j - 1] ?? '';
  return !(values ? values.has(before) : /^--[\w-]+$/.test(before));
}

// The real path where it exists, so a link to a clone counts as the clone.
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
// A scratch clone: a folder in clones/ of a run folder (.cedarloom/runs/<run id>/clones/) or of a bot home (which holds
// .cedarloom/runs/). A clone with files, as a trial's, lies in checkouts/ instead (trial-merge.md).
// The names compare without case, as macOS folders do.
function inClone(path) {
  const parts = real(path).split(/[/\\]/);
  const names = parts.map((part) => part.toLowerCase());
  return names.some((name, i) => {
    if (name !== 'clones' || !names[i + 1]) return false;
    const home = parts.slice(0, i).join('/') || '/';
    return (names[i - 2] === 'runs' && names[i - 3] === '.cedarloom') || existsSync(join(home, '.cedarloom', 'runs'));
  });
}

// The folder path names from folder from, null for one the guard cannot read. The shell expands a leading ~ to the home folder
// and ~user to that user's.
function folder(from, path) {
  if (from === null || path === undefined || expands(path)) return null;
  if (path === '~' || path.startsWith('~/')) return join(homedir(), path.slice(1));
  return path.startsWith('~') ? null : resolve(from, path);
}

// The folders a program runs in, with the folder env -C or sudo -D in front of it changes to. Of a wrapper's repeated folder
// options the last one holds, read from the folders the wrapper starts in. env and sudo read their options with getopt_long: the
// folder letter may end a cluster of flags (env -iC <dir>) or take the rest of it (-iC<dir>), another letter with a value ends the
// cluster (env -iu -C/x unsets -C/x), and a long option may stand as any unique prefix (env --c, sudo --chd, env --uns).
// Letters with a value: GNU env (https://github.com/coreutils/coreutils/blob/master/src/env.c), BSD env -P, sudo
// (https://github.com/sudo-project/sudo/blob/main/src/parse_args.c), whose -h takes only a joined value.
const CHDIR = new Map([
  ['env', { letter: 'C', values: 'aPSu', prefix: '--c' }],
  ['sudo', { letter: 'D', values: 'aCcghpRrTtUu', prefix: '--chd' }],
]);
function runFolders(places, head) {
  let dirs = [...places], entry = dirs, wrapper;
  for (let i = 0; i < head.length; i++) {
    const w = head[i];
    const opts = CHDIR.get(wrapper);
    let to;
    // An option is never a wrapper, also where its folder ends in one (-C<dir>/. ends in PowerShell's dot-source).
    if (!w.startsWith('-') && WRAPPERS.has(program(w))) {
      wrapper = program(w);
      entry = dirs;
    } else if (opts !== undefined && w.startsWith('--') && w.length > 2) {
      const [name] = w.split('=', 1);
      const value = w.includes('=') ? w.slice(w.indexOf('=') + 1) : undefined;
      if (name.length >= opts.prefix.length && '--chdir'.startsWith(name)) to = value ?? head[++i] ?? '';
      else if (value === undefined && WRAPPERS.get(wrapper).some((o) => o.startsWith('--') && o.startsWith(name))) i++;
    } else if (opts !== undefined && /^-[^-]/.test(w)) {
      for (let k = 1; k < w.length; k++) {
        const rest = w.slice(k + 1);
        if (w[k] === opts.letter) {
          to = rest || (head[++i] ?? '');
          break;
        }
        if (opts.values.includes(w[k])) {
          if (!rest && w[k] !== 'h') i++;
          break;
        }
      }
    }
    // Another wrapper's option value (nice -n 5) changes no folder.
    else if (WRAPPERS.get(wrapper)?.includes(w)) i++;
    if (to !== undefined) dirs = entry.map((p) => folder(p, to));
  }
  return dirs;
}

// The folders a command may run in, null for one the guard cannot read. A folder change adds its folder to the ones before: it
// may fail with the next command still running (cd x; git ...), or run in a subshell that ends before that command.
function changeDir(places, words, at) {
  const name = program(words[at]);
  const arg = words.slice(at + 1).find((w) => w !== '--' && !/^-\w/.test(w));
  const next = [...places].map((p) => (!arg || arg === '-' || name === 'popd' || name === 'pop-location' ? null : folder(p, arg)));
  const all = new Set([...places, ...next]);
  // Each change can double the folders; past the bound the folder is one the guard cannot read.
  return all.size > MAX_FOLDERS ? new Set([null]) : all;
}

function gitRules(words, at, places, refuse) {
  let dirs = [...places], unread = words.slice(0, at).some((w) => /^GIT_(DIR|WORK_TREE)=/.test(w)), alias = false, i = at + 1;
  for (; i < words.length; i++) {
    const w = words[i];
    if (w === '-C') {
      const d = words[++i];
      dirs = dirs.map((p) => folder(p, d));
    } else if (/^--(git-dir|work-tree|config-env)$/.test(w)) {
      unread = true;
      i++;
    } else if (/^--(git-dir|work-tree|config-env)=/.test(w)) unread = true;
    else if (w === '-c') alias ||= /^alias\./i.test(words[++i] ?? '');
    else if (w === '--namespace' || w === '--super-prefix' || w === '--attr-source') i++;
    else if (!w.startsWith('-')) break;
  }
  const sub = words[i];
  if (sub === undefined) return;
  if (expands(sub)) refuse('worktree-force', 'a git command the guard cannot read (a variable, a substitution or words xargs adds), which could be a forced worktree removal: write it out');
  if (sub === 'worktree' && (words[i + 1] === 'remove' || expands(words[i + 1] ?? ''))) {
    const rest = words.slice(i + 2);
    if (rest.some(forces)) refuse('worktree-force', 'git worktree remove --force deletes a worktree with its changes and untracked files: remove it without --force, or through commit-push.mjs remove');
    else if (expands(words[i + 1]) || rest.some(expands)) refuse('worktree-force', 'a git worktree remove the guard cannot read (a variable or command substitution): write it out');
  }
  if (!CHECKOUTS.has(sub) && !expands(sub) && !alias) return;
  const folders = unread ? [null] : dirs;
  if (folders.includes(null)) refuse('clone-checkout', `git ${sub} in a folder the guard cannot read (a variable, cd -, --git-dir, GIT_DIR): name the folder as a path`);
  else if (folders.some(inClone)) refuse('clone-checkout', `git ${expands(sub) || alias ? 'with a command the guard cannot read' : sub} in a scratch clone would put the pull request's files on disk, where Claude Code may load them as instructions: read through git (diff, show, grep) only`);
}

function ghRules(words, at, refuse) {
  const positional = [];
  let j = at + 1;
  for (; j < words.length && positional.length < 2; j++) {
    if (GH_VALUES.has(words[j])) j++;
    else if (!words[j].startsWith('-')) positional.push(words[j]);
  }
  const [cmd, verb] = positional;
  if (cmd === undefined) return;
  if (expands(cmd) || (cmd === 'pr' && verb !== undefined && fills(verb))) return refuse('direct-merge', 'a gh command whose command or verb the guard cannot read: write them out');
  if (cmd === 'api') {
    if (words.slice(at + 1).some((w) => MERGE_API.test(w))) refuse('direct-merge', 'gh api with the merge endpoint or a merge mutation merges without the reviewed head pinned: merge the reviewed head as merge.md step 5 writes it, and read the merge state with gh pr view --json mergedAt');
    return;
  }
  if (cmd !== 'pr') return;
  const rest = words.slice(j);
  if (verb === 'update-branch') {
    if (rest.some((w) => w === '--rebase' || w.startsWith('--rebase='))) refuse('update-branch-rebase', 'gh pr update-branch --rebase rewrites the branch and drops its review; update with a merge of the default branch: gh pr update-branch <n> -R <owner/repo>');
    else if (rest.some((_, k) => unreadOption(rest, k, GH_VALUES))) refuse('update-branch-rebase', 'a gh pr update-branch option the guard cannot read: write it out');
    return;
  }
  if (verb !== 'merge') return;
  // With --disable-auto or --help gh merges nothing.
  let pin, disable = false;
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k];
    if (MERGE_VALUES.has(w)) {
      if (w === '--match-head-commit') pin = rest[k + 1];
      k++;
    } else if (w.startsWith('--')) {
      const name = w.slice(2).split('=')[0];
      if (name === 'match-head-commit') pin = w.slice(w.indexOf('=') + 1);
      else if (name === 'admin') refuse('no-admin', 'gh pr merge --admin passes over the branch rules and their required checks');
      else if (name === 'auto') refuse('no-auto', 'gh pr merge --auto merges later, also a head pushed after the review');
      else if (name === 'delete-branch') refuse('no-delete-branch', 'gh pr merge --delete-branch deletes the branch and its local copy; Clean up deletes a merged branch by the policy (delete-branch.mjs)');
      // A boolean flag holds only without a value or with true (--disable-auto=false merges).
      else if (name === 'disable-auto' || name === 'help') disable ||= !w.includes('=') || /=true$/i.test(w);
      else if (fills(name)) refuse('direct-merge', 'a gh pr merge option the guard cannot read: write it out');
    } else if (w === '-h') disable = true;
    else if (/^-[A-Za-z]/.test(w)) {
      // A cluster of short flags (-sd): a flag that takes a value takes the rest of the word, or the next word when it ends the cluster.
      for (let n = 1; n < w.length; n++) {
        if (w[n] === 'd') refuse('no-delete-branch', 'gh pr merge -d deletes the branch; Clean up deletes a merged branch by the policy (delete-branch.mjs)');
        if ('bFtAR'.includes(w[n])) {
          if (n === w.length - 1) k++;
          break;
        }
      }
    } else if (fills(w)) refuse('direct-merge', 'a gh pr merge argument the guard cannot read: write the number and the options out');
  }
  if (disable) return;
  if (pin === undefined) refuse('direct-merge', 'a gh pr merge without --match-head-commit <head> merges whatever the branch holds then: merge the reviewed head as merge.md step 5 writes it');
  else if (!SHA.test(pin)) refuse('direct-merge', 'gh pr merge takes --match-head-commit with the full 40-character head commit, written out');
}

function orcaRules(words, at, refuse) {
  const rest = words.slice(at + 1);
  const named = rest.filter((w) => !w.startsWith('-'));
  const subs = named.slice(0, 2);
  if (subs[0] !== undefined && expands(subs[0])) refuse('worktree-force', 'an orca command the guard cannot read, which could be a forced worktree removal: write it out');
  // An option's value may stand before the verb (orca worktree --worktree path:/w rm), so the verb counts wherever it stands.
  const removes = named.includes('worktree') && named.some((w) => w === 'rm' || w === 'remove');
  if (removes || (subs[0] === 'worktree' && subs[1] !== undefined && expands(subs[1]))) {
    if (rest.some(forces)) refuse('worktree-force', 'orca worktree rm --force deletes a worktree with its changes and untracked files: remove it without --force (orca-clean-up.md)');
    else if (rest.some((_, k) => unreadOption(rest, k)) || expands(subs[1])) refuse('worktree-force', 'an orca worktree rm the guard cannot read: write its options out');
  }
  // Orca's app matches a name, bundle ID or app bundle path without case and outer blanks; pid:N names no app the guard can tell.
  // A global option's value may stand before the verb (orca --environment local computer click), so the verb counts wherever it stands.
  if (named.includes('computer')) rest.forEach((w, k) => {
    const value = w === '--app' ? rest[k + 1] : w.startsWith('--app=') ? w.slice('--app='.length) : undefined;
    if (value === undefined) return;
    const app = value.trim().toLowerCase();
    if (expands(value) || app.startsWith('pid:')) refuse('orca-app', 'an orca computer command whose app the guard cannot name (a variable, a substitution or pid:N) could aim at Orca, whose window takes the owner\'s answers: name the app by its name or bundle ID');
    else if (['orca', 'com.stablyai.orca'].includes(app.replace(/[\\/]+$/, '').replace(/^.*[\\/]/, '').replace(/\.(app|exe)$/, ''))) refuse('orca-app', 'orca computer aimed at Orca drives the window where the owner answers items, which merge.mjs lands pull requests on: no session clicks, types or reads there');
  });
  rest.forEach((w, k) => {
    const name = w.split('=')[0];
    if (name.length < 5 || !'--command'.startsWith(name)) return;
    const value = w.includes('=') ? w.slice(w.indexOf('=') + 1) : rest[k + 1];
    if (value === undefined) return;
    if (expands(value)) return refuse('launch-env', 'an Orca launch line the guard cannot read (a variable or command substitution): write it out');
    for (const parsed of readings(value, false)) {
      for (const { words: launch } of parsed) {
        const p = programIndex(launch, false);
        if (p < 0) continue;
        if (expands(launch[p])) refuse('launch-env', 'an Orca launch line whose program the guard cannot read: write it out');
        // The new terminal runs the launch line (caffeinate gh pr merge 12); Orca's other quoted arguments are text.
        if (runsKnown(launch, p)) unlistedRules(launch, p, refuse);
      }
    }
  });
}

function bypassRules(words, at, refuse) {
  const first = at < 0 ? undefined : launcher(words[at]);
  // Codex behind another program (npx @openai/codex) reads -a never as well.
  const name = LAUNCHERS.has(first) ? first : words.slice(at + 1).map(launcher).find((w) => LAUNCHERS.has(w)) ?? first;
  for (let k = 0; k < words.length; k++) {
    const w = words[k];
    if (BYPASS.test(w)) refuse('bypass-flag', `${w.length > 60 ? 'a word' : w} bypasses or skips permission prompts; no session writes such a flag, for any agent (the guard reads text only: take a message that names one from a file, git commit -F, gh --body-file)`);
    if (name === 'codex' && ((APPROVAL.has(w) && words[k + 1] === 'never') || /^(--ask-for-approval=|-a=?)never$/.test(w))) refuse('bypass-flag', 'codex with the never approval policy skips every prompt');
  }
  if (name !== undefined && LAUNCHERS.has(name) && words.slice(at + 1).some(expands)) refuse('bypass-flag', 'an agent launch with a word the guard cannot read (a variable or command substitution), which could hold a bypass flag: write it out');
}

function commandRules(command, cwd, powershell) {
  const reasons = new Set();
  const refuse = (rule, why) => reasons.add(`${rule}: ${why}.`);
  for (const parsed of readings(command, powershell)) {
    // Text the line runs as commands (a substitution, eval, a shell, source, xargs), as the role guard reads it.
    const hidden = runsText(parsed, command, powershell);
    let places = new Set([typeof cwd === 'string' && isAbsolute(cwd) ? cwd : null]);
    // readings() keeps a reader's quoted arguments only where text of the line may run as commands, a substitution among them.
    for (const c of parsed) {
      const at = programIndex(c.words, powershell);
      const name = at < 0 ? undefined : program(c.words[at]);
      // A plain reader or filter (grep, cat) runs none of its words.
      if (plain(c, powershell)) continue;
      // env -S splits its value into options and a command (env -S -C<dir> changes the folder), in each spelling: joined, separate,
      // in a flag cluster or as a prefix of --split-string. Only words after env count.
      const head = at < 0 ? c.words : c.words.slice(0, at);
      const split = (w) => /^-[0-9A-Za-z]*S/.test(w) || (w.startsWith('--s') && '--split-string'.startsWith(w.split('=', 1)[0]));
      if (head.some((w, j) => split(w) && head.slice(0, j).some((x) => program(x) === 'env'))) refuse('unreadable-program', 'env -S runs text the guard does not read as a command: write the command out');
      // xargs runs the program with words the guard never sees: read them as words that expand, which every rule refuses where it reads one.
      const xa = head.findLastIndex((w) => program(w) === 'xargs');
      const words = xa < 0 ? c.words : xargsWords(c.words, xa, at);
      bypassRules(words, at, refuse);
      // xargs before a wrapper with no program after it (xargs env) runs a program it reads from stdin; xargs alone runs echo.
      if (at < 0 && xa >= 0 && c.words.slice(xa + 1).some((w) => WRAPPERS.has(program(w)))) refuse('unreadable-program', 'xargs runs a program it reads from a file or stdin, which the guard cannot check: write the program out');
      if (name === undefined) continue;
      if (xa >= 0 && name === 'orca') refuse('launch-env', 'orca run by xargs takes words the guard cannot read, a launch line or --force among them: write them out');
      // A quoted argument of another program (a commit title, an Orca message) is text; orcaRules reads the Orca launch line.
      const behind = c.owner === undefined && runsKnown(c.words, at);
      // A lone $ is where a substitution starts ($(...), $((...))); its commands are read on their own.
      // PowerShell runs a leading variable that no assignment operator follows (& $gh pr merge), which programIndex skips as a target.
      const called = powershell && /^\$[^=]*$/.test(c.words[0]) && !/^(\?\?|[-+*/%])?=$/.test(c.words[1] ?? '');
      if (called) refuse('unreadable-program', `the program ${c.words[0]} is a variable, so the guard cannot check it against its rules: write the program out`);
      else if (expands(words[at]) && words[at] !== '$') refuse('unreadable-program', `the program ${words[at].length > 40 ? 'of a command' : words[at]} is a variable, a command substitution or an xargs replace string, so the guard cannot check it against its rules: write the program out`);
      else if (hidden || behind) unlistedRules(c.words, at, refuse);
      if (CHANGE_DIR.has(name)) places = changeDir(places, c.words, at);
      else if (name === 'git') gitRules(words, at, runFolders(places, head), refuse);
      else if (name === 'gh') ghRules(words, at, refuse);
      else if (name === 'orca') orcaRules(words, at, refuse);
    }
  }
  return [...reasons];
}

// The words xargs runs: one it appends, and with a replace string (-I {}, -i, --replace, -J) each word that holds it, as words that expand.
const UNSEEN = '$XARGS';
function xargsWords(words, from, at) {
  let replace;
  for (let i = from + 1; i < at; i++) {
    const w = words[i];
    if (w === '--replace') replace = '{}';
    else if (w.startsWith('--replace=')) replace = w.slice('--replace='.length);
    else if (/^-[^-]/.test(w)) {
      // A cluster of short options, as getopt reads it (-0I{}): -I and -J take the rest of the word or the next word, -i the rest
      // or {}; an option with a value ends the cluster and takes the next word when nothing follows it; -e and -l end it.
      for (let k = 1; k < w.length; k++) {
        const ch = w[k];
        const rest = w.slice(k + 1);
        if (ch === 'I' || ch === 'J') {
          replace = rest || words[++i];
          break;
        }
        if (ch === 'i') {
          replace = rest || '{}';
          break;
        }
        if ('adELnPsRS'.includes(ch)) {
          if (!rest) i++;
          break;
        }
        if (ch === 'e' || ch === 'l') break;
      }
    }
  }
  // The replace string can stand in the program word too (xargs -I x env x).
  const p = Math.max(at, 0);
  return [...words.slice(0, p), ...words.slice(p).map((w) => (replace && w.includes(replace) ? UNSEEN : w)), UNSEEN];
}

// Exit 2 refuses the call; onFailure "block" also refuses it when the hook cannot start.
const fail = (why) => {
  process.stderr.write(`CedarLoom dispatch guard: ${why}, so the call is refused.\n`);
  process.exitCode = 2;
};
const input = await text(process.stdin).then(JSON.parse).catch(() => null);
if (input === null || typeof input !== 'object' || Array.isArray(input)) fail('the hook input is no JSON object');
else {
  const tool = input.tool_name;
  const command = input.tool_input?.command;
  try {
    let reasons = [];
    // A Monitor call on a WebSocket runs no command.
    if (command !== undefined && typeof command !== 'string') fail('the command is no string');
    else if (command) reasons = [...awayOff(command, tool === 'PowerShell'), ...itemStore(command), ...commandRules(command, input.cwd, tool === 'PowerShell')];
    if (reasons.length) {
      const reason = `CedarLoom dispatch guard refused the call. ${reasons.join(' ')} See docs/worker-bounds.md of the CedarLoom repository.`;
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
    }
  } catch (error) {
    fail(`the guard failed (${error.message})`);
  }
}
