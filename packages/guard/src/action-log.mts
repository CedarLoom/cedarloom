// The action log (docs/monitor.md#action-log): the guard records each shell call that reaches outside the machine or is hard to undo,
// with the action setting that covers it or unclassified, and each other call it refuses, in actions-<UTC day>.jsonl in the watcher's folder. The watcher deletes the
// files past watch.logDays, counts them for the overview and notes each new unclassified kind to the owner once.
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { escaped } from '@cedarloom/shared/child';
import { program } from '@cedarloom/config/guard-names';
import { isOwn, type OwnId, type RuleHolds, type RuleId, RULES } from '@cedarloom/config/guard-rules';
import { CLIENTS } from './http.mts';
import { redact } from '@cedarloom/shared/redact';
import { stateFolder } from '@cedarloom/shared/state';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';

export type Action = { kind: string; action: string };
// rule: the rule the command met, with what the settings have it do (answer) and the config layer that sets that.
export type ActionEntry = Action & { refused: boolean; rule?: RuleId | OwnId; answer?: RuleHolds['answer']; layer?: RuleHolds['layer']; command: string };

// A word that can name a subcommand, and so goes into a kind: no option, path, URL, number or text a session wrote.
const SUB = /^[a-z][a-z0-9-]*$/;
// The options of a program that take the next word as their value, where they may stand before or between its subcommand words.
const GIT_VALUES = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env']);
const CONTAINER_VALUES = new Set(['-H', '--host', '--context', '-c', '--config', '-l', '--log-level', '-f', '--file', '-p', '--project-name', '--profile', '--env-file', '--project-directory']);
const KUBE_VALUES = new Set(['-n', '--namespace', '--context', '--kube-context', '--kubeconfig']);
// The tracker CLIs' global options that name a repository or host before the noun (gh -R o/r secret set).
const TRACKER_VALUES = new Set(['-R', '--repo', '--hostname', '-r', '--login', '-l', '--remote', '-H', '--host', '--org', '--organization', '--project', '-p', '--subscription']);
const VALUES: Record<string, Set<string>> = { git: GIT_VALUES, ...Object.fromEntries(['gh', 'glab', 'tea', 'fj', 'gt', 'az', 'acli'].map((n) => [n, TRACKER_VALUES])), kubectl: KUBE_VALUES, helm: KUBE_VALUES, ...Object.fromEntries(['docker', 'podman', 'colima', 'limactl', 'multipass', 'vagrant'].map((n) => [n, CONTAINER_VALUES])) };
// The subcommand words of a call, its options skipped (with the next word where the program's option takes it, VALUES), up to
// the first other word.
function lead(name: string, args: string[]) {
  const values = VALUES[name] ?? new Set();
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i]!;
    if (word.startsWith('-')) { if (values.has(word)) i++; }
    else if (SUB.test(word)) out.push(word);
    else break;
  }
  return out;
}
// The words after the subcommand that are no option nor the value of one of values: a package manager's packages.
function operands(args: string[], sub: string, values: Set<string> = new Set()) {
  const out: string[] = [];
  for (let i = args.indexOf(sub) + 1; i < args.length; i++) {
    if (values.has(args[i]!)) i++;
    else if (!args[i]!.startsWith('-')) out.push(args[i]!);
  }
  return out;
}
const has = (args: string[], ...options: string[]) => args.some((w) => options.some((o) => w === o || w.startsWith(`${o}=`)));
// The value of the first of options a call gives, as --name value or --name=value.
const valueOf = (args: string[], ...options: string[]) => {
  for (let i = 0; i < args.length; i++) for (const o of options) {
    if (args[i] === o) return args[i + 1] ?? '';
    if (args[i]!.startsWith(`${o}=`)) return args[i]!.slice(o.length + 1);
  }
  return undefined;
};

