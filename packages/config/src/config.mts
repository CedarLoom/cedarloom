// Usage: node config.mts [<project path> | [--user <file>] [--repository <file>] [--repo <owner/repo>]] [--json | --get <key>]   or   node config.mts --repos   or
// node config.mts --schema   or   node config.mts [<project path>] --capabilities   or   node config.mts [<project path>] --hook [--agent <agent>]   or
// node config.mts [<project path>] --roles [--agent <agent>]   or   node config.mts --notes [--agent <agent>]
// Resolves CedarLoom's config key by key, each layer over the one before: the defaults (models.json beside this file), the user
// config, its repos["<owner/repo>"] section (the local config) and the project config: <project path>/cedarloom.json, or the
// --repository file (- for stdin). --user names a file to check in the user config's place, before it is written there. The project's owner/repo comes from its origin, or from --repo. Prints each model role with the
// layer that set it, then the features, the mode and the watcher's settings, and the layer that set each of them; a file it refuses prints each error and exits 1.
// --get <key> prints one value of the --json object, key a dotted path of its object keys (trustedAuthors, labels.ready; a
// list's items are no keys): a string or number as is, a list one item per line, an object as JSON; a key it lacks exits 2. With --hook, it prints the
// SessionStart hook's JSON, its context holding the line CedarLoom: active, by which skills of other plugins detect CedarLoom: a refused user config or project config is named in one warning and left out, and the other layers apply. On Claude Code it also writes to CLAUDE_ENV_FILE, when set, export CEDARLOOM_ACTIVE=1 and the line by which zsh passes on a file pattern without a match, each once.
// --capabilities prints the active plugin's version, features, providers and active skills as JSON with zero network or model calls.
// --roles prints the model roles line and the gates line of each risk class, which the workflow skill reads; it leaves out a refused
// config as --hook does, named on stderr. --agent (claude, codex, antigravity, opencode or copilot) names the models the session's agent
// runs: a graded role's row on that agent, else its first candidate there, and each reviewer as pickReviewer() picks it.
// --notes prints that agent's notes (packages/hosts/src/agent/<agent>-notes.md): what differs per agent, which the shared rules, skills and
// agents leave out.
// --schema prints one JSON Schema of every key of the three layers, with the scopes and effects of each (configSchema).
// This file is the entry: it exports the loader's public names. Each kind of setting is in its settings-<kind>.mts, the layers' checks in
// layers.mts and their resolution in resolve.mts.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runCommand } from './command-line.mts';

export { configHome, userFolder } from '@cedarloom/shared/state';
export type { Facts } from './hook-output.mts';
export type { Routes } from './role-picks.mts';
export type { Action, ActionScope, Answers, Guarded, Scoped } from './action-rows.mts';
export type { Taking, Thing } from './settings-actions.mts';
export type { LabelRole, Labels, OwnerLabels } from './settings-guard.mts';
export type { DecisionTarget, OwnerPaths, ReviewFindings } from './settings-merge.mts';
export type { TrackerEntry } from './settings-providers.mts';
export type { Grade, Grades, Reviewer } from './settings-roles.mts';

// Compared as real paths, so the command line also runs through a symlinked folder.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
export { runCommand };
export { Refused } from './values.mts';
export { plainFile, projectFolder } from './files.mts';
export { gitEnv, originRepo, runGit, USAGE_REPO, usageRepo } from './origin.mts';
export { replayAs, resolveConfig, resolveProviders } from './resolve.mts';
export { userErrors } from './layers.mts';
export { hookSettings, removalOkFor } from './hook-settings.mts';
export { configFacts, modelLine } from './hook-output.mts';
export { configSchema } from './config-schema.mts';
export { commandLabel, pickReviewer, rowsOn, SANDBOXED_REVIEW } from './role-picks.mts';
export { buildFor, candidatesAt, described, GRADES, modelFloors, modelOnAgent, withEffort } from './settings-roles.mts';
export { defaultModel, listedModels } from './settings-models.mts';
export { answerAt, ASKS_ALL, inScope, OLD_LEVELS, takenAt } from './settings-actions.mts';
export { FEATURES, LABELS, overrideLabel, ownerOnlyLabel, ownerPath, ownerSetting, readyClass, riskLabel } from './settings-guard.mts';
export { accountsMap } from './settings-accounts.mts';
export { approvingApp, sandboxSessionWhy } from './settings-session.mts';
export { SUITE_NAME } from './settings-monitor.mts';
export { isNotifyCommand, isNotifyProviders, secretUrl } from './settings-alerts.mts';
export { containerLine, programLine } from './settings-flow.mts';
export { organizationRules } from './settings-rules.mts';
export { LOGIN, MAX_WORKERS } from './settings-watch.mts';
if (isMain()) runCommand();
