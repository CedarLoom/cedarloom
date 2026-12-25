// PreToolUse guard for Bash, Monitor and PowerShell: refuses the calls that are the owner's to make on the repository and issue hosts
// (admin settings, merges outside the merge path, releases, host tokens, removals without the owner's consent, owner labels). It reads
// the shell command into calls and gives each to the judge of its program: one per host CLI (gh in github.mts, glab in gitlab.mts, gt,
// fj and tea in gitea.mts, az in azure.mts, acli in jira.mts), git's for the calls that print the stored credentials, the cedarloom
// CLI's, and the HTTP clients' (http.mts, az rest too) for requests to a provider's API host. It refuses only what it recognizes; a
// command it cannot read within its budget, and any error of its own, it refuses (agents block on its failure too). A config that
// cannot load fails closed: the guard runs as if on, lets no dispatch through and says why. It stops a mistaken session, not one that works around it. Off while the
// feature guard is off, and under an administrator's lock only where the locked settings switch it off too.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { hookConfig } from '@cedarloom/config/hook-config';
import type { Guarded } from '@cedarloom/config/config';
import { readyClass } from '@cedarloom/config/settings-guard';
import { logReady, readyDecision, type ReadyPass } from '@cedarloom/config/ready-label';
import { logBodyEdit, logRemoval } from '@cedarloom/config/removal-log';
import { ownerLabels } from '@cedarloom/config/guard-calls';
import { DEFAULT_AGENT, HOSTS } from '@cedarloom/hosts/registry';
import { holding, OVER, watchedBy } from '@cedarloom/config/guard-names';
import { logActions } from './action-log.mts';
import type { Edited } from './body-edit.mts';
import { unmarked } from './comment.mts';
import { consented, dispatchAllowed, runGh } from './github.mts';
import { switchedByFile } from './host-switches.mts';
import { lockedSettings, PROBE } from './locked.mts';
import { actions, logged, removalTarget } from './logged.mts';
import { shellTool } from './git-push.mts';
import { disk, writesOwnerFile, writeTargets } from './owner-files.mts';
import { type Added, readyCall, readyTargets } from './ready-call.mts';
import { refusal } from './refusal.mts';
import { refuse, type Refused } from './texts.mts';

export type GuardLoaded = Awaited<ReturnType<typeof hookConfig>>;
// locked: the locked settings file, where the lock of an administrator runs the guard.
export type GuardOptions = { argv?: string[]; env?: NodeJS.ProcessEnv; cwd?: string; loaded?: GuardLoaded; locked?: string | undefined };

// What the guard decides of a call. refused: the rule that refuses it, with its text. removals, edited, readied: what it lets through that a log
// keeps. calls: the calls of the command (line), for the action log, which keeps no planted call: its line and source are null. source: the tool and the files it writes, for the
// log line of a refusal no call stands for. origin: the repository of the folder it runs in.
export type Decision = {
  refused: Refused | null;
  removals: string[];
  edited: Edited[];
  readied: ReadyPass[];
  calls: string[][];
  line: string | null;
  source: { tool: string; paths: string[] } | null;
  origin: () => string | undefined;
};
// The hosts' tools that run a command, each host's own in packages/hosts: a file such a call names does not stand for its command.
const SHELL_TOOLS = new Set<unknown>(['Bash', 'Monitor', 'PowerShell', ...Object.values(HOSTS).flatMap(({ hooks }) => hooks.tools['hooks/guard/guard.mts Bash|Monitor|PowerShell'])]);
const failed = (error: unknown): Refused => (error === OVER ? refuse('shell-budget') : { rule: 'guard-error', text: `CedarLoom guard could not check this command (${(error as Error).message}), so it is refused.` });

/**
 * Judges a tool call, the hook's input, and writes nothing: runGuard logs what it finds, guard test shows it. locked: the lock of an
 * administrator holds, under which no rule is off, as the config is the user's.
 */