// The action of a write to an API endpoint, by its path: a merge, a workflow dispatch, a release or tag, else unclassified.
const endpointAction = (url: string) => /\/merges?(\?|$)/.test(url) ? 'merge' : /\/dispatches(\?|$)/.test(url) ? 'dispatch' : /\/releases(\/|\?|$)|\/(git\/refs\/)?tags(\/|\?|$)/.test(url) ? 'release' : 'unclassified';
// gh api and glab api: a write by -X or with fields (a GraphQL call only with a mutation), at its endpoint.
function api(args: string[]): string | null {
  const method = (valueOf(args, '-X', '--method') ?? (has(args, '-f', '-F', '--field', '--raw-field', '--input') ? 'POST' : 'GET')).toUpperCase();
  const endpoint = args.find((w) => !w.startsWith('-') && w !== 'api' && /\/|^graphql$/.test(w)) ?? '';
  if (endpoint === 'graphql') return args.some((w) => /\bmutation\b/.test(w)) ? 'unclassified' : null;
  return ['GET', 'HEAD'].includes(method) ? null : endpointAction(endpoint);
}

// The verbs of the tracker CLIs that write, as the subcommand after the noun (gh issue close) or alone (tea comment).
const VERBS = new Set(['trigger', 'run-trig', 'create', 'new', 'edit', 'update', 'comment', 'note', 'close', 'reopen', 'delete', 'remove', 'merge', 'review', 'approve', 'ready', 'lock', 'unlock', 'transfer', 'pin', 'unpin', 'transition', 'assign', 'set', 'rename', 'archive', 'unarchive', 'fork', 'upload', 'run', 'rerun', 'cancel', 'enable', 'disable', 'add', 'sync', 'develop']);
const TRACKERS = new Set(['gh', 'glab', 'tea', 'fj', 'gt', 'az', 'acli']);
// Container and VM commands, and the subcommands that only read; a management word (docker image, compose) takes the next as the verb.
const CONTAINERS = new Set(['docker', 'podman', 'colima', 'limactl', 'multipass', 'vagrant']);
const MANAGED = new Set(['compose', 'container', 'image', 'volume', 'network', 'system', 'machine', 'buildx', 'context']);
const READS = new Set(['ps', 'images', 'inspect', 'logs', 'version', 'info', 'stats', 'top', 'events', 'history', 'port', 'diff', 'search', 'ls', 'list', 'status', 'config', 'df', 'help']);
// The package managers' install verbs: an action only with packages named, so an install from the lock file stays a local build.
const INSTALLS: Record<string, string[]> = { npm: ['install', 'i', 'add'], pnpm: ['install', 'i', 'add'], yarn: ['add', 'install'], bun: ['add', 'install', 'i'], pip: ['install'], pip3: ['install'], cargo: ['add', 'install'], go: ['get', 'install'], gem: ['install'], brew: ['install'] };
const PUBLISH = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cargo']);
const PIP_FILES = new Set(['-r', '--requirement', '-e', '--editable', '-c', '--constraint']);

