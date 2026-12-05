// PreToolUse guard for Bash, Monitor and PowerShell: refuses the gh calls that are the owner's to make on GitHub (admin settings,
// merges outside the merge path, releases, the gh token). It fails open: it refuses only what it recognizes, a command it cannot
// read passes, and an error of its own lets the call through. It stops a mistaken session, not one that works around it.
import { text } from 'node:stream/consumers';

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
// Programs that run the command after their own options; the options listed take a value as the next word.
const WRAPPERS = new Map(Object.entries({
  env: new Set(['-u', '--unset', '-C', '--chdir']),
  command: new Set(),
  exec: new Set(),
  builtin: new Set(),
  nohup: new Set(),
  time: new Set(),
  nice: new Set(['-n']),
  sudo: new Set(['-u', '-g', '-C', '-D']),
  timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  xargs: new Set(['-I', '-n', '-P', '-L', '-s', '-d', '-E', '-a']),
}));
// Shell words that can stand before a command.
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const MERGE = 'a merge outside the merge path';
const RELEASE = 'a release';
const ADMIN = 'a GitHub admin operation';
const TOKEN = 'a command that prints or changes the gh token';

const MERGE_MUTATIONS = /\b(mergePullRequest|mergeBranch|enablePullRequestAutoMerge|dismissPullRequestReview)\b/;
const ADMIN_MUTATIONS = /\b((create|update|delete)BranchProtectionRule|(create|update|delete)RepositoryRuleset|updateRepository|(un)?archiveRepository)\b/;
// The repository's settings below repos/<owner>/<repo>/ that a write changes.
const ADMIN_PARTS = new Set(['transfer', 'protection', 'rulesets', 'collaborators', 'invitations', 'hooks', 'keys', 'environments', 'secrets', 'variables', 'permissions', 'pages', 'vulnerability-alerts', 'automated-security-fixes', 'private-vulnerability-reporting']);
const ORG_PARTS = new Set(['secrets', 'variables', 'rulesets', 'hooks', 'members', 'memberships', 'outside_collaborators', 'invitations', 'teams', 'actions']);
// gh api options that take a value as the next word.
const API_VALUES = new Set(['-H', '--header', '-q', '--jq', '-t', '--template', '--cache', '-p', '--preview', '--hostname']);
const API_BODY = /^(-f|-F|--field|--raw-field|--input)$/;

// The simple commands of a shell line as word lists, split at ; & | ( ) newlines, backticks and $(. Throws on an unclosed quote.
function commands(line: string): string[][] {
  const out: string[][] = [];
  let words: string[] = [];
  let word = '';
  let quoted = false;
  const end = () => {
    if (word || quoted) words.push(word);
    word = '';
    quoted = false;
  };
  const cut = () => {
    end();
    if (words.length) out.push(words);
    words = [];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'") {
      const close = line.indexOf("'", i + 1);
      if (close < 0) throw new Error('unclosed quote');
      word += line.slice(i + 1, close);
      quoted = true;
      i = close;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < line.length && line[j] !== '"'; j++) {
        if (line[j] === '\\' && '"\\$`'.includes(line[j + 1] ?? '')) j++;
        word += line[j];
      }
      if (j >= line.length) throw new Error('unclosed quote');
      quoted = true;
      i = j;
    } else if (c === '\\') {
      if (line[i + 1] !== '\n') word += line[i + 1] ?? '';
      i++;
    } else if (c === '$' && line[i + 1] === '(') {
      cut();
      i++;
    } else if (c === '#' && !word && !quoted) {
      while (i + 1 < line.length && line[i + 1] !== '\n') i++;
    } else if (c !== undefined && ';&|()`\n'.includes(c)) {
      cut();
    } else if (c !== undefined && /\s/.test(c)) {
      end();
    } else {
      word += c;
    }
  }
  cut();
  return out;
}

const program = (word: string) => (word.split(/[/\\]/).pop() ?? '').toLowerCase().replace(/\.exe$/, '');

