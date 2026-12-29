// The config as a hook reads it: a refused file is left out, never an error. hookConfig (hook-config.mts) and the away hook load this
// module, not config.mts, whose schema, model picks and hook output they do not need.
import { type Agent, DEFAULT_AGENT } from '@cedarloom/hosts/agents';
import { modeOf } from '@cedarloom/shared/order';
import { type Answer, type Autonomy, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import type { GuardRules, GuardTool, OwnRule } from './guard-rules.mts';
import { originOnce } from './origin.mts';
import { type Resolved, resolveConfig } from './resolve.mts';
import { type ActionScope, GUARDED, type Guarded, levelOf, MATCH_FIELDS, SCOPED, type Scoped } from './action-rows.mts';
import { inScope, type Thing } from './settings-actions.mts';
import { approvingApp } from './settings-session.mts';
import { featureDefaults, type Features, type OwnerLabels, ownersOf, settingPath } from './settings-guard.mts';
import { type Monitor, monitorDefaults } from './settings-monitor.mts';
import { type Env, type FileLayer, type Layer, Refused } from './values.mts';

export { originRepo, runGit, usageRepo } from './origin.mts';
export { LOCAL_HEADING, localRules, ORGANIZATION_HEADING, organizationRules } from './settings-rules.mts';

type Warning = { shown: string; layer: FileLayer };
// A warning's file text, cut short: a project config is the repository's text, so only the user sees it, never the model.
export const cut = (text: string) => (text.length > 300 ? `${text.slice(0, 300)}...` : text);

// The config of project for a hook: a refused user config or project config does not fail a session, it is left out with a
// warning and the other layers apply.
export function leftOut(project: string, env: Env = process.env, lock?: string): { result: Resolved; warnings: Warning[] } {
  const origin = originOnce(project);
  const skip = { skipUser: false, skipProject: false };
  const warnings: Warning[] = [];
  for (;;) {
    try {
      return { result: resolveConfig({ project, env, origin, lock, ...skip }), warnings };
    } catch (error) {
      const key = error instanceof Refused && error.file ? (error.file === 'user' ? 'skipUser' : 'skipProject') : undefined;
      if (!key || skip[key]) throw error;
      skip[key] = true;
      // The first error (cut).
      const first = ((error as Refused).message.split('\n')[0] ?? '').trim();
      warnings.push({ shown: `CedarLoom config: left out ${cut(first)}. Fix that file; the other config layers apply.`, layer: (error as Refused).file as FileLayer });
    }
  }
}

// The removalOk label name for repo alone (user and local layers, never project config), in lower case, or null if the user config is refused.
export function removalOkFor(repo: string, env: Env = process.env): string | null {
  try {
    return resolveConfig({ project: '.', repo, skipProject: true, env }).labels.removalOk.toLowerCase();
  } catch {
    return null;
  }
}

// Where a file is left out, what it tightens is unknown, so every action asks.
const NOTHING_PASSES: Pick<Resolved, 'passes' | 'scopes' | 'readyAt' | 'actionLayers'> = {
  passes: Object.fromEntries(GUARDED.map((a) => [a, false])) as Record<Guarded, boolean>,
  readyAt: Object.fromEntries(RISKS.map((r) => [r, 'ask'])) as Record<Risk, Answer>,
  scopes: Object.fromEntries(SCOPED.map((a): [Scoped, ActionScope] => [a, { allow: [], block: [] }])) as Record<Scoped, ActionScope>,
  actionLayers: Object.fromEntries([...GUARDED, 'ready'].map((a) => [a, 'default'])) as Resolved['actionLayers'],
};
// The user config's agents, the features, the monitor's switches, mode, dispatchWorkflows, whether each guarded action passes (passes) and the owner's labels a hook
// in project reads before anything else. A refused file is left out, as for the SessionStart hook, which warns of it; a config that
// cannot be resolved at all gives the defaults, no workflow, no passed action and the error. owners is null where the user config is
// left out or not read, as its names are then unknown: the guard counts every label as the owner's. rules: what is set of the guard rules;
// where a file is left out, only what the locked settings say, as what that file tightens is unknown. own: the own rules of every file that loads; tools: its MCP tools, but
// that one only reads from the locked settings alone where a file is left out. lock: the locked settings file, this machine's by default. actionLayers:
// the layer that decides each guarded action and ready. leftOut: what the user reads of each file left out.
export function hookSettings(project = '.', env: Env = process.env, lock?: string): { agents: Agent[]; features: Features; monitor: Monitor; mode: string; dispatchWorkflows: string[]; passes: (action: Guarded, thing?: string | null) => boolean; ready: (thing: Thing, risk: Risk) => { answer: Answer; level: Autonomy }; owners: OwnerLabels | null; watches: (repo?: string) => boolean; approves: boolean; rules: GuardRules; own: OwnRule[]; tools: GuardTool[]; actionLayers: Record<Guarded | 'ready', Layer>; leftOut: string[]; error?: string } {
  try {
    const { result, warnings } = leftOut(project, env, lock);
    const { agents, features, monitor, mode, dispatchWorkflows, watch } = result;
    const user = warnings.some((w) => w.layer === 'user');
    // Which guarded actions a session in project may take without the owner (GUARDED). The guard cannot tell which repository a call
    // reaches (gh reads GH_REPO, the set default, a cd, a node id), so an action passes only where the user config's top level and every
    // watch entry (owners and repositories) answer other than ask at critical, each with project's project config, which only tightens, and
    // a scoped action's thing only where every context's lists pass it (Resolved.scopes). A target repository's own committed config is not
    // read.
    const { passes: allowed, scopes, readyAt, actionLayers } = warnings.length ? NOTHING_PASSES : result;
    // thing: the workflow or key a call names, undefined where it names none; null reads the action's row alone. A key is matched as
    // its setting's path, below a repos.<owner/repo> or owners.<login> section; a key that names a whole section names no setting.
    const passes = (action: Guarded, thing?: string | null) => {
      const named = action === 'configEdits' && typeof thing === 'string' ? settingPath(thing.split('.')).join('.') || undefined : thing;
      if (!allowed[action]) return false;
      if (named === null || !(action in MATCH_FIELDS)) return true;
      // A release call names a tag: one field of the row's things, as a release pull request has the others.
      return inScope(scopes[action as Scoped], action === 'release' && typeof named === 'string' ? { tag: named } : named, action === 'configEdits');
    };
    // The ready label's answer for an issue's repository and labels at its class; a file left out asks.
    const ready = (thing: Thing, risk: Risk) => ({ answer: inScope(scopes.ready, thing) ? readyAt[risk] : 'ask' as const, level: levelOf(readyAt) });
    // Whether the watcher reads repo, without repo whether it reads any; the user config left out may name every repository.
    const owned = Object.keys(watch.owners).map((o) => o.toLowerCase());
    const entries = [...Object.values(watch.owners).flatMap((o) => Object.keys(o.repos ?? {})), ...Object.keys(watch.repos)].filter((r) => modeOf(watch, r) !== 'off');
    const any = entries.length > 0 || Object.values(watch.owners).some((o) => o.workMode !== 'off');
    const watches = (repo?: string) => user || (repo === undefined ? any : modeOf(watch, repo) !== 'off' && (owned.includes(repo.split('/')[0]!.toLowerCase()) || entries.some((r) => sameRepo(r, repo))));
    // Whichever host the folder's repository is on, as a call may name one on GitHub; the user config left out may set it.
    const approves = user || approvingApp({ workers: result.workers, providers: { repository: 'github' } }) !== null;
    return { agents, features, monitor, mode, dispatchWorkflows, passes, ready, watches, approves, rules: warnings.length ? Object.fromEntries(Object.entries(result.guard.rules).filter(([, { layers }]) => Object.values(layers).includes('lock'))) : result.guard.rules, own: result.guard.own, tools: result.guard.tools.filter(({ reads, layer }) => !reads || !warnings.length || layer === 'lock'), owners: user ? null : ownersOf(env), actionLayers, leftOut: warnings.map((w) => w.shown) };
  } catch (error) {
    return { agents: [DEFAULT_AGENT], features: featureDefaults(), monitor: monitorDefaults(), mode: 'here', dispatchWorkflows: [], passes: () => false, ready: () => ({ answer: 'ask', level: 'none' }), owners: null, watches: () => true, approves: true, rules: {}, own: [], tools: [], actionLayers: NOTHING_PASSES.actionLayers, leftOut: [], error: error instanceof Error ? error.message : String(error) };
  }
}
