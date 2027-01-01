// What a configuration changes of a run's harness: its user config, extension agent plugins and prompt; the folders of the run that stand
// for the user's own; the flow it runs; the models its sessions start on, and whether their agents' usage has room.
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { burn, heldBy, parseUsageSamples, type Usage, usageTerms } from '@cedarloom/config/account-usage';
import { accountsMap, configHome, Refused, resolveConfig, userFolder } from '@cedarloom/config/config';
import { everyStep, type FlowStep, isAgentStep, whenUnmet } from '@cedarloom/config/flow';
import { loadChainById, loadFlowById } from '@cedarloom/flow/flows';
import type { Agent } from '@cedarloom/hosts/registry';
import type { Risk } from '@cedarloom/shared/ranks';
import { stateFolder } from '@cedarloom/shared/state';
import { type Configuration, labelOf, leavesOf, mergedSettings } from '@cedarloom/watcher/bench-lines';
import { measure, readings } from '@cedarloom/watcher/capacity';
import { type Job, live } from '@cedarloom/watcher/common';
import { emptyFolders, launched } from './grade.mts';
import type { Doc, Env } from './session.mts';
import { isObject } from '@cedarloom/shared/is-object';

type Resolved = ReturnType<typeof resolveConfig>;

const PREAMBLE = `# Task

Build the change the task below asks for, in this repository.

- Finish at a local commit on the current branch. Leave nothing uncommitted.
- There is no GitHub remote: \`origin\` is a local bare repository. Open no pull request, and call no GitHub command or API.
- Nobody answers questions. Decide each open point by the safest option and go on.

The task:`;
const NO_REVIEW = 'Skip the review and fix steps of the workflow: no reviewer reviews this change.';
const NO_RECHECK = 'Skip the recheck of the workflow\'s fix step: after a fix round, no reviewer reviews the fix diff.';
// The entries of the user's config folder a run's config folder does not link: CedarLoom's own folder, which the run replaces, and each
// forge CLI's login.
const UNLINKED = new Set(['cedarloom', 'gh', 'glab-cli', 'tea', 'forgejo-cli']);

// The harness of a run of a configuration, from the full one: the user config the run's hooks read, the extension agent plugin folders
// and the prompt. Its settings, then its review as the one reviewer, go over the user config base; each variant switches off one layer
// and keeps the rest as full has it.
export function harness({ variant, review, settings }: Pick<Configuration, 'variant' | 'review' | 'settings'>, base: Doc, plugins: string[], prompt: string): { user: Doc; plugins: string[]; prompt: string } {
  const set = settings === undefined ? base : mergedSettings(base, settings);
  const user = review === undefined ? set : { ...set, models: { ...(isObject(set['models']) ? set['models'] : {}), review: [[review]] } };
  const full = { user, plugins, prompt: `${PREAMBLE}\n\n${prompt}` };
  if (variant === 'no-plugins') return { ...full, plugins: [] };
  if (variant === 'no-rules') return { ...full, user: { ...user, features: { ...(isObject(user['features']) ? user['features'] : {}), rules: false } } };
  if (variant === 'no-review') return { ...full, prompt: `${full.prompt}\n\n${NO_REVIEW}` };
  if (variant === 'no-recheck') return { ...full, prompt: `${full.prompt}\n\n${NO_RECHECK}` };
  return full;
}

// The settings by which a run's user config differs from yours, by their paths; null for one yours has and the run's does not.
export function changedSettings(yours: Doc, run: Doc): Doc {
  const [was, is] = [new Map(leavesOf(yours)), new Map(leavesOf(run))];
  return Object.fromEntries([...new Set([...was.keys(), ...is.keys()])].toSorted().filter((path) => JSON.stringify(was.get(path)) !== JSON.stringify(is.get(path))).map((path) => [path, is.get(path) ?? null]));
}

// The settings of a run's user config by their paths, but its owners and repos sections, which do not apply in a run.
export const appliedSettings = (run: Doc): Doc => Object.fromEntries(leavesOf(run).filter(([path]) => !/^(?:owners|repos)(?:\.|$)/.test(path)));

