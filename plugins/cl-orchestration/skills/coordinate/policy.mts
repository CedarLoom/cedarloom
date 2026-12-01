// Usage: node policy.mjs <project path> <owner/repo>. Prints the project's effective coordinator policy as JSON, with `commit`, the commit of the default branch it read, and `repo`; an origin that names another repository than <owner/repo>, a file the schema rejects, a minPlugin newer than this plugin or an unreadable file prints each error and exits 1, and nothing may start there. Without the file it prints the defaults, exits 0 and says so on stderr.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { devNull } from 'node:os';
import { fileURLToPath } from 'node:url';

// A JSON Schema node, with the keywords check() implements.
interface Schema { title?: string; type?: string; enum?: unknown[]; minLength?: number; pattern?: string; minimum?: number; maximum?: number; minItems?: number; items?: Schema; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean; patternProperties?: Record<string, Schema>; anyOf?: Schema[]; $defs?: Record<string, unknown>; $ref?: string }
// A policy file as the schema admits it: effective() reads its fields once validate() passed.
interface PolicyFile {
  startLabel?: string; trustedAuthors?: string[]; workersPerProject?: number; hostWorkerLimit?: number; stallMinutes?: number; issuesPerWorker?: number; mode?: string; minPlugin?: string; riskyPaths?: string[];
  issues?: { labels?: string[] }; review?: { depth?: string; sensitiveDepth?: string; reviewer?: string; sensitivePaths?: string[] };
  merge?: { allowed?: boolean; requiredChecks?: string[]; mode?: string; autoMergeMax?: string; additivePaths?: string[]; ownerOnlyPaths?: string[] };
  closeIssue?: boolean; deleteMergedBranch?: boolean; cleanup?: { daysKept?: number; diskFloorGB?: number };
}
export interface PolicyError { rule: string; path: string; message: string }
// A git config setting as git config --show-scope -z --list prints it: [scope, key, value].
type Setting = [scope: string, key: string, value?: string, ...rest: string[]];
// Runs a program in a folder and returns its output.
export type Run = (cwd: string, cmd: string, args: string[]) => string;

const FILE = 'cedarloom.json';
// Pull requests on these paths are left for the owner, and a policy adds to the list and cannot shorten it: what CI runs and who reviews (.github, CODEOWNERS), the coordinator's own rules and what agents are told (cedarloom.json, docs/agents), and orca.yaml, whose scripts run on the host.
const OWNER_ONLY = ['.github', 'CODEOWNERS', 'docs/CODEOWNERS', FILE, 'docs/agents/worker-rules.md', 'docs/agents', 'orca.yaml'];
// A path with one of these names as a segment is the owner's at any depth: agents load nested instruction files and a .claude folder below the root, editor, hook and container settings run commands on the host, and .cedarloom holds the coordinator's runs and the owner's question queue, in whichever folder the coordinator works.
const OWNER_ONLY_NAMES = ['.cedarloom', '.claude', '.mcp.json', 'AGENTS.md', 'CLAUDE.md', '.claude-plugin', '.codex', '.cursor', '.vscode', '.husky', '.githooks', '.pre-commit-config.yaml', '.devcontainer', '.devcontainer.json'];

// Text of a file, a path, a remote or a program on its way to the terminal: a control or format character could rewrite the line or cut the message, so each becomes a ?, or what `to` gives.
export const escaped = (text: string, to: string | ((c: string) => string) = '?') => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, to as string);

const shipped = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
// The plugin's manifest lies two folders up; a skill folder copied alone (an agent without plugins) has none, so its version is unknown.
const pluginVersion = (): string | null => { try { const v = shipped('../../.claude-plugin/plugin.json').version; return /^\d+\.\d+\.\d+$/.test(v) ? v : null; } catch { return null; } };

