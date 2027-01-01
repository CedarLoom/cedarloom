// The one write of a config file: checked by the plugin's loader, then replaced in one step.
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { settingOf } from '@cedarloom/config/action-rows';
import { hostFile, parseHost } from '@cedarloom/config/host';
import { originRepo } from '@cedarloom/config/origin';
import { COLLECTOR, collectorVersion } from '@cedarloom/monitor/otel';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { withLock } from '@cedarloom/shared/lock';
import { changeOf, type ConfigChange, isSecretAt } from './actions.mts';
import { type Edit, edit, type SetScope } from './config-edit.mts';
import { isEarlier, keyOf, type Migration } from './config-migrate.mts';
import { agentIn, loaderPath, pluginFolder, userFile } from './plugin.mts';
import { run } from './process.mts';
import { userDoc } from './user-config.mts';
import { type Doc, readJson, real } from './values.mts';
import { wake } from './wake.mts';
import { isObject } from '@cedarloom/shared/is-object';

// Whether two paths lead to one file or folder, through any link.
const identical = (a: string, b: string) => {
  const [one, other] = [a, b].map((path) => statSync(path, { throwIfNoEntry: false }));
  return one !== undefined && other !== undefined && one.dev === other.dev && one.ino === other.ino;
};

// Changes the config file of c's scope (the user config for any other command or a list of them, as setup writes) by c, after the
// watcher's own loader, for host.json its reader, accepted the result, through a temporary file and a rename, config set, config import, config migrate and setup
// keeping the file it replaces as <file>.bak, and wakes a running watcher so it reads it.
// planned: for setup and config import, the user config's bytes the plan was made from, null for none.
// first: runs once the result is accepted, before the file is replaced; where it throws, nothing is written.
// Returns the file's content before and after.
// One write at a time, from its read of the file to the rename, so of two at once the second edits what the first wrote.
export function write(c: Edit | Edit[], planned?: Buffer | null, quiet = false, first?: () => void) {
  const scope = !Array.isArray(c) && 'scope' in c ? c.scope : 'user';
  const project = scope === 'project';
  // The project config is the repository's own file: only its top folder, where git keeps .git, holds it.
  if (project && !existsSync(join(process.cwd(), '.git'))) throw new Error('--scope project: run it in the top folder of a git repository');
  const file = project ? join(process.cwd(), 'cedarloom.json') : scope === 'host' ? hostFile() : userFile();
  // A link to a file that does not exist yet may lead here.
  if (project && !existsSync(userFile()) && lstatSync(userFile(), { throwIfNoEntry: false })) throw new Error(`--scope project: the user config ${userFile()} links to a file that does not exist, which may be the cedarloom.json here; create that file first`);
  // The user config's folder, or the one its link leads to, may be a repository too, whose cedarloom.json is the user config.
  if (project && (identical(file, userFile()) || identical(dirname(file), dirname(userFile())))) throw new Error('--scope project: the cedarloom.json here is the user config; set it with --scope user');
  if (!project) mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const change = withLock(`${file}.lock`, () => replace(file, c, planned, quiet, first), 30_000);
  wake(quiet ? () => undefined : console.log);
  return change;
}
let configChange: ConfigChange | undefined;
// The object in the text of a config file. A refusal names its place only: the parser's message can quote the text, which may hold a
// secret put there by mistake.
function parsed(file: string, text: string): Doc {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch (e) { throw new Error(`${file}: not valid JSON${/ at position \d+(?: \(line \d+ column \d+\))?/.exec((e as Error).message)?.[0] ?? ''}, fix it first`); }
  if (!isObject(doc)) throw new Error(`${file}: not a JSON object, fix it first`);
  return doc;
}
function replace(file: string, c: Edit | Edit[], planned: Buffer | null | undefined, quiet: boolean, first?: () => void) {
  const one = Array.isArray(c) ? undefined : c;
  const scope = one && 'scope' in one ? one.scope : 'user';
  // The repository here: the owner and local scopes' section, and the layers a project value is checked over.
  const repo = scope === 'user' || scope === 'host' ? null : repoHere(scope === 'project');
  if ((scope === 'local' || scope === 'owner') && !repo) throw new Error(`--scope ${scope}: no origin here names a supported repository`);
  // The file's bytes and mode. The project config is the repository's own file: a link there, which a clone can hold, would read or
  // write a file elsewhere, and a FIFO would hang the read.
  const read = () => {
    const fd = openSync(file, scope === 'project' ? constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0) : 'r');
    try {
      const stat = fstatSync(fd);
      if (scope === 'project' && !stat.isFile()) throw new Error(`${file}: is no regular file, so nothing is written`);
      return { bytes: readFileSync(fd), mode: stat.mode & 0o777 };
    } finally {
      closeSync(fd);
    }
  };
  let old: ReturnType<typeof read> | undefined;
  try { old = read(); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ELOOP') throw new Error(`${file}: is a link, so nothing is written; --scope project writes only the repository's own file`);
    if (code !== 'ENOENT') throw e;
  }
  // Another write since the plan may have set what it plans, which the plan did not show: a new one decides.
  if (planned !== undefined && !(old && planned ? old.bytes.equals(planned) : !old && !planned)) throw new Error(`nothing written: ${file} changed since the plan; run the command again`);
  const doc = parsed(file, old?.bytes.toString('utf8') ?? '{}');
  // The local scope writes the repository's repos section, the owner scope its owner's owners section, each found ignoring case.
  const sectionOf = (name: 'repos' | 'owners', key: string) => [name, keyOf(isObject(doc[name]) ? doc[name] : {}, key)];
  const section = repo && scope === 'local' ? sectionOf('repos', repo) : repo && scope === 'owner' ? sectionOf('owners', repo.split('/')[0]!) : [];
  // edit changes doc in place.
  const before = structuredClone(doc);
  let edited: Doc;
  try { edited = edit(doc, one?.name === 'config set' && section.length ? { ...one, key: [...section, ...one.key] } : c); } catch (e) { throw new Error(`${file}: ${(e as Error).message}`); }
  const otel = (config: Doc) => isObject(config['monitor']) && config['monitor']['otel'] === true;
  if (scope !== 'host' && otel(edited) && !otel(before) && collectorVersion() === null) throw new Error(`not written: monitor.otel needs ${COLLECTOR.program} ${COLLECTOR.version} on PATH, which receives the workers' telemetry on this machine: install it from https://github.com/open-telemetry/opentelemetry-collector-releases first`);
  const next = `${JSON.stringify(edited, null, 2)}\n`;
  if (scope === 'host') hostAccepts(file, next);
  else loaderAccepts(file, next, old?.bytes, { edited, scope, repo, removes: one?.name === 'config set' && one.value === null });
  first?.();
  // Onto a link's target, so a linked user config (dotfiles, say) stays a link. The project config is replaced in place, so a link
  // the clone holds there is replaced, not followed.
  let target = file;
  if (scope !== 'project') try { target = realpathSync(file); } catch { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); }
  // config set, config import, config migrate and setup keep the file they replace, as read above, beside it with its mode; a crash leaves the older backup whole.
  // The new file keeps that mode too, so a config the user made private (it can hold tokens and a signing key) stays private; a
  // user config written for the first time is the user's alone, in a folder created for them alone.
  const backup = (!one || 'scope' in one) && old ? `${target}.bak` : undefined;
  if (backup && old) writeFileAtomic(backup, old.bytes, { mode: old.mode });
  // A new cedarloom.json is a repository's file, with the usual mode of one; a new user config is its owner's alone.
  writeFileAtomic(target, next, { mode: old?.mode ?? (scope === 'project' ? 0o666 & ~process.umask() : 0o600) });
  configChange = changeOf(scope, c, before, edited, section, repo);
  if (!quiet) {
    console.log(`written: ${file}`);
    if (backup) console.log(`backup: ${backup}`);
  }
  return { before, after: edited };
}

