// PreToolUse guard for the shell and file tools and MCP tools: refuses the calls that are the owner's to make on the repository and issue hosts
// (admin settings, merges outside the merge path, releases, host tokens, removals without the owner's consent, owner labels). It reads
// the shell command into calls and gives each to the judge of its program: one per host CLI (gh in github.mts, glab in gitlab.mts, gt,
// fj and tea in gitea.mts, az in azure.mts, acli in jira.mts), git's for the calls that print the stored credentials, the cedarloom
// CLI's, and the HTTP clients' (http.mts, az rest too) for requests to a provider's API host. It refuses only what it recognizes; a
// command it cannot read within its budget, and any error of its own, it refuses (agents block on its failure too). A config that
// cannot load fails closed: the guard runs as if on, lets no dispatch through and says why. It stops a mistaken session, not one that works around it. Off while the
// feature guard is off, and under an administrator's lock only where the locked settings switch it off too. A rule of guard.rules that asks
// gives the host a question where a person answers it (attended.mts unasked), and refuses everywhere else. The own rules of the config
// (own-rules.mts) are judged after all of these, so none lifts a rule of the guard. The command and the files an MCP tool's input names
// (mcp-tools.mts) are judged as those of the shell and the file tool.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { hookConfig } from '@cedarloom/config/hook-config';
import type { Guarded } from '@cedarloom/config/config';
import { type OwnId, type RuleHolds, type RuleId, ruleHolds, RULES } from '@cedarloom/config/guard-rules';
import { readyClass } from '@cedarloom/config/settings-guard';
import { logReady, readyDecision, type ReadyPass } from '@cedarloom/config/ready-label';
import { logBodyEdit, logRemoval } from '@cedarloom/config/removal-log';
import { ownerLabels } from '@cedarloom/config/guard-calls';
import { DEFAULT_AGENT, HOSTS } from '@cedarloom/hosts/registry';
import { guardOn } from '@cedarloom/config/guard-lock';
import { held, holding, OVER, watchedBy, watcherApproves } from '@cedarloom/config/guard-names';
import { escaped } from '@cedarloom/shared/child';
import { logActions } from './action-log.mts';
import { unasked } from './attended.mts';
import type { Edited, Old } from './body-edit.mts';
import { freshBudget } from './commands.mts';
import { unmarked } from './comment.mts';
import { consented, dispatchAllowed, runGh } from './github.mts';
import { switchedByFile } from './host-switches.mts';
import { PROBE } from './locked.mts';
import { isMcp, readMcp } from './mcp-tools.mts';
import { actions, callerOf, logged, type Met, removalTarget } from './logged.mts';
import { shellTool } from './git-push.mts';
import { disk, home, writesOwnerFile, writeTargets } from './owner-files.mts';
import { ownHits } from './own-rules.mts';
import { type Added, readyCall, readyTargets } from './ready-call.mts';
import { refusal } from './refusal.mts';
import { refuse, type Refused, refuseOwn } from './texts.mts';

export type GuardLoaded = Awaited<ReturnType<typeof hookConfig>>;
// locked: the locked settings file, where the lock of an administrator runs the guard.
export type GuardOptions = { argv?: string[]; env?: NodeJS.ProcessEnv; cwd?: string; loaded?: GuardLoaded; locked?: string | undefined };