// Started from a hook or `git rebase --exec`, these variables name another repository and carry that command's -c settings: neither reaches git here, and git fails instead of asking.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
const childEnv = () => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return {
    // GH_REPO would list another repository's issues than the origin the policy came from.
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GH_REPO' && !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))),
    GIT_TERMINAL_PROMPT: '0',
    // A worker shares the git directory: a replace ref it wrote must not swap the policy file for another.
    GIT_NO_REPLACE_OBJECTS: '1',
    // Nor a promisor remote it configured run its transport command to fetch a missing object. A git that ignores this variable (unpatched releases below 2.45) still fetches lazily. The config checks refuse a promisor other than origin (otherPromisor), or any promisor (partialClone); with origin as the promisor, read() pins its own calls, so that fetch runs no hook file. Known window: a setting written after the listing escapes the checks; a minimum git version would close it.
    GIT_NO_LAZY_FETCH: '1',
  };
};
// 64 MB: a thousand pull requests with their bodies do not fit Node's default of 1 MB. Two minutes by default: a stalled transfer or a prompt ssh waits at ends; SIGKILL, since a child that ignores SIGTERM would outlive the timeout. env adds to the child's environment.
export const sh = (cwd: string, cmd: string, args: string[], timeout = 120_000, env: NodeJS.ProcessEnv = {}) => execFileSync(cmd, args, { cwd, env: { ...childEnv(), ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout, killSignal: 'SIGKILL' });

const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

const KEYWORDS = ['$schema', '$id', 'title', 'default', 'type', 'enum', 'minLength', 'pattern', 'minimum', 'maximum', 'minItems', 'items', 'properties', 'required', 'additionalProperties', 'patternProperties', 'anyOf'];
// A schema edit that uses a keyword check() does not implement must fail every check, never pass files the schema refuses.
function supported(s: Schema, at = 'the schema'): Schema {
  const bad = Object.keys(s).find((k) => !KEYWORDS.includes(k))
    ?? ('additionalProperties' in s && s.additionalProperties !== false ? 'additionalProperties other than false' : undefined);
  if (bad) throw new Error(`${at} uses ${bad}, which the policy check does not implement`);
  for (const [k, sub] of Object.entries(s.properties ?? {})) supported(sub, `${at}.${k}`);
  for (const [k, sub] of Object.entries(s.patternProperties ?? {})) supported(sub, `${at}./${k}/`);
  (s.anyOf ?? []).forEach((sub, i) => supported(sub, `${at}.anyOf[${i}]`));
  if (s.items) supported(s.items, `${at}[]`);
  return s;
}

// A "$ref" names an entry of the file's own "$defs"; inlining it keeps check() to the keywords above.
function inlined(s: unknown, defs: Record<string, unknown> = (s as Schema).$defs ?? {}): unknown {
  if (Array.isArray(s)) return s.map((x) => inlined(x, defs));
  if (kind(s) !== 'object') return s;
  if ('$ref' in (s as Schema)) {
    const name = /^#\/\$defs\/([^/]+)$/.exec((s as Schema).$ref!)?.[1];
    if (Object.keys(s as Schema).length > 1 || !name || !Object.hasOwn(defs, name)) throw new Error(`the schema's $ref ${(s as Schema).$ref} is no $defs entry the policy check implements`);
    return inlined(defs[name], defs);
  }
  return Object.fromEntries(Object.entries(s as Schema).filter(([k]) => k !== '$defs').map(([k, v]) => [k, inlined(v, defs)]));
}

// The JSON Schema keywords the shipped schema uses, nothing more.
function check(s: Schema, v: unknown, path: string, out: PolicyError[]) {
  const fail: (rule: string, message: string) => void = (rule, message) => out.push({ rule, path, message });
  if (s.anyOf) {
    if (!s.anyOf.some((sub) => { const own: PolicyError[] = []; check(sub, v, path, own); return !own.length; })) fail('any-of', `must be ${s.anyOf.map((sub) => sub.title).join(' or ')}`);
    return;
  }
  if (s.enum && !s.enum.includes(v)) return fail('enum', `must be one of ${s.enum.map((x) => JSON.stringify(x)).join(', ')}`);
  const want = s.type;
  if (want && kind(v) !== want && !(want === 'number' && kind(v) === 'integer')) return fail('type', `must be ${want}, not ${kind(v)}`);
  if (typeof v === 'string' && s.minLength && v.length < s.minLength) fail('length', `must have at least ${s.minLength} characters`);
  if (typeof v === 'string' && s.pattern && !new RegExp(s.pattern, 'u').test(v)) fail('pattern', `must match ${s.pattern}`);
  if (typeof v === 'number') {
    if (s.minimum != null && v < s.minimum) fail('range', `must be at least ${s.minimum}`);
    if (s.maximum != null && v > s.maximum) fail('range', `must be at most ${s.maximum}`);
  }
  if (Array.isArray(v)) {
    if (s.minItems && v.length < s.minItems) fail('length', `must have at least ${s.minItems} entries`);
    if (s.items) v.forEach((x, i) => check(s.items!, x, `${path}[${i}]`, out));
  } else if (kind(v) === 'object') {
    const at = (k: string) => (path ? `${path}.${k}` : k);
    const known = s.properties ?? {};
    for (const [k, sub] of Object.entries(known)) if (k in (v as object)) check(sub, (v as Record<string, unknown>)[k], at(k), out);
    const shown = (k: string) => at(escaped(k));
    for (const k of s.required ?? []) if (!(k in (v as object))) out.push({ rule: 'required', path: shown(k), message: 'is required' });
    for (const k of Object.keys(v as object)) {
      if (Object.hasOwn(known, k)) continue;
      const pattern = Object.entries(s.patternProperties ?? {}).find(([p]) => new RegExp(p, 'u').test(k));
      if (pattern) check(pattern[1], (v as Record<string, unknown>)[k], shown(k), out);
      else if (s.additionalProperties === false) out.push({ rule: 'unknown-key', path: shown(k), message: 'is not a key the schema names (a comment key starts with //)' });
    }
  }
}

// The errors of a parsed policy file, each { rule, path, message }.
export function validate(doc: PolicyFile) {
  if (kind(doc) !== 'object') return [{ rule: 'not-object', path: '', message: 'must be a JSON object' }];
  const errors: PolicyError[] = [];
  check(supported(inlined(shipped('./cedarloom.schema.json')) as Schema), doc, '', errors);
  const taken = typeof doc.startLabel === 'string' && OTHER_LABELS.find((label) => label === doc.startLabel!.toLowerCase());
  if (taken) errors.push({ rule: 'refused', path: 'startLabel', message: `is refused: ${taken} is another CedarLoom label, and every issue that carries it would start` });
  return errors.map((e) => (e.rule !== 'unknown-key' ? e : e.path === 'issues.repository' ? REFUSED_REPOSITORY : e.path === 'sandbox' ? REFUSED_SANDBOX : e));
}

// The CedarLoom labels that may not start work: the issue form puts cl:triage on, a filed follow-up cl:follow-up. GitHub matches labels without case.
const OTHER_LABELS = ['cl:plan', 'cl:needs-human', 'cl:deferred', 'cl:in-progress', 'cl:follow-up', 'cl:triage'];
const REFUSED_REPOSITORY = { rule: 'refused', path: 'issues.repository', message: 'is refused: a policy file names no other repository; the tracker is the project repository' };
// Policies written for earlier releases hold sandbox.allowedDomains, which mode: automatic required.
const REFUSED_SANDBOX = { rule: 'refused', path: 'sandbox', message: 'is refused: CedarLoom does not support the Claude Code sandbox; remove the key' };

const older = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]!; return false; };