// The writes that rewrite a config file of an earlier form in today's (config-migrate.mts): the user config, which takes host.json's
// maxWorkers where that one held, then host.json without it, or the project config here.
function rewrites(scope: Migration['scope'], byRow?: boolean): Extract<Edit, { scope: string }>[] {
  if (scope === 'project') return [{ name: 'config migrate', scope }];
  const host = hostWorkers(), before = userDoc();
  // host.json's number held only where the user config sets none.
  const taken = typeof host === 'number' && typeof before['maxWorkers'] !== 'number' ? { maxWorkers: host } : {};
  return [
    ...(taken.maxWorkers !== undefined || isEarlier(before, byRow) ? [{ name: 'config migrate' as const, scope, byRow, ...taken }] : []),
    ...(host !== undefined ? [{ name: 'config set' as const, scope: 'host' as const, key: ['maxWorkers'], value: null }] : []),
  ];
}
// As config migrate and update do.
export function migrateConfig(scope: Migration['scope'], byRow?: boolean) {
  if (scope === 'user' && !migrates(byRow)) throw new Error(`${userFile()} and ${hostFile()} hold no setting of an earlier form, so nothing is written`);
  const rowOf = (doc: Doc) => settingOf(doc).actions?.merge;
  const before = userDoc();
  for (const c of rewrites(scope, byRow)) write(c);
  if (scope === 'user' && rowOf(before) === undefined && rowOf(userDoc()) === 'ask') console.log('autonomy.actions.merge is ask, as nothing merged by itself without a setting for its repository or owner; to let the level of autonomy decide: cedarloom config set autonomy.actions.merge null');
}
const hostWorkers = (): unknown => { const host = readJson(hostFile()); return isObject(host) ? host['maxWorkers'] : undefined; };
// Whether migrateConfig has anything to rewrite for this machine.
export const migrates = (byRow?: boolean): boolean => hostWorkers() !== undefined || isEarlier(userDoc(), byRow);

