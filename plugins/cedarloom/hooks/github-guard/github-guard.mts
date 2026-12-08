// PreToolUse guard for Bash, Monitor and PowerShell: refuses the gh calls that are the owner's to make on GitHub (admin settings,
// merges outside the merge path, releases, the gh token). It fails open: it refuses only what it recognizes, and an error of its
// own lets the call through. It stops a mistaken session, not one that works around it. Off while the feature guard is off.
import { text } from 'node:stream/consumers';
import { hookSettings } from '../../skills/workflow/config.mts';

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
  sudo: new Set(['-u', '-g', '-C', '-D', '-p']),
  timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  xargs: new Set(['-I', '-n', '-P', '-L', '-s', '-d', '-E', '-a']),
}));
// Shell words that can stand before a command.
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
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

// A mutation field: its name after the word mutation, followed by its arguments.
const MERGE_MUTATIONS = /\bmutation\b[\s\S]*\b(mergePullRequest|mergeBranch|enablePullRequestAutoMerge|dismissPullRequestReview)\s*\(/;
const ADMIN_MUTATIONS = /\bmutation\b[\s\S]*\b((create|update|delete)BranchProtectionRule|(create|update|delete)RepositoryRuleset|updateRepository|(un)?archiveRepository)\s*\(/;
// The settings directly below repos/<owner>/<repo>/ that a write changes.
const ADMIN_PARTS = new Set(['transfer', 'rulesets', 'collaborators', 'invitations', 'hooks', 'keys', 'environments', 'pages', 'vulnerability-alerts', 'automated-security-fixes', 'private-vulnerability-reporting']);
const ORG_PARTS = new Set(['secrets', 'variables', 'rulesets', 'hooks', 'members', 'memberships', 'outside_collaborators', 'invitations', 'teams', 'actions']);
// gh api options that take a value as the next word.
const API_VALUES = new Set(['-H', '--header', '-q', '--jq', '-t', '--template', '--cache', '-p', '--preview', '--hostname']);
const API_BODY = /^(-f|-F|--field|--raw-field|--input)$/;

// The simple commands of a shell line as word lists without their redirections, split at ; & | ( ) newlines, backticks and $(.
// A & or | inside a redirection (2>&1, &>, >|) splits nothing, and an unquoted < or > ends the word before it. A redirection that
// ends in an unquoted operator takes the next word as its target. shell says which shell's redirections to read. The text of
// each substitution inside double quotes, which the shell runs too, goes into subs. A here-document body reads as commands too.
// An unclosed quote takes the rest of its row as its word, so an apostrophe in a here-document body hides no later row.
function commands(line: string, subs: string[], shell: Reading): string[][] {
  const out: string[][] = [];
  let words: string[] = [];
  let word = '';
  // quoted: the word has a quoted or escaped part. operator: the word's length after its last unquoted redirection character.
  let quoted = false;
  let redirection = false;
  let operator = 0;
  let target = false;
  const end = () => {
    if (redirection) target = !quoted && operator === word.length;
    else if (word || quoted) {
      if (target) target = false;
      else words.push(word);
    }
    word = '';
    quoted = false;
    redirection = false;
  };
  const cut = () => {
    end();
    target = false;
    if (words.length) out.push(words);
    words = [];
  };
  // The word is a redirection that ends in an operator character matching last, with no quoted part (an empty quote adds none).
  const open = (last: RegExp) => redirection && !quoted && operator === word.length && last.test(word);
  const rowEnd = (from: number) => { const n = line.indexOf('\n', from); return n < 0 ? line.length : n; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" || (c === '$' && line[i + 1] === "'")) {
      // $'...' takes backslash escapes, a plain single quote none.
      const ansi = c === '$';
      let j = i + (ansi ? 2 : 1);
      for (; j < line.length && line[j] !== "'"; j++) {
        if (ansi && line[j] === '\\') j++;
        word += line[j] ?? '';
      }
      if (j >= line.length) {
        const stop = rowEnd(i);
        word = word.slice(0, Math.max(0, word.length - (line.length - stop)));
        j = stop - 1;
      }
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
          subs.push(line.slice(j + 2, k));
          word += line.slice(j, k + 1);
          j = k;
          continue;
        } else if (line[j] === '`') {
          const close = line.indexOf('`', j + 1);
          const stop = close < 0 ? line.length : close;
          subs.push(line.slice(j + 1, stop));
          word += line.slice(j, stop + 1);
          j = stop;
          continue;
        }
        word += line[j];
      }
      if (j >= line.length) j = rowEnd(i) - 1;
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
    } else if (c === '$' && line[i + 1] === '(') {
      cut();
      i++;
    } else if (c === '#' && !word && !quoted) {
      while (i + 1 < line.length && line[i + 1] !== '\n') i++;
    } else if (c === '<' || c === '>') {
      // >> << <<< <> stay one operator.
      if (!open(/[<>]$/)) {
        if (quoted || redirection || !shell.prefix.test(word)) end();
        redirection = true;
      }
      word += c;
      operator = word.length;
    } else if ((c === '&' && open(/[<>]$/)) || (c === '|' && open(shell.zsh ? />&?$/ : />$/))) {
      word += c;
      operator = word.length;
    } else if (c === '&' && shell.amp && line[i + 1] === '>') {
      end();
      word = c;
    } else if (c !== undefined && ';&|()`\n'.includes(c)) {
      cut();
    } else if (c === ' ' || c === '\t') {
      // Space and tab are the shell blanks; a carriage return stays in its word.
      end();
    } else {
      // <<- takes a target like <<, and so do zsh's >! >>! >&! &>!.
      const more = (c === '-' && open(/(^|[^<])<<$/)) || (c === '!' && shell.zsh && open(/(^|[^<])>&?$/));
      word += c;
      if (more) operator = word.length;
    }
  }
  cut();
  return out;
}

