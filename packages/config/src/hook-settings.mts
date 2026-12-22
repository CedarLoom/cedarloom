// The config as a hook reads it: a refused file is left out, never an error. hookConfig (hook-config.mts) and the away hook load this
// module, not config.mts, whose schema, model picks and hook output they do not need.
import { type Answer, type NeedsHuman, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { originOnce } from './origin.mts';
import { type Resolved, resolveConfig } from './resolve.mts';
import { type ActionScope, GUARDED, type Guarded, inScope, MATCH_FIELDS, rowLevel, SCOPED, type Scoped, type Thing } from './settings-actions.mts';
import { featureDefaults, type Features, type OwnerLabels, ownersOf, settingPath } from './settings-guard.mts';
import { type Monitor, monitorDefaults } from './settings-monitor.mts';
import { type Env, type FileLayer, Refused } from './values.mts';

export { originRepo, runGit, usageRepo } from './origin.mts';
export { LOCAL_HEADING, localRules, ORGANIZATION_HEADING, organizationRules } from './settings-rules.mts';

type Warning = { shown: string; layer: FileLayer };
// A warning's file text, cut short: a project config is the repository's text, so only the user sees it, never the model.
export const cut = (text: string) => (text.length > 300 ? `${text.slice(0, 300)}...` : text);

// The config of project for a hook: a refused user config or project config does not fail a session, it is left out with a
// warning and the other layers apply.
export function leftOut(project: string, env: Env = process.env, origin = originOnce(project)): { result: Resolved; warnings: Warning[] } {
  const skip = { skipUser: false, skipProject: false };
  const warnings: Warning[] = [];
  for (;;) {
    try {
      return { result: resolveConfig({ project, env, origin, ...skip }), warnings };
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

// The features, the monitor's switches, mode, dispatchWorkflows, whether each guarded action passes (passes) and the owner's labels a hook
// in project reads before anything else. A refused file is left out, as for the SessionStart hook, which warns of it; a config that
// cannot be resolved at all gives the defaults, no workflow, no passed action and the error. owners is null where the user config is
// left out or not read, as its names are then unknown: the guard counts every label as the owner's.
export function hookSettings(project = '.', env: Env = process.env): { features: Features; monitor: Monitor; mode: string; dispatchWorkflows: string[]; passes: (action: Guarded, thing?: string | null) => boolean; ready: (thing: Thing, risk: Risk) => { answer: Answer; level: NeedsHuman }; owners: OwnerLabels | null; error?: string } {
  const origin = originOnce(project);
  try {
    const { result: { features, monitor, mode, dispatchWorkflows }, warnings } = leftOut(project, env, origin);
    const user = warnings.some((w) => w.layer === 'user');
    let read: Pick<Resolved, 'passes' | 'scopes' | 'readyAt'> | undefined;
    // thing: the workflow or key a call names, undefined where it names none; null reads the action's row alone. A key is matched as
    // its setting's path, below a repos.<owner/repo> or owners.<login> section; a key that names a whole section names no setting.
    const passes = (action: Guarded, thing?: string | null) => {
      read ??= passesIn(project, env, origin);
      const named = action === 'configEdits' && typeof thing === 'string' ? settingPath(thing.split('.')).join('.') || undefined : thing;
      if (!read.passes[action]) return false;
      if (named === null || !(action in MATCH_FIELDS)) return true;
      // A release call names a tag: one field of the row's things, as a release pull request has the others.
      return inScope(read.scopes[action as Scoped], action === 'release' && typeof named === 'string' ? { tag: named } : named, action === 'configEdits');
    };
    // The ready label's answer for an issue's repository and labels at its class; the user config left out asks.
    const ready = (thing: Thing, risk: Risk) => {
      read ??= passesIn(project, env, origin);
      return { answer: user || !inScope(read.scopes.ready, thing) ? 'ask' : read.readyAt[risk], level: rowLevel(read.readyAt) };
    };
    return { features, monitor, mode, dispatchWorkflows, passes: (action, thing) => !user && passes(action, thing), ready, owners: user ? null : ownersOf(env) };
  } catch (error) {
    return { features: featureDefaults(), monitor: monitorDefaults(), mode: 'here', dispatchWorkflows: [], passes: () => false, ready: () => ({ answer: 'ask', level: 'always' }), owners: null, error: error instanceof Error ? error.message : String(error) };
  }
}
// Which guarded actions a session in project may take without the owner (GUARDED). The guard cannot tell which repository a call
// reaches (gh reads GH_REPO, the set default, a cd, a node id), so an action passes only where the user config's top level and every
// watch entry (owners and repositories) answer other than ask at critical, each with project's project config, which only tightens, and
// a scoped action's thing only where every context's lists pass it (Resolved.scopes). A target repository's own committed config is not
// read. A config that cannot be read asks.
function passesIn(project: string, env: Env, origin: () => string | undefined): Pick<Resolved, 'passes' | 'scopes' | 'readyAt'> {
  try {
    const { passes, scopes, readyAt } = resolveConfig({ project, env, origin });
    return { passes, scopes, readyAt };
  } catch {
    return { passes: Object.fromEntries(GUARDED.map((a) => [a, false])) as Record<Guarded, boolean>, readyAt: Object.fromEntries(RISKS.map((r) => [r, 'ask'])) as Record<Risk, Answer>, scopes: Object.fromEntries(SCOPED.map((a): [Scoped, ActionScope] => [a, { allow: [], block: [] }])) as Record<Scoped, ActionScope> };
  }
}
