// The suites of the bench: their files in the user and project suite folders, their tasks from merged issues (add, remove, list, suggest,
// init), and the tasks and configurations a run picks of one.
import { createHash } from 'node:crypto';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type Agent, runs, workerOf } from '@cedarloom/hosts/registry';
import { git } from '@cedarloom/providers/session/worker';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { hosted, runner } from '@cedarloom/providers/registry';
import type { SolvedIssue } from '@cedarloom/contracts/tracker';
import { escaped } from '@cedarloom/shared/child';
import { ENTRY } from '@cedarloom/watcher/queue';
import type { Task as Logged } from '@cedarloom/shared/task-record';
import { firstTry, fold, medians, read, score, tasksFile } from '@cedarloom/watcher/tasks';
import { type Grade, GRADES, type Grades, hookSettings, originRepo, plainFile, projectFolder, resolveConfig, rowsOn } from '@cedarloom/config/config';
import { labelRisk } from '@cedarloom/config/flow';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { type Configuration, labelOf, mergedSettings, VERSION } from '@cedarloom/watcher/bench-lines';
import { CHECK, doneItems, size } from '@cedarloom/shared/issue-text';
import { sameRepo } from '@cedarloom/shared/repository';
import { configurationOf, sameConfiguration, type Suite, suiteDoc, suiteOf, type Task, userSuites, VERSION_RULE } from '@cedarloom/watcher/bench-suite';
import { gapsOf } from './grade.mts';
import type { Launch } from './harness.mts';
import { BENCH_HOSTS } from './hosts.mts';
import type { Doc, Env } from './session.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The suite of bench run --compare version: after each configuration whose host loads a plugin folder, the same one pinned to version.
export function compared(suite: Suite, version: string): Suite {
  if (!VERSION.test(version)) throw new Error(`--compare: the version ${VERSION_RULE}`);
  // A flow run runs the installed plugin's flow runner, so it takes no version.
  const configurations = suite.configurations.flatMap((c) => (BENCH_HOSTS[c.agent].pluginFolders && c.flow === undefined ? [c, { ...c, version }] : [c]));
  const twice = configurations.find((c, i) => configurations.findIndex((o) => sameConfiguration(o, c)) !== i);
  if (twice !== undefined) throw new Error(`--compare ${version}: ${labelOf(twice)} is named twice`);
  return { ...suite, configurations };
}

