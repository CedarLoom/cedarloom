// PreToolUse guard for Bash, Monitor and PowerShell: refuses the calls that are the owner's to make on the repository and issue hosts
// (admin settings, merges outside the merge path, releases, host tokens, removals without the owner's consent, owner labels). It reads
// the shell command into calls and gives each to the judge of its program: one per host CLI (gh in github.mts, glab in gitlab.mts, gt,
// fj and tea in gitea.mts, az in azure.mts, acli in jira.mts), git's for the calls that print the stored credentials, the cedarloom
// CLI's, and the HTTP clients' (http.mts, az rest too) for requests to a provider's API host. It refuses only what it recognizes; a
// command it cannot read within its budget, and any error of its own, it refuses (agents block on its failure too). A config that
// cannot load fails closed: the guard runs as if on, lets no dispatch through and says why. It stops a mistaken session, not one that works around it. Off while the feature guard is off.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { hookConfig } from '@cedarloom/config/hook-config';
import type { Guarded } from '@cedarloom/config/config';
import { readyClass } from '@cedarloom/config/settings-guard';
import { logReady, readyDecision } from '@cedarloom/config/ready-label';
import { logBodyEdit, logRemoval } from '@cedarloom/config/removal-log';
import { ownerLabels } from '@cedarloom/config/guard-calls';
import { DEFAULT_AGENT, HOSTS } from '@cedarloom/hosts/registry';
import { HOST_SWITCH, NEXT, OVER, OWNER_FILE } from '@cedarloom/config/guard-names';
import { logActions } from './action-log.mts';
import { unmarked } from './comment.mts';
import { consented, dispatchAllowed, runGh } from './github.mts';
import { switchedByFile } from './host-switches.mts';
import { actions, logged, removalTarget } from './logged.mts';
import { disk, writesOwnerFile, writeTargets } from './owner-files.mts';
import { type Added, readyCall, readyTargets } from './ready-call.mts';
import { refusal } from './refusal.mts';

type GuardLoaded = Awaited<ReturnType<typeof hookConfig>>;
export type GuardOptions = { argv?: string[]; env?: NodeJS.ProcessEnv; cwd?: string; loaded?: GuardLoaded };

export async function runGuard(rawInput: string | (() => Promise<string>), options: GuardOptions = {}): Promise<{ stdout: string; stderr: string }> {
  const loaded = options.loaded ?? await hookConfig('guard', options.cwd ?? '.', options.env ?? process.env, true);
  const stderr = 'warning' in loaded ? `${loaded.warning}\n` : '';
  // A host whose hook input does not name the folder the shell command runs in dispatches nothing.
  const argv = options.argv ?? [];
  const { values: { agent } } = parseArgs({ args: argv, options: { agent: { type: 'string', default: DEFAULT_AGENT } }, strict: false });
  const unseen = !Object.entries(HOSTS).some(([name, host]) => name === agent && host.hooks.folder);
  if (!('warning' in loaded || loaded.settings.features.guard)) return { stdout: '', stderr };
  let reason = null;
  const env = options.env ?? process.env;
  // The calls of the command, for the action log; a dispatch the settings allow is its one call.
  const calls: string[][] = [];
  let line: string | null = null;
  try {
    const input = JSON.parse(typeof rawInput === 'function' ? await rawInput() : rawInput);
    // Codex's apply_patch carries its patch in command, which is no shell command.
    const command = input?.tool_name === 'apply_patch' ? undefined : input?.tool_input?.command;
    if (typeof command === 'string') line = command;
    const folders = [input?.cwd, input?.tool_input?.workdir, input?.tool_input?.cwd];
    const folder = resolve(typeof input?.cwd === 'string' ? input.cwd : options.cwd ?? '.', ...[input?.tool_input?.workdir, input?.tool_input?.cwd].filter((f) => typeof f === 'string'));
    const origin = () => { try { return 'warning' in loaded ? undefined : loaded.config.originRepo(folder); } catch { return undefined; } };
    const allow = (action: Guarded, thing?: string | null) => !('warning' in loaded) && loaded.settings.passes(action, thing);
    // A config it could not load names no owner's label: every label a call names counts as one.
    ownerLabels('warning' in loaded ? null : loaded.settings.owners);
    // The consent lookup runs once per command, and only for a removal it would refuse.
    let consent: Promise<boolean> | undefined;
    if (typeof command === 'string' && ('warning' in loaded || unseen || !dispatchAllowed(command, folders, loaded.settings.dispatchWorkflows, loaded.config.runGit, options.cwd ?? '.', env))) {
      const ready = (words: string[], added: Added) => {
        const call = readyCall(words);
        const owners = 'warning' in loaded ? null : loaded.settings.owners;
        const decided = readyDecision(readyTargets(call.refs, added), logged(words), (labels, risks) => readyClass(owners, labels, risks), (thing, risk) => ('warning' in loaded ? { answer: 'ask', level: 'always' } : loaded.settings.ready(thing, risk)));
        return call.record ? decided : { ...decided, passes: [] };
      };
      const found = await refusal(command, allow, (read) => (consent ??= consented(command, read, runGh)), ready, calls, (text, read) => unmarked(text, read, folder, 'warning' in loaded ? () => true : loaded.settings.watches, origin, env), env, folder);
      reason = found.reason;
      // Each removal that passes by actions.removals goes in the watcher log before it runs; a failed write refuses the command (the catch below).
      for (const call of found.removals) logRemoval(...removalTarget(call, origin), call, options.env);
      for (const e of 'edited' in found ? found.edited ?? [] : []) logBodyEdit(e.repo, e.n, e.change, options.env);
      for (const pass of found.readied) logReady(pass, options.env);
    } else if (typeof command === 'string') calls.push(command.trim().split(/ +/));
    const tool = input?.tool_input;
    if (typeof command !== 'string' && tool !== null && typeof tool === 'object') {
      const keys = disk();
      const refused = writesOwnerFile(writeTargets(input?.tool_name, tool), folder, env, keys) ? OWNER_FILE : switchedByFile(input?.tool_name, tool, folder, env, keys) ? HOST_SWITCH : null;
      if (refused) reason = `CedarLoom guard refused ${refused}. ${NEXT[refused]}`;
    }
  } catch (error) {
    // Fails closed: a call the guard could not check is refused.
    reason = error === OVER
      ? "CedarLoom guard refused a command too long or nested too deep for it to read. Split it into shorter commands, or quote a here-document's delimiter (<<'EOF') where its body needs no expansion."
      : `CedarLoom guard could not check this command (${(error as Error).message}), so it is refused.`;
  }
  // The action log only observes: a call it cannot classify changes no decision.
  try { if (line !== null) logActions(actions(calls, line, reason !== null), env); } catch { /* not logged */ }
  // The model gets the fixed notice, the user the warning with the error.
  const warned = 'warning' in loaded ? { systemMessage: loaded.warning } : {};
  const denied = reason ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'warning' in loaded ? `${reason} ${loaded.notice}` : reason } } : {};
  const stdout = reason || 'warning' in loaded ? JSON.stringify({ ...warned, ...denied }) : '';
  return { stdout, stderr };
}