// Each value of doc by its dotted key, as JSON, and as shown: a secret put there by mistake is not.
function values(doc: unknown, at: string[] = [], into = new Map<string, { json: string; shown: string }>()) {
  if (isObject(doc) && (!at.length || Object.keys(doc).length)) for (const [key, value] of Object.entries(doc)) values(value, [...at, key], into);
  else into.set(at.join('.'), { json: JSON.stringify(doc), shown: isSecretAt(at, doc) ? '(hidden)' : JSON.stringify(doc) });
  return into;
}
// What migrateConfig would change, one line per key, and the copies it would leave of the files it replaces; writes nothing. Throws where
// the rewrite would, naming the file. accepts: checks each file's next text, as the write does; without it, the loader is not asked.
export function migrationPlan(scope: Migration['scope'], byRow?: boolean, accepts?: (c: { scope: SetScope }, file: string, next: string, old: Buffer | undefined, edited: Doc) => void) {
  const changes: string[] = [], backups: string[] = [];
  const project = join(process.cwd(), 'cedarloom.json');
  if (scope === 'project' ? (readJson(project) as Doc | undefined)?.['merge'] === undefined : !migrates(byRow)) return { changes, backups };
  for (const c of rewrites(scope, byRow)) {
    const file = c.scope === 'project' ? project : c.scope === 'host' ? hostFile() : userFile();
    const old = existsSync(file) ? readFileSync(file) : undefined;
    const before = parsed(file, old?.toString('utf8') ?? '{}');
    let after: Doc;
    try { after = edit(structuredClone(before), c); } catch (e) { throw new Error(`${file}: ${(e as Error).message}`); }
    accepts?.(c, file, `${JSON.stringify(after, null, 2)}\n`, old, after);
    const [was, now] = [values(before), values(after)];
    for (const key of new Set([...was.keys(), ...now.keys()])) if (was.get(key)?.json !== now.get(key)?.json) changes.push(`${basename(file)}: ${key}: ${was.get(key)?.shown ?? '(not set)'} → ${now.get(key)?.shown ?? '(removed)'}`);
    if (old) backups.push(`${scope === 'project' ? file : real(file)}.bak`);
  }
  return { changes, backups };
}

// config migrate --dry-run: the plan where the loader accepts it, else what stops it; where there is nothing to rewrite, what the loader
// refuses all the same.
export function migrationPreview(scope: Migration['scope']): { changes: string[]; backups: string[]; refused: string[] } {
  const stopped = (e: unknown) => ({ changes: [], backups: [], refused: (e as Error).message.split('\n').filter((line) => line && !line.startsWith('not written: the loader refuses')) });
  // The loader's place is read from the user config, so one that is no JSON is told first.
  try { if (existsSync(userFile())) parsed(userFile(), readFileSync(userFile(), 'utf8')); } catch (e) { return stopped(e); }
  const loader = loaderPath();
  let plan: ReturnType<typeof migrationPlan>;
  try {
    plan = migrationPlan(scope, undefined, (c, file, next, old, edited) => (c.scope === 'host' ? hostAccepts(file, next) : loaderAccepts(file, next, old, { edited, scope: c.scope, repo: c.scope === 'project' ? repoHere(true) : null, removes: false })));
  } catch (e) { return stopped(e); }
  if (plan.changes.length) return { ...plan, refused: [] };
  const read = run(process.execPath, [loader, ...(scope === 'project' ? [process.cwd()] : []), '--json'], { cwd: tmpdir() });
  const refused = read.status === 0 ? [] : read.stderr.split('\n').filter(Boolean);
  if (scope === 'user' && existsSync(hostFile())) try { parseHost(readFileSync(hostFile(), 'utf8')); } catch (e) { refused.push(`${hostFile()}: ${(e as Error).message}`); }
  return { ...plan, refused };
}