// [action, the subcommand words of its kind] of one call by the table, or null for a read or a local step.
// shortcut: the verbs and subcommands are read by name, not by each CLI's grammar (an option value before the subcommand, a read verb
// some CLI names like a write); read the CLI's own grammar where a kind comes out wrong in the log.
function table(name: string, args: string[]): [string, string[]] | null {
  if (TRACKERS.has(name)) {
    const words = lead(name, args);
    if ((name === 'gh' || name === 'glab') && words[0] === 'api') { const found = api(args); return found === null ? null : [found, ['api']]; }
    // The verb follows its noun (gh issue close), third in az and acli (az boards work-item delete); tea comment has none.
    const at = words.findIndex((w, i) => i >= (name === 'tea' ? 0 : 1) && i < (name === 'az' || name === 'acli' ? 3 : 2) && VERBS.has(w));
    if (at < 0) return null;
    const verb = words[at]!, noun = words[at - 1] ?? '', kind = words.slice(0, at + 1);
    if (verb === 'merge') return ['merge', kind];
    if (/^releases?$/.test(noun)) return ['release', kind];
    // A workflow or pipeline run: gh workflow run, glab ci run, run-trig or trigger, glab schedule run, az pipelines run.
    if (/^(workflow|ci|schedule|pipelines?)$/.test(noun) && ['run', 'run-trig', 'trigger'].includes(verb)) return ['dispatch', kind];
    return ['unclassified', kind];
  }
  if (name === 'git') {
    const words = lead(name, args);
    const sub = words[0] ?? '', rest = args.slice(args.indexOf(sub) + 1), kind = [sub];
    if (sub === 'push') return [has(rest, '--tags', '--follow-tags') || rest.some((w) => /^[+:]?refs\/tags\//.test(w)) ? 'release' : 'unclassified', kind];
    if (sub === 'tag') return has(rest, '-d', '--delete') || (!has(rest, '-l', '--list', '-n', '--contains', '--no-contains', '--points-at', '--merged', '--no-merged', '-v', '--verify') && rest.some((w) => !w.startsWith('-'))) ? ['release', kind] : null;
    if (sub === 'branch') return has(rest, '-d', '-D', '--delete', '-m', '-M', '--move', '-c', '-C', '--copy') ? ['unclassified', kind] : null;
    if (sub === 'send-email') return ['unclassified', kind];
    // shortcut: a git config write is told from a read by its write options or two operands; read its options' values if one misleads.
    if (sub === 'config' && has(rest, '--global', '--system')) {
      const reads = ['get', 'list', 'get-all', 'get-regexp'].includes(words[1] ?? '') || has(rest, '--get', '--get-all', '--get-regexp', '-l', '--list');
      const writes = ['set', 'unset', 'rename-section', 'remove-section', 'edit'].includes(words[1] ?? '') || has(rest, '--unset', '--unset-all', '--add', '--replace-all', '--rename-section', '--remove-section', '-e', '--edit');
      return writes || (!reads && rest.filter((w) => !w.startsWith('-')).length >= 2) ? ['configEdits', kind] : null;
    }
    return null;
  }
  if (name === 'cedarloom') {
    const words = lead(name, args);
    if (words[0] === 'config' && words[1] === 'set') return ['configEdits', ['config', 'set']];
    if (words[0] === 'merge') return [['on', 'off'].includes(words[1] ?? '') ? 'configEdits' : 'merge', ['merge']];
    return null;
  }
  if (name === 'python' || name === 'python3') {
    const found = args[0] === '-m' && /^pip3?$/.test(args[1] ?? '') ? table('pip', args.slice(2)) : null;
    return found && [found[0], ['-m', 'pip', ...found[1]]];
  }
  if (name === 'uv') {
    const words = lead(name, args);
    if (words[0] === 'pip' && words[1] === 'install') return table('pip', args.slice(args.indexOf('pip') + 1)) && ['dependencies', ['pip', 'install']];
    return words[0] === 'add' ? ['dependencies', ['add']] : null;
  }
  if (INSTALLS[name]) {
    const sub = lead(name, args)[0] ?? '';
    if (PUBLISH.has(name) && sub === 'publish') return ['unclassified', [sub]];
    // pip's -r and -e name a requirements file and a local project, not a package.
    return INSTALLS[name].includes(sub) && operands(args, sub, PIP_FILES).length ? ['dependencies', [sub]] : null;
  }
  if (CONTAINERS.has(name)) {
    const words = lead(name, args);
    const kind = words.slice(0, MANAGED.has(words[0] ?? '') ? 2 : 1);
    const verb = kind[kind.length - 1];
    return verb === undefined || READS.has(verb) || (kind.length === 1 && MANAGED.has(verb)) ? null : ['unclassified', kind];
  }
  if (name === 'kubectl' || name === 'helm') {
    const [sub = ''] = lead(name, args);
    return (name === 'kubectl' ? ['apply', 'delete', 'run', 'exec', 'create', 'patch', 'replace', 'scale'] : ['install', 'upgrade', 'uninstall', 'delete', 'rollback']).includes(sub) ? ['unclassified', [sub]] : null;
  }
  if (name === 'sendmail') return ['unclassified', []];
  if (name === 'mail' || name === 'mailx') return args.some((w) => !w.startsWith('-')) ? ['unclassified', []] : null;
  if (CLIENTS[name]) {
    const writes = CLIENTS[name](args).requests.filter((r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method));
    return writes.length ? [writes.map((r) => endpointAction(r.url)).find((a) => a !== 'unclassified') ?? 'unclassified', []] : null;
  }
  return null;
}

// The action a rule of the guard stands for, where one covers it: the row that passes it, else what it keeps for the owner.
const covers = (id: RuleId) => RULES[id].action ?? (id.endsWith('-merge') ? 'merge' : id.endsWith('-owner-label') ? 'ownerLabels' : id === 'cedarloom-owner-settings' || id === 'guard-settings' ? 'configEdits' : undefined);

/** The action of a rule none of its calls has an entry for: no kind an owner could classify, so never unclassified. */
export const refusalAction = (id: RuleId | OwnId) => (isOwn(id) ? undefined : covers(id)) ?? 'other';

// The action of one shell call (its words, program first), or null for a read or a local step. rule: the guard judge's rule
// of the call judged as without autonomy.actions.removals, which names merges, releases, runs, removals, owner labels and settings on every tracker;
// any other rule is unclassified.
export function actionOf(words: string[], rule: RuleId | null = null): Action | null {
  const name = program(words[0] ?? '');
  const args = words.slice(1);
  const found = table(name, args);
  const action = found && found[0] !== 'unclassified' ? found[0] : (rule !== null && covers(rule)) || found?.[0] || (rule === null ? null : 'unclassified');
  return action === null ? null : { kind: [name, ...(found?.[1] ?? lead(name, args).slice(0, 2))].join(' '), action };
}

// A command's shape: its kind's words and its option names, each value and operand replaced by …, a run of them by one. A long
// option keeps its name up to =, a short one its letter: what follows may be its value (-pSECRET).
const shapeOf = (command: string, kind: string) => {
  const [program = '', ...rest] = kind.split(' ');
  const subs = rest.filter((w) => !w.startsWith('-'));
  const option = (w: string) => (w.startsWith('--') ? w.replace(/=.*/s, '=…') : w.length > 2 ? `${w.slice(0, 2)}…` : w);
  const words = command.split(' ').slice(1).map((w) => (w.startsWith('-') ? option(w) : w === subs[0] ? subs.shift()! : '…'));
  return [program, ...words].join(' ').replace(/…( …)+/g, '…');
};
/** The kind of a call by its program and the subcommand words of a known CLI, up to an option the log does not know, whose next word may be a secret. */
export function callKind(words: string[]): string {
  const name = program(words[0] ?? ''), args = words.slice(1), values = VALUES[name];
  const unknown = args.findIndex((w) => w.startsWith('-') && !values?.has(w));
  return [/^[\w.-]+$/.test(name) ? name : '…', ...(values ? lead(name, unknown < 0 ? args : args.slice(0, unknown)).slice(0, 2) : [])].join(' ');
}
/** The shape of a call: its kind and its option names. A word with a space in it is a text, whose later parts may look like options. */
export const callShape = (words: string[]): string => shapeOf(words.map((w) => w.split(/\s/, 1)[0]).join(' '), callKind(words));
// The kinds whose calls carry a secret as a value: the log keeps their shape alone.
const SECRET_KINDS = /^(gh (secret|variable) set|glab variable (set|update)|(tea|fj|gt) (secrets?|variables?) (set|add|create)|az keyvault secret set|(docker|podman) login)$/;

const watcherDir = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'watcher');
// The watcher's folder, private to the user as the watcher makes it, also where the guard makes it first.
const privateDir = (env: NodeJS.ProcessEnv) => { const dir = watcherDir(env); mkdirSync(dir, { recursive: true, mode: 0o700 }); return dir; };
const FILE = /^actions-(\d{4}-\d{2}-\d{2})\.jsonl$/;

// Appends one line per entry to the day's file, its command masked (a secret kind's as its shape) and cut to 500 characters.
export function logActions(entries: ActionEntry[], env: NodeJS.ProcessEnv = process.env) {
  if (!entries.length) return;
  const at = new Date().toISOString();
  try {
    appendFileSync(join(privateDir(env), `actions-${at.slice(0, 10)}.jsonl`), entries.map((e) => `${JSON.stringify({ at, action: e.action, kind: e.kind, refused: e.refused, ...(e.rule ? { rule: e.rule, answer: e.answer, layer: e.layer } : {}), command: redact(SECRET_KINDS.test(e.kind) ? shapeOf(e.command, e.kind) : e.command).slice(0, 500) })}\n`).join(''), { mode: 0o600 });
  } catch {
    // The log only observes: a write that fails drops these lines and changes no decision of the guard.
  }
}

type Line = { at: string; action: string; kind: string; command: string; refused?: unknown; rule?: unknown };
// The days from from on with an action file in the watcher's folder, newest first.
function logged(env: NodeJS.ProcessEnv, from: string) {
  let names: string[] = [];
  try { names = readdirSync(watcherDir(env)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return names.flatMap((n) => { const day = FILE.exec(n)?.[1]; return day && day >= from ? [day] : []; }).sort().toReversed();
}
const linesOf = (env: NodeJS.ProcessEnv, day: string) => readFileSync(join(watcherDir(env), `actions-${day}.jsonl`), 'utf8').split('\n');
// Each of those days with its lines; a line that does not parse is skipped.
function days(env: NodeJS.ProcessEnv, from = '') {
  return logged(env, from).map((day) => ({
    day,
    lines: linesOf(env, day).flatMap((l): Line[] => { try { const v = JSON.parse(l); return typeof v?.action === 'string' && typeof v.kind === 'string' && typeof v.command === 'string' ? [v] : []; } catch { return []; } }),
  }));
}

// The count of each action per day from the day of from (an ISO time) on, newest first, for cedarloom overview.
export const actionCounts = (from: string, env: NodeJS.ProcessEnv = process.env) => ({
  days: days(env, from.slice(0, 10)).map(({ day, lines }) => ({ day, counts: lines.reduce<Record<string, number>>((c, l) => { c[l.action] = (c[l.action] ?? 0) + 1; return c; }, {}) })),
});

// The refused calls since the time from (an ISO time, or '' for all), for cedarloom history: a refused command leaves a line per call, all
// of one time and rule.
export function refusedCalls(from: string, env: NodeJS.ProcessEnv = process.env) {
  const found = new Map<string, { at: string; rule: string | null; commands: string[] }>();
  for (const { lines } of days(env, from.slice(0, 10))) {
    for (const l of lines) {
      if (l.refused !== true || Number.isNaN(Date.parse(l.at)) || l.at < from) continue;
      const rule = typeof l.rule === 'string' ? l.rule : null;
      const call = found.get(`${l.at} ${rule}`) ?? found.set(`${l.at} ${rule}`, { at: l.at, rule, commands: [] }).get(`${l.at} ${rule}`)!;
      call.commands.push(l.command);
    }
  }
  return [...found.values()];
}

/** One refused call: when, and the commands the log holds of it, or the files it would have written. */
type Refusal = { at: string; commands: string[] };
/** How often a rule refused a call since a time, and the newest three. */
export type RuleRefusals = { count: number; examples: Refusal[] };
/**
 * What each rule refused in the last seven days, for guard list. problem: why that is not known, as a log that is missing or damaged gives no
 * number; of is then null for every rule.
 */
export function refusals(env: NodeJS.ProcessEnv = process.env): { since: string; problem: string | null; of: (id: RuleId | OwnId) => RuleRefusals | null } {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const unknown = (problem: string) => ({ since, problem, of: () => null });
  const found = new Map<string, Refusal[]>();
  let files: string[];
  try { files = logged(env, since.slice(0, 10)); } catch (e) { return unknown(`the action log cannot be read (${(e as NodeJS.ErrnoException).code})`); }
  if (!files.length) return unknown('the action log holds no file of the last seven days');
  for (const day of files) {
    const name = `actions-${day}.jsonl`;
    let lines: string[];
    try { lines = linesOf(env, day); } catch (e) { return unknown(`${name} cannot be read (${(e as NodeJS.ErrnoException).code})`); }
    for (const [i, text] of [...lines.entries()].toReversed()) {
      if (!text) continue;
      let line: Partial<Record<'at' | 'refused' | 'rule' | 'command', unknown>> | null;
      try { line = JSON.parse(text); } catch { return unknown(`line ${i + 1} of ${name} is damaged`); }
      if (typeof line?.at !== 'string' || typeof line.refused !== 'boolean' || typeof line.command !== 'string') return unknown(`line ${i + 1} of ${name} is damaged`);
      if (!line.refused || line.at < since) continue;
      if (typeof line.rule !== 'string') return unknown(`line ${i + 1} of ${name} names no rule for its refusal`);
      const of = found.get(line.rule) ?? found.set(line.rule, []).get(line.rule)!;
      // A refused command leaves a line per call, all of one time.
      // shortcut: two refusals by one rule in the same millisecond count as one; give the lines an id of their call if that ever matters.
      if (of.at(-1)?.at === line.at) of.at(-1)!.commands.unshift(line.command);
      else of.push({ at: line.at, commands: [line.command] });
    }
  }
  return { since, problem: null, of: (id) => { const all = found.get(id) ?? []; return { count: all.length, examples: all.slice(0, 3) }; } };
}

// The owner notices of the unclassified kinds first seen since the last call: each names its kind, how often it was seen and up to
// three command shapes (shapeOf), which hold no value. action-kinds.json keeps every kind noticed, for good (notices.json drops its ids after 90 days), and the day
// read last, so a call reads only the files from that day on. A file that cannot be read or written throws and notices nothing.
export function actionNotices(env: NodeJS.ProcessEnv = process.env): string[] {
  const file = join(watcherDir(env), 'action-kinds.json');
  let seen: { read: string; kinds: Record<string, string> } = { read: '', kinds: {} };
  try { seen = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const now = new Date().toISOString();
  const found = new Map<string, { count: number; examples: string[] }>();
  for (const { lines } of days(env, seen.read).toReversed()) for (const l of lines) {
    if (l.action !== 'unclassified' || seen.kinds[l.kind] !== undefined) continue;
    const kind = found.get(l.kind) ?? found.set(l.kind, { count: 0, examples: [] }).get(l.kind)!;
    kind.count++;
    const shape = shapeOf(l.command, l.kind);
    if (kind.examples.length < 3 && !kind.examples.includes(shape)) kind.examples.push(shape);
  }
  for (const kind of found.keys()) seen.kinds[kind] = now;
  seen.read = now.slice(0, 10);
  privateDir(env);
  writeFileAtomic(file, JSON.stringify(seen));
  return [...found].map(([kind, { count, examples }]) => escaped(`CedarLoom action log: a new unclassified kind \`${kind}\`, seen ${count} ${count === 1 ? 'time' : 'times'}: ${examples.map((e) => `\`${e.slice(0, 200)}\``).join(', ')}`));
}