// The run's config folder: a link to each entry of the user's config folder but cedarloom and the forge CLIs' logins, and in cedarloom the
// harness's user config with copies of the user's flows and skills (a link to nothing left out), so a run that writes one changes its own,
// and of each rules file the config names, in the folder a config reads one from (packages/config/src/settings-rules.mts rulesFolder).
export function configFolder(dir: string, env: Env, user: Doc): string {
  const folder = join(dir, 'config');
  mkdirSync(join(folder, 'cedarloom'), { recursive: true });
  let names: string[] = [];
  try { names = readdirSync(configHome(env)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  for (const name of names.filter((n) => !UNLINKED.has(n))) symlinkSync(join(configHome(env), name), join(folder, name));
  for (const name of ['flows', 'skills']) if (existsSync(join(userFolder(env), name))) cpSync(join(userFolder(env), name), join(folder, 'cedarloom', name), { recursive: true, dereference: true, filter: (from) => existsSync(from) });
  const rules = join(folder, 'cedarloom', 'rules');
  let copies = 0;
  // A section with its rules file named in the run's folder, and copied there where it exists: a missing one is the run's to report.
  const copied = (section: unknown): unknown => {
    const extra = isObject(section) && isObject(section['rules']) ? section['rules']['extra'] : undefined;
    if (typeof extra !== 'string') return section;
    const to = join(rules, `${++copies}-${basename(extra)}`);
    if (existsSync(extra)) {
      mkdirSync(rules, { recursive: true });
      copyFileSync(extra, to);
    }
    return { ...(section as Doc), rules: { extra: to } };
  };
  const own = copied(user) as Doc;
  const repos = isObject(user['repos']) ? { repos: Object.fromEntries(Object.entries(user['repos']).map(([name, section]) => [name, copied(section)])) } : {};
  writeFileSync(join(folder, 'cedarloom', 'cedarloom.json'), `${JSON.stringify({ ...own, ...repos }, null, 2)}\n`);
  return folder;
}

// The variables that name a run's own config, state, data and cache folders under dir, so no run reads or writes another's or yours. Its
// state starts with a copy of the extension store, whose approvals the run's hooks read.
export function ownFolders(dir: string, env: Env, user: Doc): Record<string, string> {
  const folders = emptyFolders(dir);
  const store = join(stateFolder(env), 'extensions');
  if (existsSync(store)) cpSync(store, join(stateFolder(folders), 'extensions'), { recursive: true, verbatimSymlinks: true });
  return { XDG_CONFIG_HOME: configFolder(dir, env, user), ...folders };
}

// fn with a configuration's user config in a config folder of its own: its environment and the config that resolves there for repo.
export function withConfig<T>(c: Configuration, repo: string, env: Env, user: Doc, fn: (env: Env, config: Resolved) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-bench-'));
  try {
    const own = { ...env, XDG_CONFIG_HOME: configFolder(dir, env, harness(c, user, [], '').user) };
    let config: Resolved;
    try { config = resolveConfig({ project: repo, repo: BENCH_REPO, env: own }); } catch (e) {
      if (e instanceof Refused) throw new Error(`${labelOf(c)}: its settings over your config: ${e.message.replaceAll(join(dir, 'config', 'cedarloom', 'cedarloom.json'), 'cedarloom.json')}`);
      throw e;
    }
    return fn(own, config);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// The repository a bench run works in by name: no owners or repos section and no forge is its.
export const BENCH_REPO = 'bench/local';

// The labels a flow run of risk has in place of a ticket's: its class, so no step triages it.
export const flowLabels = (config: Resolved, risk: Risk) => [`${config.labels.risk}:${risk}`];

// The steps of a flow that file or change tickets.
const TICKET_SCRIPTS = ['triage', 'write-ticket'], TICKET_SKILLS = ['refine', 'backlog', 'maintain'];

// The steps of c's flow and the hash of its template, as a run finds it with env in repo. Throws why a bench runs none of it: no such flow, a chain, no step that
// builds the task, or a step that files tickets in a run of one of risks.
export function flowSteps(c: Configuration, repo: string, env: Env, config: Resolved, risks: Risk[]): { steps: FlowStep[]; planHash: string } {
  const id = c.flow!, refuse = (why: string) => new Error(`${labelOf(c)}: flow ${id}: ${why}`);
  let found: ReturnType<typeof loadFlowById>;
  try {
    if (loadChainById(id, { project: null, env }) !== null) throw new Error('a flow chain starts a run per ticket its flows file, which a bench does not');
    found = loadFlowById(id, { project: repo, env });
  } catch (e) { throw refuse((e as Error).message); }
  const steps = everyStep(found.template.steps);
  const files = steps.find((s) => ((s.kind === 'script' && s.script !== undefined && TICKET_SCRIPTS.includes(s.script)) || ('skill' in s && s.skill !== undefined && TICKET_SKILLS.includes(s.skill)))
    && risks.some((risk) => !('when' in s) || s.when === undefined || whenUnmet(s.when, flowLabels(config, risk), config.labels) === null));
  if (files !== undefined) throw refuse(`its step ${files.id} files or changes tickets, which a bench does not`);
  if (!steps.some((s) => isAgentStep(s) && s.writeAccess === 'workspace' && s.role !== 'fix')) throw refuse('no step of it builds the task, so the checks have nothing to grade');
  if (c.review !== undefined && !steps.some((s) => (isAgentStep(s) || s.kind === 'merge') && s.modelRole === 'review')) throw refuse('no step of it runs on the review model role, which the configuration\'s review names');
  return { steps, planHash: found.planHash };
}

// The models c's runs start sessions of, each with the model role that names it, none for c's own and its review's: in a flow run, what
// each of steps runs on under models at each of risks.
export type Launch = { agent: Agent; model: string; role?: string };
export function launches(c: Configuration, steps: readonly FlowStep[], models: Pick<Resolved['models'], 'levels' | 'light'>, risks: Risk[]): Launch[] {
  const first = (role: string, candidates: { agent: Agent; model: string }[]): Launch[] => candidates.slice(0, 1).map(({ agent, model }) => ({ agent, model, role }));
  const { review, verify } = models.levels;
  return [...launched(c).map(({ agent, model }) => ({ agent, model })), ...steps.flatMap((s): Launch[] => {
    if (s.kind === 'fanOut') return s.targets.map(({ agent, model }) => ({ agent, model, role: s.id }));
    if (!isAgentStep(s) && s.kind !== 'merge') return [];
    if (s.agent !== undefined && s.model !== undefined) return [{ agent: s.agent, model: s.model, role: s.id }];
    if (s.modelRole === 'review') return c.review === undefined ? risks.flatMap((r) => first('review', review[r].flatMap((v) => ('command' in v ? [] : v.candidates)))) : [];
    if (s.modelRole === 'verify') return risks.flatMap((r) => first('verify', verify[r].candidates));
    return s.modelRole === 'light' ? first('light', models.light.candidates) : [];
  })];
}

// Whether the accounts have room for one more worker, by the watcher's rule (heldBy, usageTerms): why each of models has none, undefined
// where all have. The user config's usage lines hold, whatever a configuration sets. A reading serves the checks of the next minute.
const READING_MS = 60_000;
export function usageRoom(config: Resolved, env: Env, agents: Agent[], now: () => number, reading = () => measure(join(stateFolder(env), 'watcher'), agents, () => readings(accountsMap(config.accounts), () => null)).usage): (models: Launch[]) => string | undefined {
  const folder = join(stateFolder(env), 'watcher');
  const kept = (name: string) => { try { return readFileSync(join(folder, name), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; } };
  let read: { at: number; usage: Usage } | undefined;
  return (models) => {
    const at = now();
    if (read === undefined || at - read.at >= READING_MS) read = { at, usage: reading() };
    const limits = Object.fromEntries(Object.entries(JSON.parse(kept('limits.json') ?? '{}') as Record<string, string>).map(([key, until]) => [key, Date.parse(until)]));
    const { usage, paused } = heldBy(read.usage, limits, at, () => false);
    const samples = parseUsageSamples(kept('usage-samples.json'));
    const jobs = JSON.parse(kept('jobs.json') ?? '[]') as Job[];
    for (const m of models) {
      const until = Math.max(paused[m.agent] ?? 0, paused[`${m.agent}:${m.model.toLowerCase()}`] ?? 0);
      if (until > at) return `${m.agent} is at its usage limit until ${new Date(until).toISOString()}`;
      // A job that waits for its limit or was set aside runs no worker, and of the jobs of one pull request or branch the newest holds its slot.
      const held = new Map(jobs.filter((j) => !j.handled && !j.limited && !j.waitedOut).map((j) => [live(j), j.agent]));
      const working = [...held.values()].filter((a) => a === m.agent).length;
      const full = usageTerms(usage, burn(samples?.[m.agent]?.samples ?? []), m, at, config.usage.lines).terms.find((t) => t.value <= working);
      if (full !== undefined) return `no usage room for ${m.agent}: ${full.reason}`;
    }
    return undefined;
  };
}