// Throws where the watcher would refuse next as host.json, by its own reader. pluginFolder refuses a plugin of another version, whose
// reader may differ.
function hostAccepts(file: string, next: string) {
  pluginFolder();
  try { parseHost(next); } catch (e) { throw new Error(`not written: the loader refuses the result:\n${file}: ${(e as Error).message}`); }
}
// Throws where the plugin's loader refuses next as the config file of scope, which held old.
function loaderAccepts(file: string, next: string, old: Buffer | undefined, { edited, scope, repo, removes }: { edited: Doc; scope: SetScope; repo: string | null; removes: boolean }) {
  // The agent the result names checks it, so a change of pluginAgent needs only the new agent's install.
  const loader = loaderPath(scope === 'project' ? undefined : agentIn(edited, file));
  const check = mkdtempSync(join(tmpdir(), 'cedarloom-'));
  try {
    const candidate = join(check, 'cedarloom.json');
    writeFileSync(candidate, next);
    const named = repo ? ['--repo', repo] : [];
    // Checked with the other layers of the folder here, as the hooks read them: a project config over the user config and the local
    // section, a user config under the project config.
    const files = scope === 'project' ? ['--repository', candidate] : ['--user', candidate, ...(scope === 'user' ? [] : ['--repository', join(process.cwd(), 'cedarloom.json')])];
    const loaded = () => run(process.execPath, [loader, ...files, ...named, '--json'], { cwd: check });
    const out = loaded();
    if (out.status !== 0) {
      // A write that repairs a config already refused goes through: it takes a refusal away and adds none, or removes a key, which
      // can show the refusal of a later check.
      const refusals = (stderr: string) => stderr.replaceAll(candidate, file).split('\n').filter(Boolean);
      const now = refusals(out.stderr);
      let before: string[] = [];
      if (old) {
        writeFileSync(candidate, old);
        const was = loaded();
        if (was.status !== 0) before = refusals(was.stderr);
      }
      if (!before.some((line) => !now.includes(line)) || (!removes && now.some((line) => !before.includes(line)))) throw new Error(`not written: the loader refuses the result:\n${now.join('\n')}`);
      console.error(`warning: ${file}: still refused:\n${now.join('\n')}`);
    } else {
      // A project key this plugin version does not know is written, as a newer version's may be, and named.
      const { ignored } = JSON.parse(out.stdout) as { ignored: string[] };
      if (ignored.length) console.error(`warning: ${file}: keys this plugin version does not know, ignored: ${ignored.join(', ')}`);
    }
  } finally {
    rmSync(check, { recursive: true, force: true });
  }
}

// The repository here, as the loader finds it from origin; null without one. Where the config here is refused, it is read again
// without the user config, so the command that repairs that one still names the repository; for one that repairs the project config, from
// origin alone.
export function repoHere(repairs = false): string | null {
  const read = (env: NodeJS.ProcessEnv) => run(process.execPath, [loaderPath(), process.cwd(), '--json'], { env });
  let here = read(process.env);
  if (here.status !== 0) {
    const empty = mkdtempSync(join(tmpdir(), 'cedarloom-'));
    try {
      const alone = read({ ...process.env, XDG_CONFIG_HOME: empty });
      if (alone.status === 0) here = alone;
    } finally { rmSync(empty, { recursive: true, force: true }); }
  }
  if (here.status !== 0 && repairs) return originRepo(process.cwd()) ?? null;
  if (here.status !== 0) throw new Error(`not written: the config here is refused, fix it first:\n${here.stderr}`);
  const { repo } = JSON.parse(here.stdout) as { repo?: string | null };
  if (repo === undefined) throw new Error('the installed plugin names no repository here; update both to one version: cedarloom update');
  return repo;
}

// The change write made, for the history; none before a write.
export const lastChange = () => configChange;