// { policy, errors, warnings }: the policy with every default filled in, or null with the errors.
export function effective(file: PolicyFile, version = pluginVersion()) {
  // A committed file never sends work, questions or answers to another repository: the reader drops issues.repository with a warning and keeps the project repository as the tracker.
  const named = kind(file?.issues) === 'object' && Object.hasOwn(file.issues!, 'repository');
  const doc = named ? { ...file, issues: Object.fromEntries(Object.entries(file.issues!).filter(([k]) => k !== 'repository')) } : file;
  const warnings = named ? [REFUSED_REPOSITORY] : [];
  const errors = validate(doc);
  // The one check the schema cannot hold: it depends on the plugin that reads the file.
  if (!errors.length && doc.minPlugin && !version) errors.push({ rule: 'range', path: 'minPlugin', message: 'cannot be checked: the version of this plugin is unknown (no .claude-plugin/plugin.json two folders above the skill)' });
  else if (!errors.length && doc.minPlugin && older(version!, doc.minPlugin)) errors.push({ rule: 'range', path: 'minPlugin', message: `must be at most ${version}, the version of this plugin` });
  if (errors.length) return { policy: null, errors, warnings };
  const { merge = {}, review = {}, issues = {}, cleanup = {} } = doc;
  const kept: Record<'daysKept' | 'diskFloorGB', { default: number }> = shipped('./cedarloom.schema.json').properties.cleanup.properties;
  return {
    errors,
    warnings,
    policy: {
      startLabel: doc.startLabel ?? null,
      trustedAuthors: doc.trustedAuthors ?? [],
      workersPerProject: doc.workersPerProject ?? 1,
      hostWorkerLimit: doc.hostWorkerLimit ?? 2,
      stallMinutes: doc.stallMinutes ?? 20,
      merge: {
        allowed: merge.allowed ?? false,
        requiredChecks: merge.requiredChecks ?? [],
        mode: merge.mode ?? 'strict',
        autoMergeMax: merge.autoMergeMax ?? 'elevated',
        additivePaths: merge.additivePaths ?? [],
        ownerOnlyPaths: [...new Set([...OWNER_ONLY, ...(merge.ownerOnlyPaths ?? [])])],
        ownerOnlyNames: OWNER_ONLY_NAMES,
      },
      closeIssue: doc.closeIssue ?? false,
      deleteMergedBranch: doc.deleteMergedBranch ?? false,
      cleanup: { daysKept: cleanup.daysKept ?? kept.daysKept.default, diskFloorGB: cleanup.diskFloorGB ?? kept.diskFloorGB.default },
      issuesPerWorker: doc.issuesPerWorker ?? 1,
      mode: doc.mode ?? 'supervised',
      riskyPaths: doc.riskyPaths ?? [],
      review: { depth: review.depth ?? 'high', sensitiveDepth: review.sensitiveDepth ?? 'high', sensitivePaths: review.sensitivePaths ?? [], reviewer: review.reviewer ?? null },
      issues: { labels: issues.labels ?? [] },
      minPlugin: doc.minPlugin ?? null,
    },
  };
}