const program = (word: string) => (word.split(/[/\\]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '');

// The words of a gh call after its keywords, wrappers and assignments, the text of sh -c, env -S or eval read again; [] for any
// other program.
function ghCalls(words: string[], depth: number): string[][] {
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
        if (name === 'env' && split) return guardLine([split[1] ?? words[++i] ?? '', ...words.slice(i + 1)].join(' '), depth + 1);
        if (takes.has(words[i] ?? '')) i++;
        i++;
      }
      // watch runs its words as one sh -c line.
      if (name === 'watch') return guardLine(words.slice(i).join(' '), depth + 1);
    } else break;
  }
  const rest = words.slice(i);
  const name = program(rest[0] ?? '');
  if (EVALS.has(name)) return guardLine(rest.slice(1).join(' '), depth + 1);
  if (name === 'pwsh' || name === 'powershell') {
    // pwsh runs every word after -Command as the command.
    const flag = rest.findIndex((w, k) => k > 0 && /^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i.test(w));
    return flag > 0 ? guardLine(rest.slice(flag + 1).join(' '), depth + 1) : [];
  }
  if (SHELLS.has(name)) {
    const flag = rest.findIndex((w, k) => k > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(w));
    const script = rest[flag + 1] === '--' ? rest[flag + 2] : rest[flag + 1];
    return flag > 0 && script !== undefined ? guardLine(script, depth + 1) : [];
  }
  return name === 'gh' ? [rest] : [];
}