// What bench run picks over its suite: tasks by their title (an owner/repo#n one ignoring case), configurations as
// agent:model[:effort], or whole as JSON, in place of the suite's, a grade whose model and effort each agent of the suite's configurations takes, and
// efforts, each configuration in each one its agent takes.
// mode: replay runs each configuration as one worker session, flow as a flow run of flow, else of its own, else of builtin/implement-review;
// none keeps the suite's. review: each configuration's reviewer, as agent:model[:effort]. set: settings each configuration takes over its
// own, each <key>=<JSON>.
type Picks = { review?: string | undefined; set?: string[] | undefined; tasks?: string[] | undefined; configs?: string[] | undefined; grade?: string | undefined; efforts?: string[] | undefined; mode?: string | undefined; flow?: string | undefined };
// The suite of a bench run with picks applied, each configuration checked as a suite file's is; throws naming what it refuses.
export function withPicks(suite: Suite, { tasks, configs, grade, efforts, mode, flow, review, set }: Picks, grades: Grades): Suite {
  if (configs?.length && grade !== undefined) throw new Error('--config and --grade each name the configurations: give one of them');
  // An owner/repo#n names its task ignoring case, as GitHub names do.
  const names = (task: Task, t: string) => task.title === t || (ENTRY.test(t) && task.title.toLowerCase() === t.toLowerCase());
  const unknown = (tasks ?? []).filter((t) => !suite.tasks.some((task) => names(task, t)));
  if (unknown.length) throw new Error(`${suite.name}: no task ${unknown.map((t) => escaped(t)).join(', ')}`);
  const chosen = tasks?.length ? suite.tasks.filter((task) => tasks.some((t) => names(task, t))) : suite.tasks;
  // A full configuration of agent, model and effort, checked as the worker takes them.
  const checked = (agent: string, model: string, eff: string | undefined, given: string): Configuration => {
    try { workerOf({ agent, model, effort: eff }); } catch (e) { throw new Error(`${(e as Error).message.replace(/^usage: /, '')} (${escaped(given)})`); }
    return { agent: agent as Agent, model, ...(eff === undefined ? {} : { effort: eff }), variant: 'full' };
  };
  let configurations: Configuration[];
  if (configs?.length) {
    configurations = configs.map((line) => {
      if (line.startsWith('{')) {
        let given: unknown;
        try { given = JSON.parse(line); } catch (e) { throw new Error(`--config: ${(e as Error).message} (${escaped(line)})`); }
        try { return configurationOf(given); } catch (e) { throw new Error(`--config ${escaped(line)}${(e as Error).message}`); }
      }
      const [agent = '', model = '', own, ...rest] = line.split(':');
      if (!model || own === '' || rest.length) throw new Error(`--config takes agent:model[:effort] or a configuration as JSON, not ${escaped(line)}`);
      return checked(agent, model, own, line);
    });
  } else if (grade !== undefined) {
    if (!(GRADES as readonly string[]).includes(grade)) throw new Error(`--grade takes ${GRADES.join(', ')}, not ${escaped(grade)}`);
    const agents = [...new Set(suite.configurations.map((c) => c.agent))];
    configurations = agents.flatMap((agent) => {
      const { unread } = BENCH_HOSTS[agent];
      if (unread !== undefined) throw new Error(`--grade ${grade}: ${agent}: ${unread}`);
      // Only an unread agent takes open models, so no route is looked up.
      const rows = rowsOn(grades, agent, grade as Grade, () => ({}));
      if (!rows.length) throw new Error(`--grade ${grade}: the config names no ${grade} model for ${agent}`);
      return rows.map((row) => checked(agent, row.model, row.effort, `--grade ${grade}`));
    });
  } else configurations = suite.configurations;
  // --effort runs each configuration in each listed effort its agent takes (Antigravity's model name holds its own); an effort no
  // configuration takes refuses.
  if (efforts?.length) {
    const takes = (c: Configuration, effort: string) => { try { workerOf({ agent: c.agent, model: c.model, effort }); return true; } catch { return false; } };
    for (const effort of efforts) if (!configurations.some((c) => takes(c, effort))) checked(configurations[0]!.agent, configurations[0]!.model, effort, `--effort ${effort}`);
    configurations = configurations.flatMap((c) => {
      const own = efforts.filter((effort) => takes(c, effort));
      return own.length ? own.map((effort) => ({ ...c, effort })) : [c];
    });
  }
  if (mode !== undefined && !MODES.includes(mode)) throw new Error(`--mode takes ${MODES.join(' or ')}, not ${escaped(mode)}`);
  if (flow !== undefined && mode !== 'flow') throw new Error('--flow names the template of --mode flow');
  if (mode === 'replay') configurations = configurations.map((c) => { const replay = { ...c }; delete replay.flow; return replay; });
  if (mode === 'flow') configurations = configurations.map((c) => ({ ...c, flow: flow ?? c.flow ?? 'builtin/implement-review' }));
  if (review !== undefined) {
    const [agent = '', model = '', effort, ...rest] = review.split(':');
    if (!model || effort === '' || rest.length) throw new Error(`--review takes agent:model[:effort], not ${escaped(review)}`);
    configurations = configurations.map((c) => ({ ...c, review: { agent: agent as Agent, model, ...(effort === undefined ? {} : { effort }) } }));
  }
  if (set?.length) {
    const settings = set.map(settingOf).reduce(mergedSettings);
    configurations = configurations.map((c) => ({ ...c, settings: mergedSettings(c.settings ?? {}, settings) }));
  }
  configurations = configurations.map((c) => { try { return configurationOf(c); } catch (e) { throw new Error(`${labelOf(c)}${(e as Error).message}`); } });
  const once = configurations.filter((c, i) => configurations.findIndex((o) => sameConfiguration(o, c)) === i);
  return { ...suite, tasks: chosen, configurations: once };
}

const MODES = ['replay', 'flow'];

// The setting a --set names, <key>=<JSON>, as the partial user config that sets it.
function settingOf(given: string): Doc {
  const at = given.indexOf('='), path = given.slice(0, at).split('.');
  let value: unknown;
  try { value = JSON.parse(given.slice(at + 1)); } catch { value = undefined; }
  if (at < 1 || path.includes('') || value === undefined) throw new Error(`--set takes <key>=<JSON>, as flow.gates.fixRounds=1, not ${escaped(given)}`);
  return path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value) as Doc;
}