// What the guard decides of a call. refused: the rule that refuses it, with its text. question: what the user is asked first, where a rule asks and
// none refuses. met: the rule that refuses, else each that asks or lets the call pass. removals, edited, readied: what it lets through that a log
// keeps. calls: the calls of the command (line), for the action log, which keeps no planted call: its line and source are null. source: the tool and the files it writes, for the
// log line of a rule no call stands for, and the session and its folder, which each line names. origin: the repository of the folder it runs in.
export type Decision = {
  refused: Refused<RuleId | OwnId> | null;
  question: string | null;
  met: Met[];
  removals: string[];
  edited: Edited[];
  readied: ReadyPass[];
  calls: string[][];
  line: string | null;
  source: { tool: string; paths: string[]; session: unknown; folder: string } | null;
  origin: () => string | undefined;
};
// The hosts' tools that run a command, each host's own in packages/hosts: a file such a call names does not stand for its command.
const SHELL_TOOLS = new Set<unknown>(['Bash', 'Monitor', 'PowerShell', ...Object.values(HOSTS).flatMap(({ hooks }) => hooks.tools['hooks/guard/guard.mts Bash|Monitor|PowerShell'])]);
// Copilot's tools that run no command and write no file themselves: they end a shell of the session, or start or message a subagent, whose own calls reach the guard.
const HARMLESS = new Set<unknown>(['stop_bash', 'stop_powershell', 'task', 'write_agent']);
// The workflow tools, each with its rule and the operations that only read: Copilot's run and write a workflow, Antigravity's runs a Python script.
const WORKFLOWS: Record<string, { rule: RuleId; reads: Set<unknown> }> = {
  run_dynamic_workflow: { rule: 'copilot-workflow', reads: new Set() },
  dynamic_workflows_manage: { rule: 'copilot-workflow', reads: new Set(['guide', 'list', 'inspect', 'runs', 'inspect-run']) },
  run_workflow: { rule: 'antigravity-workflow', reads: new Set() },
};
// The tools that type into a running program, Copilot's and Antigravity's. The guard sees neither that program nor what was typed before.
const TYPES = new Set<unknown>(['write_bash', 'write_powershell', 'manage_task']);
// The operations of Antigravity's manage_task that type nothing.
const TASK_READS = new Set<unknown>(['list', 'status', 'kill']);
// Fails closed: a call the guard could not check is refused, one that fills the stack as one too long to read.
const failed = (error: unknown): Pick<Decision, 'refused' | 'question' | 'met'> => {
  const refused: Refused = error === OVER || error instanceof RangeError ? refuse('shell-budget') : { rule: 'guard-error', text: `CedarLoom guard could not check this command (${(error as Error).message}), so it is refused.` };
  return { refused, question: null, met: [{ rule: refused.rule, answer: 'refuse', layer: 'default', calls: [] }] };
};
// The text of a refusal, with the owner's reason in place of the rule's. stopped: why a rule that asks or lets a call pass refuses this one.
const refusalText = ({ text, what }: Refused, { answer, reason }: RuleHolds, stopped: string | null) =>
  `${reason === null ? text : `CedarLoom guard refused ${what}. The owner says: "${reason}"`}${stopped ? ` The rule is set to ${answer}, but ${stopped}.` : ''}`;

const agentOf = (argv: string[] = []) => parseArgs({ args: argv, options: { agent: { type: 'string', default: DEFAULT_AGENT } }, strict: false }).values.agent;

// The rules a command may meet for the folder it starts in alone, and what a session does where an MCP tool names none.
const PLACED = new Set<RuleId>(['git-push-unread', 'guard-files', 'guard-switch', 'guard-shell', 'owner-files']);
const HOW_PLACED = ' The MCP tool does not name the folder its command starts in, so the guard cannot tell where a relative path leads: if the command works on other files, start it with cd and the absolute path of their folder.';

/**
 * Judges a tool call, the hook's input, and writes nothing: runGuard logs what it finds, guard test shows it. everyRule: as if every rule
 * refused, whatever is set. asked: whether a question reaches someone, for guard test, which knows no session.
 */
