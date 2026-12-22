// Usage: node config.mts [<project path> | [--repository <file>] [--repo <owner/repo>]] [--json | --get <key>]   or   node config.mts --repos   or
// node config.mts --schema   or   node config.mts [<project path>] --capabilities   or   node config.mts [<project path>] --hook [--agent <agent>]
// Resolves CedarLoom's config key by key, each layer over the one before: the defaults (models.json beside this file), the user
// config, its repos["<owner/repo>"] section (the local config) and the project config: <project path>/cedarloom.json, or the
// --repository file (- for stdin). The project's owner/repo comes from its origin, or from --repo. Prints each model role with the
// layer that set it, then the features, the mode and the watcher's settings, and the layer that set each of them; a file it refuses prints each error and exits 1.
// --get <key> prints one value of the --json object, key a dotted path of its object keys (trustedAuthors, labels.ready; a
// list's items are no keys): a string or number as is, a list one item per line, an object as JSON; a key it lacks exits 2. With --hook, it prints the
// SessionStart hook's JSON, its context holding the active capability line, the model roles line, the gates line of each risk class and the agent notes: a refused user config or project config is named in one warning and left out, and the other layers apply. On Claude Code it also appends export CEDARLOOM_ACTIVE=1 to CLAUDE_ENV_FILE when set.
// --capabilities prints the active plugin's version, features, providers and active skills as JSON with zero network or model calls.
// --agent (claude, codex, antigravity or opencode) names the models the hook's agent runs: a graded role's row on that agent, else its
// first candidate there, and each reviewer as pickReviewer() picks it; the hook adds that agent's notes (packages/hosts/src/agent/<agent>-notes.md).
// --schema prints one JSON Schema of every key of the three layers, with the scopes and effects of each (configSchema).
// This file is the entry: it exports the loader's public names. Each kind of setting is in its settings-<kind>.mts, the layers' checks in
// layers.mts and their resolution in resolve.mts.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export { configHome, userFolder } from '@cedarloom/shared/state';
export type { Facts } from './hook-output.mts';
export type { Routes } from './role-picks.mts';
export type { Action, ActionScope, Answers, Guarded, Scoped, Thing } from './settings-actions.mts';
export type { LabelRole, Labels, OwnerLabels } from './settings-guard.mts';
export type { DecisionTarget, OwnerPaths, ReviewFindings } from './settings-merge.mts';
export type { TrackerEntry } from './settings-providers.mts';
export type { Grade, Grades, Reviewer } from './settings-roles.mts';

// Compared as real paths, so the command line also runs through a symlinked folder.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
// A static import compiles before any code here runs, so the modules load by import(), after the command line turned the compile cache on.
// None of them may import this file: it would wait for them, and they for it.
const command = isMain();
if (command) await import('@cedarloom/shared/compile-cache').catch(() => {});
export const { Refused } = await import('./values.mts');
export const { plainFile, projectFolder } = await import('./files.mts');
export const { gitEnv, originRepo, runGit, USAGE_REPO, usageRepo } = await import('./origin.mts');
export const { resolveConfig, resolveProviders } = await import('./resolve.mts');
export const { hookSettings, removalOkFor } = await import('./hook-settings.mts');
export const { configFacts, modelLine } = await import('./hook-output.mts');
export const { configSchema } = await import('./config-schema.mts');
export const { commandLabel, pickReviewer, rowsOn, SANDBOXED_REVIEW } = await import('./role-picks.mts');
export const { buildFor, candidatesAt, described, GRADES, modelFloors, modelOnAgent, withEffort } = await import('./settings-roles.mts');
export const { defaultModel, listedModels } = await import('./settings-models.mts');
export const { inScope, levelAt, levelFor } = await import('./settings-actions.mts');
export const { FEATURES, LABELS, overrideLabel, ownerOnlyLabel, ownerPath, ownerSetting, readyClass, riskLabel } = await import('./settings-guard.mts');
export const { accountsMap } = await import('./settings-accounts.mts');
export const { sandboxSessionWhy } = await import('./settings-session.mts');
export const { SUITE_NAME } = await import('./settings-monitor.mts');
export const { isNotifyCommand, isNotifyProviders, secretUrl } = await import('./settings-alerts.mts');
export const { containerLine } = await import('./settings-flow.mts');
export const { organizationRules } = await import('./settings-rules.mts');
export const { LOGIN } = await import('./settings-watch.mts');
/** The loader's command line, over this process's arguments. */
export function runCommand() {
  void import('./command-line.mts').then((line) => line.runCommand());
}
if (command) runCommand();