// Refuses c where one of models, those its runs start sessions of (launches), is on an agent whose tokens the bench cannot read.
export function refuseUnread(c: Configuration, models: Launch[]) {
  for (const { agent, role } of models) {
    const { unread } = BENCH_HOSTS[agent];
    if (unread !== undefined) throw new Error(`${labelOf(c)}: ${role === undefined ? '' : `the ${role} model role runs on ${agent}: `}${unread}`);
  }
}

// A task's split: heldout for one task in three, chosen by the hash of its title in lower case, else dev. bench add tags each task
// with its split; a task without the tag is in dev.
export const splitOf = (title: string): 'dev' | 'heldout' => (parseInt(createHash('sha256').update(title.toLowerCase()).digest('hex').slice(0, 8), 16) % 3 === 0 ? 'heldout' : 'dev');
// A task's risk class: its risk:<class> tag, else its suite's risk, else unknown.
export const riskOf = (task: Pick<Task, 'tags'>, suite?: Pick<Suite, 'risk'>): Risk | 'unknown' => RISKS.find((r) => task.tags.includes(`risk:${r}`)) ?? suite?.risk ?? 'unknown';
// The value of task's tag of key, as S of size:S; undefined without one.
export const tagged = (task: Pick<Task, 'tags'>, key: string): string | undefined => task.tags.find((g) => g.startsWith(`${key}:`))?.slice(key.length + 1) || undefined;
// The suite with only the tasks of risk class.
export const ofRisk = (suite: Suite, risk: Risk): Suite => ({ ...suite, tasks: suite.tasks.filter((t) => riskOf(t, suite) === risk) });

// A suite folder holds one file per suite, <name>.json: the user's in the user config folder, a project's in .cedarloom/bench of its
// repository (projectFolder). A project suite replaces the user's of the same name.
export type Scope = 'user' | 'project';
export const SCOPES: Scope[] = ['user', 'project'];
function suiteFolder(scope: Scope, env: Env): string {
  if (scope === 'user') return userSuites(env);
  let top: string;
  try { top = git(process.cwd(), 'rev-parse', '--show-toplevel'); } catch { throw new Error('the project suite folder: the current folder is in no git repository'); }
  return projectFolder(top, 'bench');
}

// Whether a suite folder holds a suite named name.
export const hasSuite = (name: string): boolean => SCOPES.some((scope) => plainFile(join(suiteFolder(scope, process.env), `${name}.json`)) !== null);

// The file of the suite named name: the project's, else the user's.
export function namedSuite(name: string, env: Env = process.env): string {
  const files = SCOPES.toReversed().map((scope) => join(suiteFolder(scope, env), `${name}.json`));
  const file = files.find((f) => plainFile(f) !== null);
  if (!file) throw new Error(`no suite ${name}: neither ${files.join(' nor ')} exists${name === 'default' ? '; cedarloom bench init writes your default suite' : ''}`);
  return file;
}

// Writes doc to file once suiteOf accepts it, through a temporary file and a rename (with fresh, a link, whose temporary file is in a new
// folder beside file). A write never follows a link a repository placed at a name it can predict.
function writeSuite(file: string, doc: Doc, scope: Scope, fresh = false) {
  suiteOf(doc, file);
  // A user suite's folder, and the user config folder above it where missing, is its owner's alone, as the user config's is.
  mkdirSync(dirname(file), { recursive: true, ...(scope === 'user' ? { mode: 0o700 } : {}) });
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  if (!fresh) { writeFileAtomic(file, text, { mode: 0o644 }); return; }
  // fresh: a link to it, which fails on a file there, so no suite written meanwhile is replaced.
  const folder = mkdtempSync(`${file}.`);
  try {
    const temporary = join(folder, 'new.json');
    writeFileSync(temporary, text, { flag: 'wx' });
    linkSync(temporary, file);
  } finally { rmSync(folder, { recursive: true, force: true }); }
}

// The pull request files bench add reads, at most: the provider gives 100 to a page.
const FILES = 100;
// A test file: one in a test, tests, __tests__, spec or specs folder, test_*, or *.test.*, *.spec.*, *_test.* and the like.
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|specs?)\/|(?:^|\/)test_[^/]*$|[._-](?:test|spec)\.[^/]+$/i;
// A conventional title's type: feat in feat(cli)!: ...
const KIND = /^(\w+)(?:\([^)\n]*\))?!?:/;