export async function decide(rawInput: string | (() => Promise<string>), loaded: GuardLoaded, options: Omit<GuardOptions, 'loaded' | 'locked'> & { everyRule?: boolean; asked?: boolean } = {}): Promise<Decision> {
  // A host whose hook input does not name the folder the shell command runs in dispatches nothing.
  const agent = agentOf(options.argv);
  const unseen = !Object.entries(HOSTS).some(([name, host]) => name === agent && host.hooks.folder);
  let env = options.env ?? process.env;
  const kept = process.env['CEDARLOOM_SHELL_FOLDER'];
  const decision: Decision = { refused: null, question: null, met: [], removals: [], edited: [], readied: [], calls: [], line: null, source: { tool: 'unread', paths: [], session: undefined, folder: options.cwd ?? '.' }, origin: () => undefined };
  try {
    const input = JSON.parse(typeof rawInput === 'function' ? await rawInput() : rawInput);
    // Codex's apply_patch carries its patch in command, which is no shell command.
    if (input?.session_id === PROBE) decision.source = null;
    else {
      if (typeof input?.tool_name === 'string') decision.source!.tool = input.tool_name;
      decision.source!.session = input?.session_id;
      if (typeof input?.cwd === 'string') decision.source!.folder = input.cwd;
    }
    const mcp = isMcp(input?.tool_name) ? readMcp(input.tool_name, input.tool_input, 'warning' in loaded ? [] : loaded.settings.tools) : null;
    const command = mcp ? mcp.command : input?.tool_name === 'apply_patch' ? undefined : input?.tool_input?.command;
    if (decision.source && typeof command === 'string') decision.line = command;
    // An MCP server runs in a folder of its own, so a command without one starts where the guard cannot tell, as in a shell that keeps its folder.
    const unplaced = mcp?.command !== undefined && mcp.folder === undefined;
    if (mcp) {
      // The check of a push reads the environment of the process.
      process.env['CEDARLOOM_SHELL_FOLDER'] = unplaced ? 'kept' : '';
      env = { ...env, CEDARLOOM_SHELL_FOLDER: unplaced ? 'kept' : '' };
    }
    const named = mcp ? [mcp.folder?.replace(/^~(?=\/|$)/, home(env))] : [input?.tool_input?.workdir, input?.tool_input?.cwd];
    const folders = [input?.cwd, ...named];
    const folder = resolve(typeof input?.cwd === 'string' ? input.cwd : options.cwd ?? '.', ...named.filter((f) => typeof f === 'string'));
    // Read once, a failure too, as each call of a command may ask for it and each reading runs git.
    let origin: { repo: string | undefined } | undefined;
    const originRepo = () => { try { return 'warning' in loaded ? undefined : loaded.config.originRepo(folder); } catch { return undefined; } };
    decision.origin = () => (origin ??= { repo: originRepo() }).repo;
    const allow = (action: Guarded, thing?: string | null) => !('warning' in loaded) && loaded.settings.passes(action, thing);
    // A config it could not load names no owner's label: every label a call names counts as one.
    ownerLabels('warning' in loaded ? null : loaded.settings.owners);
    watchedBy('warning' in loaded ? () => false : loaded.settings.watches);
    watcherApproves('warning' in loaded || loaded.settings.approves);
    const rules = 'warning' in loaded || options.everyRule ? {} : loaded.settings.rules;
    shellTool(input?.tool_name, env);
    // The consent lookup runs once per command, and only for a removal it would refuse.
    let consent: Promise<boolean> | undefined;
    // Agents give a hook 30 seconds or more, and one lookup may take 10.
    const until = Date.now() + 15_000, olds = new Map<string, Old>();
    // A dispatch the settings allow is its one call.
    const dispatch = typeof command === 'string' && !('warning' in loaded || (mcp ? unplaced : unseen) || !dispatchAllowed(command, folders, loaded.settings.dispatchWorkflows, loaded.config.runGit, options.cwd ?? '.', env));
    let targets: string[] = mcp?.paths ?? [];
    if (mcp && decision.source) decision.source.paths = targets;
    const judge = async (): Promise<Partial<Decision> & { refused: Refused | null }> => {
      if (mcp?.paths.length) {
        const keys = disk();
        // The tool's text is none the guard knows, so a write of a host's settings counts as one it cannot read.
        const rule = writesOwnerFile(targets, folder, env, keys, mcp.tree) ?? targets.map((path) => switchedByFile('Write', { file_path: path }, folder, env, keys, mcp.tree)).find((one) => one !== null);
        if (rule) return { refused: refuse(rule) };
      }
      if (dispatch) return { refused: null, calls: [command.trim().split(/ +/)] };
      if (typeof command === 'string') {
        const ready = (words: string[], added: Added) => {
          const call = readyCall(words);
          const owners = 'warning' in loaded ? null : loaded.settings.owners;
          const decided = readyDecision(readyTargets(call.refs, added), logged(words), (labels, risks) => readyClass(owners, labels, risks), (thing, risk) => ('warning' in loaded ? { answer: 'ask', level: 'none' } : loaded.settings.ready(thing, risk)));
          return call.record ? decided : { ...decided, passes: [] };
        };
        decision.calls = [];
        freshBudget();
        return refusal(command, allow, (read) => (consent ??= consented(command, read, runGh)), ready, decision.calls, (text, read) => unmarked(text, read, folder, 'warning' in loaded ? () => true : loaded.settings.watches, decision.origin, env), env, folder, until, olds);
      }
      if (mcp) return { refused: mcp.unclassified && held('mcp-unclassified') ? refuse('mcp-unclassified', input.tool_name) : null };
      const tool = input?.tool_input;
      if (Object.hasOwn(WORKFLOWS, input?.tool_name)) {
        const { rule, reads } = WORKFLOWS[input.tool_name]!;
        return { refused: !reads.has(tool?.operation) && held(rule) ? refuse(rule, input.tool_name) : null };
      }
      if (input?.tool_name === 'manage_task' && TASK_READS.has(tool?.operation)) return { refused: null };
      targets = tool !== null && typeof tool === 'object' ? writeTargets(input?.tool_name, tool) : [];
      if (decision.source) decision.source.paths = targets;
      // Each hooked tool names a shell command or the files it writes; Claude Code's Monitor may open a WebSocket in place of a command.
      const read = HARMLESS.has(input?.tool_name) || (targets.length > 0 && !SHELL_TOOLS.has(input?.tool_name)) || typeof tool?.command === 'string' || typeof tool?.patchText === 'string' || (input?.tool_name === 'Monitor' && tool?.command === undefined && Object(tool?.ws) === tool?.ws);
      if (!read) throw new Error(TYPES.has(input?.tool_name) ? 'it types into a running program, which the guard cannot see; give the whole command, with its input, to a new shell call' : 'the call names no command and no file');
      const keys = disk();
      const rule = writesOwnerFile(targets, folder, env, keys) ?? switchedByFile(input?.tool_name, tool, folder, env, keys);
      return { refused: rule ? refuse(rule) : null };
    };
    // Why no call can wait for an answer, null where one can. The file left out may say that the user is away.
    const unanswerable = () => ('warning' in loaded || loaded.settings.leftOut.length ? 'a config file is refused' : options.asked === undefined ? unasked(agent, input?.permission_mode, env, { start: loaded.settings.mode, away: loaded.settings.features.away }) : options.asked ? null : '');
    // cedarloom issue checks labels itself, so a yes to the guard would change nothing.
    const unanswered = (rule: RuleId, [call]: string[][]) => (rule === 'cedarloom-owner-label' && call?.[1] === 'issue' ? 'cedarloom issue sets no such label for a session, whatever the answer' : unanswerable());
    // Judged again past each rule that asks or lets the call pass, as one that refuses wins over both, and one that asks over one that lets it pass.
    const past = new Set<RuleId>(), questions: string[] = [];
    for (;;) {
      holding((id) => !past.has(id) && ruleHolds(rules, id).answer !== 'off');
      const { refused, ...found } = await judge();
      Object.assign(decision, found);
      if (!refused) break;
      const { rule, calls = [], what } = refused, holds = ruleHolds(rules, rule), { answer, reason } = holds, { action: row } = RULES[rule];
      const met: Met = { rule, answer, layer: row && !('warning' in loaded) ? loaded.settings.actionLayers[row] : holds.layer, calls };
      const passable = !past.has(rule) && (answer === 'ask' || answer === 'allow');
      const stopped = !passable ? null : Date.now() > until ? 'the time for the rest of the check is over' : answer === 'ask' ? unanswered(rule, calls) : null;
      if (!passable || stopped !== null) return Object.assign(decision, { refused: { ...refused, text: refusalText(refused, holds, stopped) + (unplaced && PLACED.has(rule) ? HOW_PLACED : '') }, met: [met] });
      past.add(rule);
      decision.met.push(met);
      if (answer === 'ask') questions.push(`It asks before ${escaped(what ?? '')}.${reason === null ? '' : ` The owner's reason: "${reason}"`} [${rule}]`);
    }
    const judged = [...(typeof command === 'string' ? [{ command }] : []), ...(targets.length || typeof command !== 'string' ? [{ paths: targets }] : [])];
    const own = 'warning' in loaded || options.everyRule ? [] : judged.flatMap((call) => ownHits(loaded.settings.own.filter(({ enabled }) => enabled), call, folder, env));
    const metBy = ({ rule: { id, action, layer }, calls }: (typeof own)[number]): Met => ({ rule: id, answer: action, layer, calls });
    // One that refuses wins over those that ask, of which one nobody can answer refuses too.
    const refusing = own.find(({ rule }) => rule.action === 'refuse'), stopped = refusing || !own.length ? null : unanswerable(), hit = refusing ?? (stopped === null ? undefined : own[0]);
    if (hit) return Object.assign(decision, { refused: refuseOwn(hit, stopped), met: [metBy(hit)], removals: [], edited: [], readied: [] });
    for (const one of own) {
      decision.met.push(metBy(one));
      questions.push(refuseOwn(one, null).asks);
    }
    if (questions.length) decision.question = `CedarLoom guard: your yes lets the whole call run. ${questions.join(' ')}`;
  } catch (error) {
    Object.assign(decision, failed(error));
  } finally {
    if (kept === undefined) delete process.env['CEDARLOOM_SHELL_FOLDER'];
    else process.env['CEDARLOOM_SHELL_FOLDER'] = kept;
  }
  return decision;
}

export async function runGuard(rawInput: string | (() => Promise<string>), options: GuardOptions = {}): Promise<{ stdout: string; stderr: string }> {
  const loaded = options.loaded ?? await hookConfig('guard', options.cwd ?? '.', options.env ?? process.env, true, options.locked);
  const stderr = 'warning' in loaded ? `${loaded.warning}\n` : '';
  const { locked } = options;
  if (!('warning' in loaded || guardOn(loaded.settings.features.guard, locked))) return { stdout: '', stderr };
  const { calls, line, source, origin, ...decision } = await decide(rawInput, loaded, options);
  // The plugin's own guard judges the same call and keeps these logs, unless the user config switches it off.
  const logs = locked === undefined || !('warning' in loaded || loaded.settings.features.guard);
  if (logs) try {
    // Each removal that passes by autonomy.actions.removals goes in the watcher log before it runs; a failed write refuses the command.
    // One the user is asked about first says so, as no hook sees the answer.
    const asked = decision.question !== null;
    for (const call of decision.removals) logRemoval(...removalTarget(call, origin), call, options.env, asked);
    for (const e of decision.edited) logBodyEdit(e.repo, e.n, e.change, options.env, asked);
    for (const pass of decision.readied) logReady(pass, options.env, asked);
  } catch (error) {
    Object.assign(decision, failed(error));
  }
  const { refused, question, met } = decision;
  // The action log only observes: a call it cannot classify changes no decision.
  try {
    const entries = source && logs ? actions(calls, line ?? '', source, refused !== null, met) : [], env = options.env ?? process.env;
    if (source && entries.length) logActions(entries, callerOf(agentOf(options.argv), source, origin, env), env);
  } catch { /* not logged */ }
  // The model gets the fixed notice, the user the warning with the error.
  const warned = 'warning' in loaded ? { systemMessage: loaded.warning } : {};
  const reason = refused ? `${refused.text}${'warning' in loaded ? ` ${loaded.notice}` : ''} [${refused.rule}]` : question;
  const answered = reason === null ? {} : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: refused ? 'deny' : 'ask', permissionDecisionReason: reason } };
  const stdout = reason !== null || 'warning' in loaded ? JSON.stringify({ ...warned, ...answered }) : '';
  return { stdout, stderr };
}