// What read() gives: the effective policy, or null with the errors; where it read origin, the commit and the repository, and absent: true without the file.
export interface PolicyRead { policy: Policy | null; errors: PolicyError[]; warnings?: PolicyError[]; commit?: string; repo?: string; absent?: boolean }
export type Policy = NonNullable<ReturnType<typeof effective>['policy']>;

const LOCAL = 'origin is a local path or a file: URL: gh would list the repository of the same path on its own host';
// { host, scp } of an origin URL: the host of a URL with a scheme, or the name before the colon of [user@]host:path. Only a URL that every reader splits the same way gives a host: user text that holds @ / ? # \ or a space, where git, curl and a browser disagree, gives none, and neither does a local path. No error holds the URL, which can carry a credential.
export function hostOf(url: string) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const host = /^(?!file:)[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#\\\s]*@)?([a-z0-9._-]+)(?::\d*)?(?:[/?#]|$)/i.exec(url)?.[1];
    if (!host) throw new Error(/^file:/i.test(url) ? LOCAL : "origin's URL names no host that can be compared with the one gh asks");
    return { host: host.toLowerCase(), scp: false };
  }
  // A drive letter is a local path on Windows.
  const host = /^[a-z]:[\\/]/i.test(url) ? null : /^(?:[^@/:\\\s]+@)?([a-z0-9][a-z0-9._-]*):/i.exec(url)?.[1];
  if (!host) throw new Error(LOCAL);
  return { host: host.toLowerCase(), scp: true };
}