// The words of a gh call after its wrappers and assignments, the text of sh -c or eval read again; [] for any other program.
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
        if (takes.has(words[i] ?? '')) i++;
        i++;
      }
    } else break;
  }
  const rest = words.slice(i);
  const name = program(rest[0] ?? '');
  if (depth > 3) return [];
  if (name === 'eval') return guardLine(rest.slice(1).join(' '), depth + 1);
  if (SHELLS.has(name)) {
    const flag = rest.findIndex((w, k) => k > 0 && /^-[a-z]*c[a-z]*$/.test(w));
    return flag > 0 && rest[flag + 1] !== undefined ? guardLine(rest[flag + 1] ?? '', depth + 1) : [];
  }
  return name === 'gh' ? [rest] : [];
}

const guardLine = (line: string, depth: number): string[][] => commands(line).flatMap((words) => ghCalls(words, depth));

// The positional words of a gh group command, without its -R/--repo value and options.
function positionals(args: string[]) {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '-R' || a === '--repo') i++;
    else if (!a.startsWith('-')) out.push(a);
  }
  return out;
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
  if (endpoint === 'graphql') return MERGE_MUTATIONS.test(whole) ? MERGE : ADMIN_MUTATIONS.test(whole) ? ADMIN : null;
  if ((method || (body ? 'POST' : 'GET')) === 'GET') return null;
  const parts = endpoint.toLowerCase().replace(/^https?:\/\/[^/]+/, '').split('?')[0]?.split('/').filter(Boolean) ?? [];
  if (parts[0] === 'api' && parts[1] === 'v3') parts.splice(0, 2);
  if (parts[0] === 'orgs') return parts.length === 2 || parts.some((p) => ORG_PARTS.has(p)) ? ADMIN : null;
  if (parts[0] !== 'repos') return null;
  const rest = parts.slice(3);
  if (rest[0] === 'contents') return null;
  if ((rest[0] === 'pulls' && rest[2] === 'merge') || rest[0] === 'merges' || rest.includes('dismissals')) return MERGE;
  if (rest[0] === 'releases' || rest.includes('dispatches')) return RELEASE;
  return !rest.length || rest.some((p) => ADMIN_PARTS.has(p)) ? ADMIN : null;
}

// The category of one gh call (its words after gh), or null.
function category(args: string[], whole: string) {
  if (args[0] === 'api') return api(args.slice(1), whole);
  const [group, sub, third] = positionals(args);
  if (group === 'pr' && sub === 'merge') return MERGE;
  if ((group === 'release' && ['create', 'edit', 'delete', 'upload', 'delete-asset'].includes(sub ?? '')) || (group === 'workflow' && sub === 'run')) return RELEASE;
  if (group === 'repo' && (['edit', 'delete', 'archive', 'unarchive', 'rename'].includes(sub ?? '') || (sub === 'deploy-key' && ['add', 'delete'].includes(third ?? '')))) return ADMIN;
  if ((group === 'secret' || group === 'variable') && ['set', 'delete', 'remove'].includes(sub ?? '')) return ADMIN;
  if (group === 'auth' && ['token', 'login', 'refresh'].includes(sub ?? '')) return TOKEN;
  return null;
}

// The refusal for a tool command, or null.
function refusal(command: string) {
  // A substitution inside double quotes runs too, so its text is read as a command line of its own.
  const substitutions = [...command.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? '');
  for (const words of [command, ...substitutions].flatMap((line) => guardLine(line, 0))) {
    const found = category(words.slice(1), command);
    if (found) return `CedarLoom GitHub guard refused ${found}: \`${words.join(' ').slice(0, 120)}\`. The owner does this on GitHub.`;
  }
  return null;
}

try {
  const input = JSON.parse(await text(process.stdin));
  const command = input?.tool_input?.command;
  const reason = typeof command === 'string' ? refusal(command) : null;
  if (reason) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
} catch {
  // Fails open: a command or input the guard cannot read passes.
}
