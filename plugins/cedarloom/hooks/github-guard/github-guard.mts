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
  sudo: new Set(['-u', '-g', '-C', '-D', '-p', '-h', '-r', '-t', '-R', '-T', '-U']),
  timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  xargs: new Set(['-I', '-n', '-P', '-L', '-s', '-d', '-E', '-a']),
}));
// Shell words that can stand before a command.
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
// Programs that read a here-document body as their input, not as shell commands.
const DATA = new Set(['cat', 'tee', 'gh', 'git', 'jq', 'node', 'python', 'python3']);
// Programs besides SHELLS and EVALS that run a file or a text as commands, change what a later command runs, or read its output.
const RUNS = new Set(['function', 'alias', 'coproc', '.', 'source', 'hash', 'enable', 'pwsh', 'powershell']);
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

type Sub = { text: string; skip: boolean };
type Doc = { delim: string; strip: boolean; quoted: boolean; words: string[]; body: string };

// The simple commands of a shell line as word lists without their redirections, split at ; & | ( ) newlines, backticks and $(.
// A & or | inside a redirection (2>&1, &>, >|) splits nothing, and an unquoted < or > ends the word before it. A redirection that
// ends in an unquoted operator takes the next word as its target. shell says which shell's redirections to read. The text of
// each substitution inside double quotes, which the shell runs too, goes into subs. A here-document body reads as commands,
// except where skip holds and the body feeds a DATA program: then only the substitutions of an unquoted body read as commands.
// An unclosed quote takes the rest of its row as its word, so an apostrophe in a here-document body hides no later row.
function commands(line: string, subs: Sub[], shell: Reading, skip: boolean): string[][] {
  const out: string[][] = [];
  let words: string[] = [];
  let word = '';
  // quoted: the word has a quoted or escaped part. dollar: it has a $'...' or $"..." part. operator: the word's length after its
  // last unquoted redirection character. delimiter: the target is a here-document delimiter; strip: its operator is <<-.
  let quoted = false;
  let dollar = false;
  let redirection = false;
  let operator = 0;
  let target = false;
  let delimiter = false;
  let strip = false;
  // code: a command here may run another command's output or a redefined program. keep: a shell may end a here-document body
  // elsewhere than this reading does. Either keeps every body read as commands.
  let code = !skip;
  let keep = false;
  const docs: Doc[] = [];
  let pending: Doc[] = [];
  // The substitutions inside double quotes, with the simple command and the index of the word that holds each.
  const found: (Sub & { words: string[]; at: number })[] = [];
  // bash, zsh, dash and ksh read a delimiter written with $'...' or $"..." differently.
  const heredoc = (delim: string, dash: boolean) => {
    if (dollar || !/^[\w.-]+$/.test(delim)) keep = true;
    else pending.push({ delim, strip: dash, quoted, words, body: '' });
  };
  const end = () => {
    if (redirection) {
      target = !quoted && operator === word.length;
      const op = /(^|[^<])<<(-?)$/.exec(word.slice(0, operator));
      delimiter = op !== null && target;
      strip = op?.[2] === '-';
      if (op && !target) heredoc(word.slice(operator), strip);
    } else if (word || quoted) {
      if (!target) words.push(word);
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
    // A command that runs a file or a text, as a script written by a here-document, or redefines a program; zsh redefines one
    // through its functions, aliases and galiases arrays.
    const run = unwrap(words);
    const head = typeof run === 'string' ? '' : run[0] ?? '';
    const name = program(head);
    if (typeof run === 'string' || SHELLS.has(name) || EVALS.has(name) || RUNS.has(name) || (head.includes('/') && !DATA.has(name)) || words.some((w) => /^(functions|aliases|galiases)\[/.test(w))) code = true;
    if (words.length) out.push(words);
    words = [];
  };
  // The word is a redirection that ends in an operator character matching last, with no quoted part (an empty quote adds none).
  const open = (last: RegExp) => redirection && !quoted && operator === word.length && last.test(word);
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
    docs.push(...pending);
    pending = [];
    return from;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" || (c === '$' && line[i + 1] === "'")) {
      // $'...' takes backslash escapes, a plain single quote none.
      const ansi = c === '$';
      dollar ||= ansi;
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
          found.push({ text: line.slice(j + 2, k), skip: !redirection && !target, words, at: words.length });
          word += line.slice(j, k + 1);
          j = k;
          continue;
        } else if (line[j] === '`') {
          const close = line.indexOf('`', j + 1);
          const stop = close < 0 ? line.length : close;
          found.push({ text: line.slice(j + 1, stop), skip: !redirection && !target, words, at: words.length });
          word += line.slice(j, stop + 1);
          j = stop;
          continue;
        }
        word += line[j];
      }
      if (j >= line.length) j = rowEnd(i) - 1;
      quoted = true;
      // This reader counts the parentheses of a substitution without its quotes, so it may end the substitution elsewhere.
      if (word.includes('$(') || word.includes('`')) keep = true;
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
    } else if (c === '$' && line[i + 1] === '(') {
      code = true;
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
      if ('()`'.includes(c) || (c === '|' && line[i - 1] !== '|' && line[i + 1] !== '|')) code = true;
      cut();
      if (c === '\n') i = bodies(i + 1) - 1;
    } else if (c === ' ' || c === '\t') {
      // Space and tab are the shell blanks; a carriage return stays in its word.
      end();
    } else {
      // <<- takes a target like <<, and so do zsh's >! >>! >&! &>!.
      const more = (c === '-' && open(/(^|[^<])<<$/)) || (c === '!' && shell.zsh && open(/(^|[^<])>&?$/));
      // ${ ... } may hold a << that is no here-document, or run commands (ksh's ${ cmd; }).
      if (c === '$' && line[i + 1] === '{') code = true;
      word += c;
      if (more) operator = word.length;
    }
  }
  cut();
  // A substitution's output is data only as an argument of a DATA program.
  for (const { text, skip: free, words: around, at } of found) {
    const run = feeds(around);
    subs.push({ text, skip: free && !code && run >= 0 && at > run });
  }
  for (const doc of docs) {
    // The shell runs each substitution in an unquoted body, whatever reads the body; reading from its start keeps a quote before it
    // from hiding it.
    // shortcut: each read runs to the body's end, quadratic in the substitutions (1,500 take 3 s); bound it when such bodies occur.
    if (!doc.quoted) for (const m of doc.body.matchAll(/\$[({]|`/g)) out.push(...commands(doc.body.slice(m.index + m[0].length), subs, shell, false));
    // zsh ends a { } group at a } that follows a command without ;.
    if (code || keep || feeds(doc.words) < 0 || doc.words.includes('{') || doc.words.includes('}')) out.push(...commands(doc.body, subs, shell, !code && !keep));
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

// The index of the program a simple command runs after its keywords, assignments and wrappers when it is a DATA program, else -1.
function feeds(words: string[]) {
  const run = unwrap(words);
  return typeof run !== 'string' && DATA.has(program(run[0] ?? '')) ? words.length - run.length : -1;
}

// The words of a gh call after its keywords, wrappers and assignments, the text of sh -c, env -S or eval read again; [] for any
// other program. A text read again reads every here-document body as commands, since its output may run.
function ghCalls(words: string[], depth: number): string[][] {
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
    const flag = rest.findIndex((w, k) => k > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(w));
    const script = rest[flag + 1] === '--' ? rest[flag + 2] : rest[flag + 1];
    return flag > 0 && script !== undefined ? guardLine(script, depth + 1, false) : [];
  }
  return name === 'gh' ? [rest] : [];
}

// skip: a here-document body that feeds a DATA program may read as data.
function guardLine(line: string, depth: number, skip: boolean): string[][] {
  if (depth > 3) return [];
  // A call refused in any shell's reading is refused.
  const subs: Sub[] = [];
  const calls = READINGS.flatMap((shell, k) => commands(line, k ? [] : subs, shell, skip)).flatMap((words) => ghCalls(words, depth));
  return [...calls, ...subs.flatMap((sub) => guardLine(sub.text, depth + 1, sub.skip))];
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
  for (const words of guardLine(command, 0, true)) {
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