function installs(checks: string[], commit: string): string[] {
  const browsers = checks.filter((c) => /\b(?:playwright|e2e)\b/i.test(c));
  if (!browsers.length && !checks.some((c) => /\b(?:pnpm|npm|npx)\b/.test(c))) return [];
  // shortcut: a commit this clone lacks gives no install; the screen then refuses the task for the checks that fail without one.
  let locks: string[];
  try { locks = git(process.cwd(), 'ls-tree', '--full-tree', '--name-only', commit, '--', 'pnpm-lock.yaml', 'package-lock.json').split('\n'); } catch { return []; }
  const pnpm = locks.includes('pnpm-lock.yaml');
  if (!pnpm && !locks.includes('package-lock.json')) return [];
  const commands = new Set([pnpm ? 'pnpm install --frozen-lockfile' : 'npm ci']);
  for (const command of browsers) {
    const dir = /(?:--dir[ =]|-C |cd )([\w./-]+)/.exec(command)?.[1];
    const prefix = dir ? `cd ${dir} && ` : '';
    commands.add(`${prefix}${pnpm ? 'pnpm exec' : 'npx --no-install'} playwright install`);
  }
  return [...commands];
}

// The languages of a change by file extension; any other file tells none.
export const LANGUAGES: Record<string, string> = { ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', py: 'python', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', swift: 'swift', rb: 'ruby', php: 'php', cs: 'csharp', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', sh: 'shell' };
// The language most of paths are in, the first on a tie; undefined where none tells one.
function languageOf(paths: string[]): string | undefined {
  const files = Map.groupBy(paths.flatMap((p) => LANGUAGES[/\.(\w+)$/.exec(p)?.[1]?.toLowerCase() ?? ''] ?? []), (l) => l);
  return [...files].toSorted(([, a], [, b]) => b.length - a.length)[0]?.[0];
}

// The bench task of issue ref: its body the prompt, the Check: commands of its Done when items the success criteria, the base
// commit of the newest merged pull request of its repository that closes it the start, its merge commit the merge, the test files it
// added or changed the reference paths, and as tags its kind (the conventional type of its title, else of that pull request's), its
// Size, the language most of its pull request's files are in, its risk class (its risk label's, under prefix) and its split. Throws each reason it cannot be one.
function taskOf(ref: string, issue: SolvedIssue, prefix: string): Task {
  const body = issue.body.replace(/\r\n?/g, '\n').trim();
  const checks = doneItems(body).flatMap((item) => [...item.matchAll(new RegExp(CHECK.source, 'g'))].map((m) => m[1]!));
  const repo = ref.split('#')[0]!.toLowerCase();
  const pr = issue.closedBy.filter((p) => p.merged && p.mergeCommit !== null && p.baseRepository?.toLowerCase() === repo).toSorted((a, b) => (a.mergedAt ?? '').localeCompare(b.mergedAt ?? '')).at(-1);
  const risk = labelRisk(issue.labels, [prefix]);
  const reasons = [...(checks.length ? [] : ['its Done when items hold no Check: command']), ...(risk === null ? [`it has no ${prefix}:<class> label`] : []), ...(pr ? [] : ['no merged pull request closes it']), ...(pr && pr.changedFiles > FILES ? [`its pull request changes ${pr.changedFiles} files, more than the ${FILES} bench add reads`] : [])];
  if (!pr || reasons.length) throw new Error(`${ref} is no bench task: ${reasons.join(', and ')}`);
  const kind = KIND.exec(issue.title)?.[1] ?? KIND.exec(pr.title)?.[1];
  const sized = size(body), language = languageOf(pr.files.map((f) => f.path));
  const commands = installs(checks, pr.baseRefOid);
  return { title: ref, heading: issue.title, repo: ref.split('#')[0]!, prompt: body, ...(commands.length ? { install: commands } : {}), successCriteria: checks, startingRepoRefs: [pr.baseRefOid], mergeRef: pr.mergeCommit!, referencePaths: pr.files.filter((f) => !f.deleted && TEST_FILE.test(f.path)).map((f) => f.path), tags: [...(kind ? [`kind:${kind.toLowerCase()}`] : []), ...(sized ? [`size:${sized}`] : []), ...(language ? [`language:${language}`] : []), `risk:${risk}`, `split:${splitOf(ref)}`] };
}

// The issues of repo by number that the issue provider returns (not deleted, transferred or a pull request), and repo's canonical name.
function issuesOf(repo: string, numbers: number[]): { name: string; found: Map<number, SolvedIssue>; prefix: string } {
  const { providers, labels } = resolveConfig({ project: null, repo, skipProject: true });
  const { repo: name, issues: found } = hosted(providers, runner({ maxBuffer: 2 ** 30 })).issues.solved(repo, numbers);
  return { name, found, prefix: labels.risk };
}

// The configurations of a new suite, in the full harness: on each agent the bench reads that runs a worker in workerPermissionMode, the build role's
// first candidate there without a size (models.build.medium), in the role's order.
function buildConfigurations(env: Env): Configuration[] {
  const config = resolveConfig({ env });
  const candidates = config.models.levels.build.medium.candidates.filter((m) => BENCH_HOSTS[m.agent].unread === undefined && runs(m.agent, config.workerPermissionMode));
  if (!candidates.length) throw new Error(`the build role names no candidate whose tokens the bench reads and whose agent runs a worker in workerPermissionMode ${config.workerPermissionMode}: write the suite file by hand, with a model of another agent`);
  return candidates.filter((m, i) => candidates.findIndex((o) => o.agent === m.agent) === i).map((m) => ({ agent: m.agent, model: m.model, ...(m.effort === undefined ? {} : { effort: m.effort }), variant: 'full' }));
}

const sameTitle = (t: unknown, ref: string) => isObject(t) && String(t['title']).toLowerCase() === ref.toLowerCase();

// Adds the task of issue ref to the suite; a new suite gets the build configuration. A suite holds one repository's tasks: bench run
// starts each at a commit of the repository it runs in. dryRun writes nothing. Returns what it did, or with json the suite file, the
// task and the reason bench suggest gives it (null for a task the watcher's task log holds no merge of).
export function addTask(ref: string, suite: string, scope: Scope, { dryRun, json }: { dryRun: boolean; json: boolean }, env: Env = process.env): string {
  const [repo = '', n = ''] = ref.split('#');
  const { name, found, prefix } = issuesOf(repo, [Number(n)]);
  const issue = found.get(Number(n));
  if (!issue) throw new Error(`${ref}: GitHub returns no such issue`);
  const task = taskOf(`${name}#${n}`, issue, prefix);
  const gaps = gapsOf(task, env);
  if (gaps.length) throw new Error(`${task.title} is no bench task: its prompt does not state what its reference tests check: ${gaps.map((g) => escaped(g)).join('; ')}; state each in the issue, then add it again`);
  const file = join(suiteFolder(scope, env), `${suite}.json`);
  const doc = suiteDoc(file) ?? { schemaVersion: 1, name: suite, configurations: buildConfigurations(env), tasks: [] };
  const tasks = doc['tasks'] as unknown[];
  if (tasks.some((t) => sameTitle(t, task.title))) throw new Error(`${file}: ${task.title} is in the suite already`);
  const other = tasks.find((t) => isObject(t) && String(t['title']).split('#')[0]!.toLowerCase() !== name.toLowerCase());
  if (other) throw new Error(`${file}: the suite holds tasks of ${escaped(String((other as Doc)['title']).split('#')[0]!)}, not ${name}; add ${task.title} to another suite`);
  if (!dryRun) writeSuite(file, { ...doc, tasks: [...tasks, task] }, scope);
  if (json) return JSON.stringify({ file, task, reason: mergedTasks().get(task.title.toLowerCase())?.why ?? null }, null, 2);
  return [`${dryRun ? 'would add' : 'added'} ${task.title} to ${file}, starting at ${task.startingRepoRefs[0]}, merged at ${task.mergeRef}, graded by ${escaped(task.referencePaths!.join(' ')) || 'no test file of its pull request'}, tags ${escaped(task.tags.join(' ')) || 'none'}; bench run runs its checks as shell commands:`, ...[...task.install ?? [], ...task.successCriteria].map((c) => `  ${escaped(c)}`)].join('\n');
}

// Takes the task of issue ref out of the suite. A suite keeps one task at least: it refuses the last one.
export function removeTask(ref: string, suite: string, scope: Scope, env: Env = process.env): string {
  const file = join(suiteFolder(scope, env), `${suite}.json`);
  const doc = suiteDoc(file);
  if (doc === null) throw new Error(`${file}: no such suite`);
  const tasks = doc['tasks'] as unknown[];
  const left = tasks.filter((t) => !sameTitle(t, ref));
  if (left.length === tasks.length) throw new Error(`${file}: the suite holds no task ${ref}`);
  if (!left.length) throw new Error(`${file}: ${ref} is the suite's last task; delete the suite file to remove it`);
  writeSuite(file, { ...doc, tasks: left }, scope);
  return `removed ${ref} from ${file}`;
}

// Each suite file of the user and project suite folders, with its suite, or with why suiteOf refuses it.
type Listed = { scope: Scope; file: string; suite: Suite } | { scope: Scope; file: string; error: string };
export function suites(env: Env = process.env): Listed[] {
  return SCOPES.flatMap((scope) => {
    let folder: string, names: string[];
    try { folder = suiteFolder(scope, env); } catch { return []; }
    try { names = readdirSync(folder).filter((f) => f.endsWith('.json')).sort(); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
    return names.map((f) => {
      const file = join(folder, f);
      try { return { scope, file, suite: suiteOf(suiteDoc(file), file) }; } catch (e) { return { scope, file, error: (e as Error).message }; }
    });
  });
}

// Each suite with its tasks, their repo (unknown without one) and tags; a suite file suiteOf refuses is named with why.
export function listSuites(env: Env = process.env): { lines: string[]; refused: number } {
  const listed = suites(env);
  const lines = listed.flatMap((l) => ('error' in l
    ? [`${l.scope} ${escaped(l.file)}: refused: ${escaped(l.error)}`]
    : [`${l.scope} ${escaped(l.suite.name)} (${escaped(l.file)}): ${l.suite.tasks.length} tasks`, ...l.suite.tasks.map((t) => `  ${escaped(t.title)}  ${t.repo ?? 'unknown'}${t.tags.length ? `  ${escaped(t.tags.join(' '))}` : ''}`)]));
  return { lines: lines.length ? lines : [`no suites in ${SCOPES.flatMap((s) => { try { return [suiteFolder(s, env)]; } catch { return []; } }).join(' or ')}`], refused: listed.filter((l) => 'error' in l).length };
}

// The merged tasks with an issue of the watcher's task log, by owner/repo#n in lower case: whether each merged on the first try, its
// task score (as cedarloom tasks and kaizen give it), when it merged and why bench suggest ranks it where it does.
type Merged = { repo: string; issue: number; first: boolean; score: number; end: string; why: string; ran: Configuration | null };

// The setup a task was built in, by its record: the agent, model, effort and flow of its first build job that names a model of an
// agent the bench reads; null without one.
function ranOf({ jobs }: Logged): Configuration | null {
  for (const { kind, agent, model, effort, flow } of jobs) {
    if (kind !== 'build' || agent === null || model === null || !Object.hasOwn(BENCH_HOSTS, agent) || BENCH_HOSTS[agent as Configuration['agent']].unread !== undefined) continue;
    return { agent: agent as Configuration['agent'], model, ...(effort === null ? {} : { effort }), variant: 'full', ...(flow === null || flow === 'builtin/implement' ? {} : { flow }) };
  }
  return null;
}

// The recorded setup of each merged task, by its owner/repo#n in lower case.
export const recordedSetups = (): Map<string, Configuration | null> => new Map([...mergedTasks()].map(([ref, { ran }]) => [ref, ran]));
function mergedTasks(): Map<string, Merged> {
  const all = fold(read(tasksFile()));
  const kinds = medians(all);
  const { scores } = hookSettings().features;
  const found = new Map<string, Merged>();
  for (const t of all.toSorted((a, b) => (a.end ?? '').localeCompare(b.end ?? ''))) {
    if (t.outcome !== 'merged' || !Number.isSafeInteger(t.issue) || t.issue! < 1 || !REPO_NAME.test(t.repo)) continue;
    const first = firstTry(t), s = score(t, kinds, scores)!;
    found.set(`${t.repo.toLowerCase()}#${t.issue}`, { repo: t.repo, issue: t.issue!, first, score: s, end: t.end!, why: `${first ? 'first try' : 'several tries'}, score ${s}, merged ${t.end!.slice(0, 10)}`, ran: ranOf(t) });
  }
  return found;
}

// A title as it reads: without its conventional prefix, in lower case, its punctuation and spacing as one space.
const reading = (title: string) => title.replace(KIND, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tagOf = (task: Task, key: string) => tagged(task, key) ?? '-';
type Suggestion = Merged & { task: Task; title: string };

// The groups (by index) that cover every kind and size with the fewest groups, else the n that cover the most kinds and sizes; groups
// holds each group's kind and size, in rank order, and the earlier group wins a tie. A group joins a kind and a size, so this is an
// edge cover: a maximum matching of kinds to sizes (Kuhn's augmenting paths, each kind trying its groups in order) gives groups that
// cover two each, and each group after them, the first that holds a kind or size left, covers one. That covers the most n groups can,
// and every kind and size with kinds plus sizes minus the matching's size, the fewest (Gallai). A brute force over the subsets took 25
// seconds on 36 groups, 12 kinds by 3 sizes; this takes a millisecond.
function cover(groups: [string, string][], n: number): number[] {
  const bySize = new Map<string, number>();
  const match = (kind: string, seen: Set<string>): boolean => {
    for (const [i, [k, size]] of groups.entries()) {
      if (k !== kind || seen.has(size)) continue;
      seen.add(size);
      const other = bySize.get(size);
      if (other === undefined || match(groups[other]![0], seen)) { bySize.set(size, i); return true; }
    }
    return false;
  };
  for (const kind of new Set(groups.map(([k]) => k))) match(kind, new Set());
  const chosen = [...bySize.values()].sort((a, b) => a - b).slice(0, n);
  const covered = new Set(chosen.flatMap((i) => groups[i]!));
  for (const [i, group] of groups.entries()) {
    if (chosen.length >= n) break;
    if (group.some((t) => !covered.has(t))) { chosen.push(i); for (const t of group) covered.add(t); }
  }
  return chosen;
}

// pick of ranked, kinds and sizes in proportion, each in rank order within its kind and size (its group). First one task of each group
// cover() gives, so each kind and each size gets one while pick allows, then the first task of each risk class these leave out; then
// each next pick goes to the group with the smallest share picked so far, a tie to the larger one.
function picked(ranked: Suggestion[], pick: number): Suggestion[] {
  const strata = [...Map.groupBy(ranked, (s) => JSON.stringify([tagOf(s.task, 'kind'), tagOf(s.task, 'size')])).values()];
  const chosen = new Set(cover(strata.map((s) => [`kind:${tagOf(s[0]!.task, 'kind')}`, `size:${tagOf(s[0]!.task, 'size')}`] as [string, string]), pick).map((i) => strata[i]![0]!));
  for (const risk of new Set(ranked.map((s) => riskOf(s.task)))) if (chosen.size < pick && ![...chosen].some((s) => riskOf(s.task) === risk)) chosen.add(ranked.find((s) => riskOf(s.task) === risk)!);
  const sizes = strata.map((s) => s.length), taken = strata.map((s) => s.filter((one) => chosen.has(one)).length);
  for (let n = Math.min(pick, ranked.length) - taken.reduce((a, b) => a + b, 0); n > 0; n--) {
    const open = sizes.flatMap((size, i) => (taken[i]! < size ? [i] : []));
    // The shares taken / size of i and j, multiplied out so no float rounding decides.
    const best = open.reduce((j, i) => {
      const order = taken[i]! * sizes[j]! - taken[j]! * sizes[i]!;
      return order < 0 || (order === 0 && sizes[i]! > sizes[j]!) ? i : j;
    });
    taken[best]!++;
  }
  // Those chosen above first, then the next in rank order.
  return strata.flatMap((s, i) => s.toSorted((a, b) => Number(chosen.has(b)) - Number(chosen.has(a))).slice(0, taken[i]));
}

// The merged tasks of repo in the watcher's task log that bench add would take, its prompt check apart (bench screen runs it), but none a suite holds and one of the titles that
// read alike: several tries first, then the lowest task score, then the newest; with pick, a representative set of pick of them, which holds each risk class where pick allows. Sorted
// by kind and size, each in that order. It reads their issues from GitHub, 50 to a call, and writes nothing.
export function suggest(repo: string, pick?: number, env: Env = process.env): Suggestion[] {
  const held = new Set(suites(env).flatMap((l) => ('suite' in l ? l.suite.tasks.map((t) => t.title.toLowerCase()) : [])));
  const log = [...mergedTasks().values()].filter((m) => sameRepo(m.repo, repo) && !held.has(`${repo.toLowerCase()}#${m.issue}`));
  if (!log.length) return [];
  const { name, found, prefix } = issuesOf(repo, log.map((m) => m.issue));
  const ranked = log.flatMap((m) => {
    const issue = found.get(m.issue);
    try { return issue ? [{ ...m, task: taskOf(`${name}#${m.issue}`, issue, prefix), title: issue.title }] : []; } catch { return []; }
  }).toSorted((a, b) => Number(a.first) - Number(b.first) || a.score - b.score || b.end.localeCompare(a.end));
  const seen = new Set<string>();
  const distinct = ranked.filter((s) => !seen.has(reading(s.title)) && seen.add(reading(s.title)));
  const set = pick === undefined ? distinct : picked(distinct, pick);
  const key = (s: Suggestion) => `${tagOf(s.task, 'kind')}\0${tagOf(s.task, 'size')}`;
  return set.toSorted((a, b) => key(a).localeCompare(key(b)) || set.indexOf(a) - set.indexOf(b));
}

// The suggestions as bench suggest --json gives them.
export const suggestions = (rows: Suggestion[]) => rows.map((s) => ({ task: s.task.title, title: s.title, kind: tagged(s.task, 'kind') ?? null, size: tagged(s.task, 'size') ?? null, risk: tagged(s.task, 'risk') ?? null, reason: s.why, ran: s.ran }));

// The suggestions as a table: kind, size, task, why and the issue's title.
export function suggestLines(rows: Suggestion[], repo: string): string[] {
  if (!rows.length) return [`no merged task of ${repo} in the task log has a Check: command and a merged pull request, and no suite holds it`];
  const table = [['KIND', 'SIZE', 'TASK', 'WHY', 'TITLE'], ...rows.map((s) => [escaped(tagOf(s.task, 'kind')), escaped(tagOf(s.task, 'size')), s.task.title, s.why, escaped(s.title)])];
  const widths = table[0]!.map((_, i) => Math.max(...table.map((r) => r[i]!.length)));
  return table.map((r) => r.map((v, i) => v.padEnd(widths[i]!)).join('  ').trimEnd());
}

// The clone the current folder is in and the owner/repo of its origin.
export function clone(): { top: string; repo: string } {
  let top: string;
  try { top = git(process.cwd(), 'rev-parse', '--show-toplevel'); } catch { throw new Error('the current folder is in no git repository'); }
  const repo = originRepo(top);
  if (repo === undefined) throw new Error(`${top} has no GitHub repository as its origin`);
  return { top, repo };
}

// What bench run plans for suite: its tasks times its configurations times k runs, each capped, and its budget.
export const plan = (suite: Suite, k: number, maxTokens: number | null, each = `${k} runs each`, runs = suite.tasks.length * suite.configurations.length * k) => `${suite.name}: ${suite.tasks.length} tasks in ${suite.configurations.length} configurations, ${each}: ${runs} runs, each capped at ${suite.tokenCap} tokens${maxTokens === null ? '' : `, no run started past ${maxTokens} tokens in all`}`;
export const BENCH_OFF = 'features.bench is off: the bench spends this machine\'s usage. Turn it on in the user or local config: cedarloom config set features.bench true';
// The tasks bench init picks.
const INIT_TASKS = 12;

// Writes the user's default suite of the clone's repository: the tasks bench suggest --pick INIT_TASKS picks, in the build role's
// configurations (buildConfigurations). It refuses to replace one, and never turns features.bench on. Returns what it did and what bench run plans.
export function init(env: Env = process.env): string[] {
  const { top, repo } = clone();
  const file = join(suiteFolder('user', env), 'default.json');
  if (plainFile(file) !== null) throw new Error(`${file}: your default suite exists already; bench add adds a task to it`);
  const { features, bench } = resolveConfig({ project: top, env });
  // The repository's default suite is the one bench run runs without a suite, while default is the first of bench.suites.
  const theirs = join(suiteFolder('project', env), 'default.json');
  const shadowed = bench.suites[0] === 'default' && plainFile(theirs) !== null;
  const configurations = buildConfigurations(env);
  const tasks = suggest(repo, INIT_TASKS, env).map((s) => s.task);
  if (!tasks.length) throw new Error(`no merged task of ${repo} in the task log is one bench add would take: bench init writes no suite`);
  const doc = { schemaVersion: 1, name: 'default', configurations, tasks };
  writeSuite(file, doc, 'user', true);
  return [
    `wrote ${file} with ${tasks.length} tasks of ${repo}; bench run runs their checks as shell commands:`,
    ...tasks.flatMap((t) => [`  ${t.title}`, ...[...t.install ?? [], ...t.successCriteria].map((c) => `    ${escaped(c)}`)]),
    plan(suiteOf(doc, file), bench.k, bench.maxTokens),
    ...(shadowed ? [`bench run without a suite runs this repository's default suite, ${theirs}, before yours: run yours with bench run ${file}`] : []),
    ...(features.bench ? [] : [BENCH_OFF]),
  ];
}