export async function decide(rawInput: string | (() => Promise<string>), loaded: GuardLoaded, options: Omit<GuardOptions, 'loaded' | 'locked'> & { locked?: boolean } = {}): Promise<Decision> {
  // A host whose hook input does not name the folder the shell command runs in dispatches nothing.
  const argv = options.argv ?? [];
  const { values: { agent } } = parseArgs({ args: argv, options: { agent: { type: 'string', default: DEFAULT_AGENT } }, strict: false });
  const unseen = !Object.entries(HOSTS).some(([name, host]) => name === agent && host.hooks.folder);
  const env = options.env ?? process.env;
  // A dispatch the settings allow is its one call.
  const decision: Decision = { refused: null, removals: [], edited: [], readied: [], calls: [], line: null, source: { tool: 'unread', paths: [] }, origin: () => undefined };
  try {
    const input = JSON.parse(typeof rawInput === 'function' ? await rawInput() : rawInput);
    // Codex's apply_patch carries its patch in command, which is no shell command.
    const command = input?.tool_name === 'apply_patch' ? undefined : input?.tool_input?.command;
    if (input?.session_id === PROBE) decision.source = null;
    else {
      if (typeof command === 'string') decision.line = command;
      if (typeof input?.tool_name === 'string') decision.source!.tool = input.tool_name;
    }
    const folders = [input?.cwd, input?.tool_input?.workdir, input?.tool_input?.cwd];
    const folder = resolve(typeof input?.cwd === 'string' ? input.cwd : options.cwd ?? '.', ...[input?.tool_input?.workdir, input?.tool_input?.cwd].filter((f) => typeof f === 'string'));
    decision.origin = () => { try { return 'warning' in loaded ? undefined : loaded.config.originRepo(folder); } catch { return undefined; } };
    const allow = (action: Guarded, thing?: string | null) => !('warning' in loaded) && loaded.settings.passes(action, thing);
    // A config it could not load names no owner's label: every label a call names counts as one.
    ownerLabels('warning' in loaded ? null : loaded.settings.owners);
    watchedBy('warning' in loaded ? () => false : loaded.settings.watches);
    const rules = 'warning' in loaded || options.locked ? {} : loaded.settings.rules;
    holding((id) => rules[id]?.enabled !== false);
    shellTool(input?.tool_name, env);
    // The consent lookup runs once per command, and only for a removal it would refuse.
    let consent: Promise<boolean> | undefined;
    if (typeof command === 'string' && ('warning' in loaded || unseen || !dispatchAllowed(command, folders, loaded.settings.dispatchWorkflows, loaded.config.runGit, options.cwd ?? '.', env))) {
      const ready = (words: string[], added: Added) => {
        const call = readyCall(words);
        const owners = 'warning' in loaded ? null : loaded.settings.owners;
        const decided = readyDecision(readyTargets(call.refs, added), logged(words), (labels, risks) => readyClass(owners, labels, risks), (thing, risk) => ('warning' in loaded ? { answer: 'ask', level: 'none' } : loaded.settings.ready(thing, risk)));
        return call.record ? decided : { ...decided, passes: [] };
      };
      Object.assign(decision, await refusal(command, allow, (read) => (consent ??= consented(command, read, runGh)), ready, decision.calls, (text, read) => unmarked(text, read, folder, 'warning' in loaded ? () => true : loaded.settings.watches, decision.origin, env), env, folder));
    } else if (typeof command === 'string') decision.calls.push(command.trim().split(/ +/));
    const tool = input?.tool_input;
    if (typeof command !== 'string') {
      const targets = tool !== null && typeof tool === 'object' ? writeTargets(input?.tool_name, tool) : [];
      if (decision.source) decision.source.paths = targets;
      // Each hooked tool names a shell command or the files it writes; Claude Code's Monitor may open a WebSocket in place of a command.
      const read = (targets.length > 0 && !SHELL_TOOLS.has(input?.tool_name)) || typeof tool?.command === 'string' || typeof tool?.patchText === 'string' || (input?.tool_name === 'Monitor' && tool?.command === undefined && Object(tool?.ws) === tool?.ws);
      if (!read) throw new Error('the call names no command and no file');
      const keys = disk();
      const rule = writesOwnerFile(targets, folder, env, keys) ?? switchedByFile(input?.tool_name, tool, folder, env, keys);
      if (rule) decision.refused = refuse(rule);
    }
  } catch (error) {
    // Fails closed: a call the guard could not check is refused.
    decision.refused = failed(error);
  }
  return decision;
}

export async function runGuard(rawInput: string | (() => Promise<string>), options: GuardOptions = {}): Promise<{ stdout: string; stderr: string }> {
  const loaded = options.loaded ?? await hookConfig('guard', options.cwd ?? '.', options.env ?? process.env, true);
  const stderr = 'warning' in loaded ? `${loaded.warning}\n` : '';
  const { locked } = options;
  if (!('warning' in loaded || loaded.settings.features.guard) && (locked === undefined || lockedSettings(locked).off)) return { stdout: '', stderr };
  const { calls, line, source, origin, ...decision } = await decide(rawInput, loaded, { ...options, locked: locked !== undefined });
  let { refused } = decision;
  // The plugin's own guard judges the same call and keeps these logs, unless the user config switches it off.
  const logs = locked === undefined || !('warning' in loaded || loaded.settings.features.guard);
  if (logs) try {
    // Each removal that passes by autonomy.actions.removals goes in the watcher log before it runs; a failed write refuses the command.
    for (const call of decision.removals) logRemoval(...removalTarget(call, origin), call, options.env);
    for (const e of decision.edited) logBodyEdit(e.repo, e.n, e.change, options.env);
    for (const pass of decision.readied) logReady(pass, options.env);
  } catch (error) {
    refused = failed(error);
  }
  // The action log only observes: a call it cannot classify changes no decision.
  try { if (source && logs) logActions(actions(calls, line ?? '', source, refused?.rule), options.env ?? process.env); } catch { /* not logged */ }
  // The model gets the fixed notice, the user the warning with the error.
  const warned = 'warning' in loaded ? { systemMessage: loaded.warning } : {};
  const denied = refused ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `${refused.text}${'warning' in loaded ? ` ${loaded.notice}` : ''} [${refused.rule}]` } } : {};
  const stdout = refused || 'warning' in loaded ? JSON.stringify({ ...warned, ...denied }) : '';
  return { stdout, stderr };
}