// The owner/repo an origin URL names on the host gh asks (github.com, or the host GH_HOST names): for an origin on another host gh would list the repository of the same path there.
export const repoOf = (url: string, env: NodeJS.ProcessEnv = process.env) => {
  const repo = /[:/]([A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url)?.[1];
  if (!repo || /\/\.\.?$/.test(repo)) throw new Error("origin's URL names no repository as owner/repo");
  const { host, scp } = hostOf(url), gh = (env['GH_HOST'] || 'github.com').toLowerCase();
  // An alias of ~/.ssh/config names no host: a name without a dot, or gh's host, a hyphen and a suffix without one (github.com-work).
  const alias = scp && !(host.startsWith(`${gh}-`) ? host.slice(gh.length) : host).includes('.');
  // ssh.github.com is github.com's ssh endpoint on port 443.
  if (!alias && host !== gh && !(gh === 'github.com' && host === 'ssh.github.com')) throw new Error(`origin's URL names the host ${host}, and gh asks ${gh}: set GH_HOST for an origin on another host`);
  return repo;
};

// The repository origin's URL names, once the reader may fetch from that URL: a worker shares the git config and could point origin at another repository, whose policy would then rule, or at a local one. Only https, ssh:// and host:path URLs pass: plain http and git:// carry no proof of the server, <name>:: runs git's remote helper <name>, and a leading - would be read as an option. git takes a configured remote of the given name before the URL itself.
function checkedOrigin(url: string, found: Setting[], env: NodeJS.ProcessEnv, resolve: ((target: string) => string | undefined) | undefined) {
  const repo = repoOf(url, env);
  const { host, scp } = hostOf(url), gh = (env['GH_HOST'] || 'github.com').toLowerCase();
  // The whole path is owner/repo: a longer one names another repository on a host that serves one, or ends after a # git drops.
  if (!/^(?:[a-z][a-z0-9+.-]*:\/\/[^/]+\/|[^/:]+:\/?)[^/]+\/[^/]+\/?$/i.test(url)) throw new Error('its path is more than owner/repo');
  // GitHub's ssh user is always git; another one can select a Match user block of the ssh config that sends the connection to another host.
  const user = (scp ? /^([^@/:\\\s]+)@/ : /^ssh:\/\/([^@/?#\\\s]*)@/i).exec(url)?.[1];
  if ((scp || /^ssh:\/\//i.test(url)) && user !== undefined && user !== 'git') throw new Error('it names another ssh user than git');
  const real = (name: string | undefined) => name === gh || (gh === 'github.com' && name === 'ssh.github.com');
  // An alias passes only when ssh names gh's host as its HostName: a name without a dot can also be this machine, a host the DNS search domain completes, or a number ssh reads as an address. ssh resolves it as git passes it, with the URL's user.
  if (scp && !real(host)) {
    if (!resolve) throw new Error(`its host ${host} is an ssh alias, which only the plain ssh resolves: GIT_SSH_COMMAND, GIT_SSH or core.sshCommand sets another ssh command`);
    if (!real(resolve(user === undefined ? host : `${user}@${host}`))) throw new Error(`ssh resolves the host ${host} to another host than ${gh}`);
  }
  if (url.startsWith('-') || /^[a-z0-9+.-]+::/i.test(url) || (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^(https|ssh):\/\//i.test(url))) throw new Error('only https, ssh:// and host:path URLs are read from');
  // The reader gives git the URL as an argument, which the process list shows.
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/@]*:[^/@]*@/i.test(url)) throw new Error('it holds a password, which the command line of git would show: use a credential helper');
  if (found.some(([, key]) => /^remote\./i.test(key) && key.slice('remote.'.length, key.lastIndexOf('.')) === url)) throw new Error('the git config defines a remote named as that URL, which git would use in place of it');
  // get-url applied insteadOf once; git applies it again to the URL as an argument, so a second rule could still send the read elsewhere.
  if (found.some(([, key, value = '']) => /^url\..+\.insteadof$/is.test(key) && url.startsWith(value))) throw new Error('an insteadOf of the git config would rewrite it again');
  return repo;
}

// The reader's own ref for the remote's HEAD: the default branch as the remote has it now, not as a stale or locally moved origin/HEAD names it, and no name the remote chooses becomes an argument.
const REF = 'refs/cedarloom/policy';
const unreadable = (message: string): PolicyRead => ({ policy: null, errors: [{ rule: 'unreadable', path: '', message }] });

// Settings of the repository's own config that send origin's fetch to another repository or make git run a command; a worker shares that config. A boolean core.fsmonitor is git's own monitor and runs nothing.
const REDIRECTS = /^(url\..*\.(insteadof|pushinsteadof)|remote\.origin\.(uploadpack|receivepack|proxy)|core\.sshcommand|credential\..*|include(if)?\..*)$/i;
const BOOLEAN = /^(true|false|yes|no|on|off|1|0)?$/i;
// -z prints the scope, then the key, a line break and the value of each setting: [scope, key, value] each.
export const settings = (output: string) => output.split('\0').flatMap((entry, i, all) => (i % 2 ? [[all[i - 1], ...entry.split(/\n(.*)/s)] as Setting] : []));
export const OWN = ['local', 'worktree'];
// A subsection can hold a URL with a token in it, so only the section and the name are shown.
export const redacted = (key: string) => escaped(key.replace(/^([^.]+)\..+\.([^.]+)$/s, '$1.*.$2'));
// A setting that makes a remote a promisor, at any scope and under any remote name: some git releases run its lazy fetch in spite of GIT_NO_LAZY_FETCH.
const PROMISOR = /^(?:remote\.(.+)\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/is;
export const partialClone = (found: Setting[]) => found.some(([, key]) => PROMISOR.test(key));
// The same for another remote than origin: the scratch clone is a blobless clone of origin, whose transport the reader pins, and a lazy fetch asks every promisor.
export const otherPromisor = (found: Setting[]) => found.some(([, key, value]) => { const named = PROMISOR.exec(key); return named && (named[1] ?? value) !== 'origin'; });
export const redirecting = (found: Setting[]) => [...new Set(found.filter(([scope, key, value = '']) => OWN.includes(scope) && (REDIRECTS.test(key) || (/^core\.fsmonitor$/i.test(key) && !BOOLEAN.test(value)))).map(([, key]) => redacted(key)))];
// Set again for every call after the listing, as a worker could write the config between the check and the call: no hook (the fetch writes a ref, which runs reference-transaction), no ext:: command as the remote, and git's own monitor. core.sshCommand keeps the user's or system's value, else GIT_SSH, which git ranks below any core.sshCommand, quoted for the shell git runs it with.
const sshCommand = (found: Setting[]) => found.filter(([scope, key]) => !OWN.includes(scope) && /^core\.sshcommand$/i.test(key)).at(-1)?.[2] ?? (process.env['GIT_SSH'] ? `'${process.env['GIT_SSH'].replaceAll("'", String.raw`'\''`)}'` : 'ssh');
// git runs the ssh of PATH: no GIT_SSH_COMMAND (an empty one counts as set), and ssh, the pinned core.sshCommand, is plain ssh (no core.sshCommand of the user or system, and no GIT_SSH).
export const plainSsh = (ssh: string) => process.env['GIT_SSH_COMMAND'] === undefined && ssh === 'ssh';
// The HostName ssh connects to for target, [user@]host as git passes it, lowercased, or undefined without an answer: ssh -G prints the settings of a connection and connects nowhere. It asks the ssh of PATH without a shell, so a caller resolves an alias only where plainSsh holds: a configured ssh command can read another ssh config.
export const sshHostName = (run: Run, dir: string, target: string) => { try { return /^hostname (\S+)$/m.exec(run(dir, 'ssh', ['-G', '--', target]))?.[1]?.toLowerCase(); } catch { return undefined; } };
const pinned = (ssh: string) => {
  return ['-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', '-c', `core.sshCommand=${ssh}`];
};
// git keeps the first remote.origin.uploadpack it reads, and the repository's config comes before -c: only the option overrides it.
const UPLOAD_PACK = '--upload-pack=git-upload-pack';

// The effective policy of the project in dir, the commit it read and repo, the owner/repo origin's URL names. A project without the file gets the defaults, which start and merge nothing, and absent: true. env gives GH_HOST, the host origin must be on. expected, where given, is the project's owner/repo from a source no worker writes: a worker shares the git config and can point origin at another repository on gh's host.
export function read(dir: string, run: Run = sh, env: NodeJS.ProcessEnv = process.env, expected?: string): PolicyRead {
  if (expected !== undefined && !/^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/.test(expected)) return unreadable('the expected repository is no plain owner/repo');
  let found: Setting[];
  try { found = settings(run(dir, 'git', ['config', '--show-scope', '-z', '--list'])); } catch (e) {
    return unreadable((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'the folder does not exist, or git is not installed' : 'git could not list the git config here: a config file it cannot parse, or git older than 2.26');
  }
  const refused = redirecting(found);
  if (refused.length) return unreadable(`the repository's own git config sets ${refused.join(', ')}, which can send the reader to another repository or run a command: remove it from the repository's git config`);
  if (otherPromisor(found)) return unreadable('git config makes another remote than origin a promisor, whose fetch of a missing object can run a command: remove that setting');
  const ssh = sshCommand(found), pins = pinned(ssh);
  const resolve = plainSsh(ssh) ? (target: string) => sshHostName(run, dir, target) : undefined;
  // get-url gives the URL a fetch of origin would reach, after insteadOf; every remote call below names that checked URL, so a later rewrite of origin's URL moves none of them. An insteadOf written after the listing still applies, as for the other keys above: a key with a subsection cannot be pinned with -c.
  let url: string, repo: string;
  try { url = run(dir, 'git', ['remote', 'get-url', 'origin']).trim(); } catch { return unreadable('git names no URL for origin: no git repository here, or no remote named origin'); }
  try { repo = checkedOrigin(url, found, env, resolve); } catch (e) { return unreadable(`origin's URL is refused, as the policy could come from another repository than the project's: ${(e as Error).message}`); }
  // Compared before any fetch, and without case, as GitHub compares repository names.
  if (expected !== undefined && repo.toLowerCase() !== expected.toLowerCase()) return unreadable(`origin names ${repo}, not the project's repository ${expected}`);
  let commit: string | undefined;
  try {
    // The commit is asked of the remote and both reads name it: a worker shares this git directory and could move the reader's ref between the fetch and the read.
    commit = /^([0-9a-f]{40}|[0-9a-f]{64})\tHEAD$/m.exec(run(dir, 'git', [...pins, 'ls-remote', UPLOAD_PACK, url, 'HEAD']))?.[1];
    // The fetch touches only the reader's ref: no submodules, and not the FETCH_HEAD a session in this worktree may rely on.
    run(dir, 'git', [...pins, 'fetch', UPLOAD_PACK, '--quiet', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', url, `+HEAD:${REF}`]);
  } catch (e) {
    return unreadable((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'the folder does not exist, or git is not installed' : "git could not fetch origin's HEAD: no git repository here, no remote named origin, no answer from it, or no default branch there");
  }
  if (!commit) return unreadable("origin names no commit as its HEAD");
  let text: string;
  try {
    // ls-tree decides whether the file exists, so a show that fails is never read as "no file", which would mean the defaults. --full-tree: the path counts from the repository root, as in the show, also when dir is a folder below it.
    // The three local reads carry the pins as well: with origin as a promisor, a git that ignores GIT_NO_LAZY_FETCH fetches a missing tree or file from them, and that fetch runs no hook either.
    if (!run(dir, 'git', [...pins, 'ls-tree', '--full-tree', '--name-only', commit, '--', FILE]).trim()) return { ...effective({}), commit, repo, absent: true };
    // A blobless clone of origin holds the tree and not the file: the reader asks origin for that one object, with the pinned settings, since no lazy fetch runs here.
    if (partialClone(found)) run(dir, 'git', [...pins, 'fetch', UPLOAD_PACK, '--quiet', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', url, run(dir, 'git', [...pins, 'rev-parse', '--verify', `${commit}:${FILE}`]).trim()]);
    text = run(dir, 'git', [...pins, 'show', `${commit}:${FILE}`]);
  } catch { return unreadable(`git could not read ${FILE} from origin's default branch`); }
  let doc: PolicyFile;
  try { doc = JSON.parse(text); } catch { return { policy: null, errors: [{ rule: 'bad-json', path: '', message: 'is not valid JSON' }] }; }
  return { ...effective(doc), commit, repo };
}

export const errorLine = (e: PolicyError) => `${e.rule}${e.path ? ` at ${e.path}` : ''}: ${e.message}`;

// JSON that holds a path or an issue's text: its control and format characters are written as \u escapes, which a reader of the JSON turns back.
export const json = (value: unknown) => escaped(JSON.stringify(value), (c) => c.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));

// Node resolves symlinks for import.meta.url but keeps process.argv[1] as typed: compared as real paths, the command line also runs through a symlinked folder.
export const isMain = (url: string) => { try { return realpathSync(process.argv[1]!) === realpathSync(fileURLToPath(url)); } catch { return false; } };
if (isMain(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw new Error('usage: node policy.mjs <project path> <owner/repo>');
    const { policy, errors, warnings = [], absent, commit, repo } = read(process.argv[2]!, sh, process.env, process.argv[3]);
    if (absent) console.error(`no ${FILE} on origin's default branch: these defaults start and merge nothing`);
    for (const e of [...warnings, ...errors]) console.error(errorLine(e));
    if (policy) console.log(JSON.stringify({ commit, repo, ...policy }, null, 2));
    process.exitCode = policy ? 0 : 1;
  } catch (e) {
    console.error((e as Error).message.split('\n')[0]);
    process.exitCode = 1;
  }
}