function guardLine(line: string, depth: number): string[][] {
  if (depth > 3) return [];
  // A call refused in any shell's reading is refused.
  const subs: string[] = [];
  const calls = READINGS.flatMap((shell, k) => commands(line, k ? [] : subs, shell)).flatMap((words) => ghCalls(words, depth));
  return [...calls, ...subs.flatMap((sub) => guardLine(sub, depth + 1))];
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

// The category of a gh api call, or null. graphql is judged on the whole tool command, so a query in a here-document counts too.
function api(args: string[], whole: string) {
  let method = '';
  let body = false;
  let endpoint = '';
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const m = /^(?:-X|--method)(?:=?(.+))?$/.exec(a);
    if (m) method = (m[1] ?? args[++i] ?? '').toUpperCase();
    else if (API_BODY.test(a)) {
      body = true;
      i++;
    } else if (/^(-f|-F|--field|--raw-field|--input)./.test(a)) body = true;
    else if (API_VALUES.has(a)) i++;
    else if (!a.startsWith('-') && !endpoint) endpoint = a;
  }
  const parts = endpoint.toLowerCase().replace(/^https?:\/\/[^/]+/, '').split('?')[0]?.split('/').filter(Boolean) ?? [];
  if (parts[0] === 'api' && parts[1] === 'v3') parts.splice(0, 2);
  if (parts.join('/') === 'graphql') return MERGE_MUTATIONS.test(whole) ? MERGE : ADMIN_MUTATIONS.test(whole) ? ADMIN : null;
  if ((method || (body ? 'POST' : 'GET')) === 'GET') return null;
  if (parts[0] === 'orgs') return parts.length === 2 || parts.some((p) => ORG_PARTS.has(p)) ? ADMIN : null;
  if (parts[0] !== 'repos') return null;
  const [first, second, third] = parts.slice(3);
  if ((first === 'pulls' && third === 'merge') || first === 'merges' || (first === 'pulls' && parts.includes('dismissals'))) return MERGE;
  if ((first === 'releases' && second !== 'generate-notes') || first === 'dispatches' || (first === 'actions' && second === 'workflows' && parts.at(-1) === 'dispatches')) return RELEASE;
  const secrets = ['actions', 'dependabot', 'codespaces'].includes(first ?? '') && ['secrets', 'variables', 'permissions'].includes(second ?? '');
  return first === undefined || ADMIN_PARTS.has(first) || secrets || (first === 'branches' && parts.includes('protection')) ? ADMIN : null;
}

// The category of one reading of a gh call, or null.
function judge({ words, help, rest }: ReturnType<typeof positionals>, whole: string) {
  const [group, sub, third] = words;
  // shortcut: -h is --hostname in gh auth and --homepage in gh repo edit as of gh 2.106.1; recheck when gh gives -h to another command.
  if (help.has('--help') || (help.has('-h') && group !== 'auth' && !(group === 'repo' && sub === 'edit'))) return null;
  if (group === 'api') return api(rest, whole);
  if (group === 'pr' && sub === 'merge') return MERGE;
  if ((group === 'release' && ['create', 'new', 'edit', 'delete', 'upload', 'delete-asset'].includes(sub ?? '')) || (group === 'workflow' && sub === 'run')) return RELEASE;
  if (group === 'repo' && (['edit', 'delete', 'archive', 'unarchive', 'rename'].includes(sub ?? '') || (sub === 'deploy-key' && ['add', 'delete'].includes(third ?? '')))) return ADMIN;
  if ((group === 'secret' || group === 'variable') && ['set', 'delete', 'remove'].includes(sub ?? '')) return ADMIN;
  if (group === 'auth' && (['token', 'login', 'refresh', 'logout', 'switch', 'git-credential'].includes(sub ?? '') || (sub === 'status' && rest.some((a) => /^(-[a-z]*t[a-z]*|--show-token)(=.*)?$/.test(a) && !/^(-t|--show-token)=(0|f|false)$/i.test(a))))) return TOKEN;
  return null;
}

// The category of one gh call (its words after gh), or null. It refuses what either reading refuses: one that skips only the
// -R/--repo value, and one that reads the call as gh finds the subcommand, so no option value before it hides it.
function category(args: string[], whole: string) {
  return judge(positionals(args, false), whole) ?? judge(positionals(args, true), whole);
}

// The refusal for a tool command, or null.
function refusal(command: string) {
  for (const words of guardLine(command, 0)) {
    const found = category(words.slice(1), command);
    if (found) return `CedarLoom GitHub guard refused ${found}: \`${words.join(' ').slice(0, 120)}\`. The owner does this on GitHub.`;
  }
  return null;
}

if (hookSettings().features.guard) {
  try {
    const input = JSON.parse(await text(process.stdin));
    const command = input?.tool_input?.command;
    const reason = typeof command === 'string' ? refusal(command) : null;
    if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  } catch {
    // Fails open: input the guard cannot read passes.
  }
}
