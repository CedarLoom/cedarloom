// Usage, as a hook command: node ask.mts [--agent claude|codex|antigravity|opencode]
// The question tool's switch for four hooks: SessionStart starts the session in the mode setting and says the state while away or alone, and here on a resume, compaction or fork,
// UserPromptExpansion sets it for the away command, PreToolUse refuses while away or where nobody answers, and UserPromptSubmit starts
// the return once after an away span ended. On Codex, UserPromptSubmit sets it for a typed away command and says the away line
// at each other prompt while away.
// On an agent other than Claude Code, the state is the mode and the machine-wide file of Claude Code's marketplace install: no file per
// process, and no entrypoint that tells an unattended run apart.
import { type Dirent, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { dispatchedWorker } from '../../providers/session/dispatched.mts';
import { FORMS, HERE, SESSION, alone, away, awayUntil, everyone, returnLine } from './window.mts';
import { awayEnd, configSettings, machineEnd, machineFile, machineText, processId, startsAway, windowDir, windowFile } from './window-file.mts';

// The hook input fields this hook reads; JSON.parse gives them unchecked.
type HookInput = { hook_event_name?: string; permission_mode?: string; source?: string; command_name?: string; command_args?: unknown; cwd?: string; prompt?: unknown; agent_id?: unknown };
// The permission modes a person can answer in. Any other value, a mode added later too, refuses until it is judged.
const ATTENDED = new Set<string | undefined>(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions']);
// The question queue the return follows, named in the return line of a session where the away skill is not loaded.
const QUEUE = fileURLToPath(new URL('../../skills/away/references/queue.md', import.meta.url));
// The age after which a quit process's window file goes even while it holds an away: no session runs that long untouched.
const STALE = 30 * 86_400_000;
// The marker of a span whose return started, by its end in epoch ms.
const RETURNED = /^returned-\d+\.json$/;

// Whether no process has this id (ESRCH); a process of another user (EPERM) runs.
const quit = (pid: number) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
};
// A file another start removed meanwhile is not stale: it is gone.
const stale = (path: string, now: number) => now - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? now) > STALE;

export type AskRun = { stdout: string; stderr: string; status: number };

export async function runAsk(rawInput: string | (() => Promise<string>), options: { argv?: string[]; env?: NodeJS.ProcessEnv; now?: number } = {}): Promise<AskRun> {
  const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env) };
  const settings = configSettings(env);
  // Off while the feature away is off: no state, no refusal (and no stdin read).
  if (!settings.features.away) return { stdout: '', stderr: '', status: 0 };

  const { agent } = parseArgs({ args: options.argv ?? [], options: { agent: { type: 'string', default: 'claude' } } }).values;
  if (!['claude', 'codex', 'antigravity', 'opencode'].includes(agent)) throw new Error(`--agent ${agent}: must be claude, codex, antigravity or opencode`);
  if (agent !== 'claude') env['CLAUDE_PLUGIN_DATA'] ||= join(env['CLAUDE_CONFIG_DIR'] || join(env['HOME'] || env['USERPROFILE'] || homedir(), '.claude'), 'plugins', 'data', 'cedarloom-cedarloom');
  const dir = windowDir(env);
  // An inherited CLAUDE_PID, or this process's parent, could name a Claude Code process's file.
  const file = agent === 'claude' ? windowFile(env) : null;
  const machine = machineFile(env);
  const modeSetting = settings.mode;

  // Why CLAUDE_CODE_ENTRYPOINT shows a session nobody may answer in, else null. SessionStart reads only this: its input has no permission mode.
  // Claude Code sets it before hooks run and keeps a host's own name. Python Agent SDK: sdk-py over any value. TypeScript SDK: sdk-ts
  // only where unset. claude -p: sdk-cli only where unset or cli, so a child of an IDE or orchestrator keeps the parent's value.
  function unattendedEntrypoint() {
    if (agent !== 'claude') return null;
    const entrypoint = env['CLAUDE_CODE_ENTRYPOINT'];
    if (!entrypoint) return 'CLAUDE_CODE_ENTRYPOINT is unset, which no Claude Code session leaves';
    if (/^sdk-/i.test(entrypoint)) return 'the session runs headless or under an Agent SDK (CLAUDE_CODE_ENTRYPOINT starts with sdk-)';
    if (dispatchedWorker(env)) return 'the session is a dispatched worker, which no person answers in';
    return null;
  }

  // Why the input shows a session nobody may answer in, else null.
  function unattended(input: HookInput) {
    const mode = input.permission_mode;
    if (mode === 'dontAsk') return 'the session runs in dontAsk mode, which asks nobody';
    if (!ATTENDED.has(mode)) return 'the hook input names no permission mode a person answers in';
    return unattendedEntrypoint();
  }

  // This session's away line, ending with the later of the machine-wide window, which it names with who set it, and the away the
  // mode started this session in; null while here.
  const awayLine = (now: number) => {
    const own = awayEnd(file, now, modeSetting);
    const all = machineEnd(now, env);
    if (all !== null) return `${away(Math.max(all, own ?? all), now)} ${everyone(machineText('by', env))}`;
    return own === null ? null : away(own, now);
  };
  // The rule while away or where nobody answers, else null.
  const refusal = (input: HookInput, now: number) => {
    const line = awayLine(now);
    if (line) return line;
    const why = unattended(input);
    return why && alone(why);
  };
  const save = (window: object, path = file!) => {
    mkdirSync(dir!, { recursive: true, mode: 0o700 });
    // A rename replaces the file whole, so another process never reads a half-written window, which would read as away until off.
    const temp = `${path}.${process.pid}.tmp`;
    try {
      writeFileSync(temp, `${JSON.stringify(window)}\n`);
      renameSync(temp, path);
    } catch (error) {
      // The start cleanup removes only window files, so a temp file left here would stay. The write error is the one
      // reported, also when the cleanup fails too.
      try { rmSync(temp, { force: true }); } catch {}
      throw error;
    }
  };
  // The marker of the span ending at end whose return started, and whether the machine-wide span has one.
  const markerOf = (end: number) => join(dir!, `returned-${end}.json`);
  const returned = () => existsSync(markerOf(Date.parse(machineText('awayUntil', env) ?? '')));
  let stdout = '';
  let stderr = '';
  const say = (event: string, fields: object) => { stdout += JSON.stringify({ hookSpecificOutput: { hookEventName: event, ...fields } }); };

  let input: HookInput | null = null;
  try {
    const raw = typeof rawInput === 'function' ? await rawInput() : rawInput;
    input = JSON.parse(raw) as HookInput;
  } catch { input = null; }
  const event = input?.hook_event_name;
  const now = options.now ?? Date.now();
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    // Exit 2 refuses the question tool; onFailure "block" also refuses it when the hook cannot start.
    return { stdout: '', stderr: 'CedarLoom ask hook: the hook input is no JSON object.\n', status: 2 };
  }
  // Codex has no prompt-expansion event, so its prompt submit reads a typed away command as Claude Code's expansion gives it. A
  // subagent's first prompt (agent_id) comes from the model that spawned it, so it sets nothing.
  const typed = event === 'UserPromptSubmit' && agent === 'codex' && input.agent_id === undefined && typeof input.prompt === 'string' ? /^\$(?:cedarloom:)?away\b(.*)$/s.exec(input.prompt.trim()) : null;
  if (typed) input = { ...input, command_name: 'cedarloom:away', command_args: typed[1]!.trim() };
  if (event === 'PreToolUse') {
    const reason = refusal(input, now);
    if (reason) say(event, { permissionDecision: 'deny', permissionDecisionReason: reason });
  } else if (event === 'SessionStart') {
    // A new process or a resumed conversation starts in the mode. A quit process's file goes too, unless it holds an away and is
    // younger than STALE: a live session in another process id namespace keeps it.
    if (agent === 'claude' && (input.source === 'startup' || input.source === 'resume')) {
      if (dir) {
        rmSync(file!, { force: true });
        let entries: Dirent[] = [];
        try { entries = readdirSync(dir, { withFileTypes: true }); } catch { /* no window was ever written */ }
        // Window files only: rmSync without recursive throws on a folder.
        for (const entry of entries) {
          const [, pid] = /^(\d+)\.json$/.exec(entry.name) ?? [];
          const path = join(dir, entry.name);
          if (entry.isFile() && pid && quit(Number(pid)) && (awayEnd(path, now, modeSetting) === null || stale(path, now))) rmSync(path, { force: true });
        }
      }
      // A start that cannot write the state still ends away: with no file, awayEnd reads the mode away as away.
      if (startsAway(modeSetting)) {
        if (!dir) throw new Error('the plugin has no data folder (CLAUDE_PLUGIN_DATA), so the session cannot keep its away state');
        save({ awayUntil: SESSION });
      } else if (dir) {
        // The start's state, so a mode changed later in cedarloom.json does not take this running session away.
        save({ here: true });
      }
    }
    const why = unattendedEntrypoint();
    // A resumed, compacted or forked conversation may still hold an earlier away line, so here says so there.
    const line = awayLine(now) ?? (why && alone(why)) ?? (['resume', 'compact', 'fork'].includes(input.source ?? '') ? HERE : null);
    if (line) say(event, { additionalContext: line });
  } else if ((event === 'UserPromptExpansion' || (event === 'UserPromptSubmit' && typed)) && input.command_name === 'cedarloom:away') {
    const args = String(input.command_args ?? '');
    const end = awayUntil(args, now);
    if (end === undefined) {
      say(event, { additionalContext: `The away command read no span in "${args}", so nothing changed: use ${FORMS}.` });
    } else if (!machine) {
      throw new Error('the plugin has no data folder (CLAUDE_PLUGIN_DATA), so the away command cannot keep its state');
    } else if (end !== null) {
      // Only off ends an away sooner, so another session that types a short span cannot open the question tool.
      // shortcut: two commands within the same milliseconds both read the old end, and the later rename wins, a shorter span too;
      // a lock file would close it, once that is seen.
      const current = machineEnd(now, env);
      if (current !== null && end < current) {
        say(event, { additionalContext: `The away command with ${args.trim()} would end before the current away, so nothing changed. ${awayLine(now)}` });
      } else {
        // A new away begins now and takes the returns of earlier spans away; one that extends the current away keeps its start, none
        // where the file it extends has none. The process that types it gets the return when a span ends.
        const since = current === null ? new Date(now).toISOString() : machineText('since', env);
        save({ awayUntil: end === Infinity ? SESSION : new Date(end).toISOString(), since: since ?? undefined, process: processId(env), by: `${input.cwd ?? '?'}, process ${processId(env)}` }, machine);
        if (current === null) for (const name of readdirSync(dir!)) if (RETURNED.test(name)) rmSync(join(dir!, name), { force: true });
        say(event, { additionalContext: awayLine(now) });
      }
    } else {
      // A command expands alike when typed, piped to claude -p or sent as a stream-json message, and no field of this input tells
      // them apart. So off changes nothing where the input shows an unattended session. A session a host types prompts into, such as
      // another host's worker, reads as attended; a dispatched worker does not.
      // On another agent the mode away is the only sign of a run nobody watches, so off there changes nothing.
      const refused = unattended(input) ?? (agent !== 'claude' && startsAway(modeSetting) ? 'the mode setting is away, which on this agent marks a run nobody watches' : null);
      if (refused) {
        say(event, { additionalContext: `The away command's off changed nothing: ${refused}.${agent === 'claude' ? ' Typed into an interactive terminal session, it ends the away.' : ''} ${refusal(input, now)}` });
      } else {
        // An attended off ends the away of every session, and the away the mode started this one in. The start it names is that of
        // an away that lasts or whose ended span had no return yet, else none.
        const since = machineEnd(now, env) !== null || !returned() ? machineText('since', env) : null;
        rmSync(machine, { force: true });
        if (file) save({ here: true });
        say(event, { additionalContext: `${HERE}\n${returnLine(since)}` });
      }
    }
  } else if (event === 'UserPromptSubmit' && agent === 'codex') {
    // Codex runs no question switch, so each prompt carries the away line while away: an away set during the session reaches it.
    const line = awayLine(now);
    if (line) say(event, { additionalContext: line });
  } else if (event === 'UserPromptSubmit' && agent === 'claude' && machineText('process', env) === processId(env) && !unattended(input) && awayLine(now) === null
    && !(typeof input.prompt === 'string' && /^\/(cedarloom:)?away\b/.test(input.prompt.trim()))) {
    // After a span ended, the next prompt of the session that set it starts the return, once: workers, loops in other sessions and
    // messages to them never take it. It writes only the span's marker, so no away ends or shortens here; the away command itself
    // brings its own line. shortcut: a scheduled task or /loop turn in that same session takes it too; off asks the queue any time.
    const end = Date.parse(machineText('awayUntil', env) ?? '');
    if (dir && end <= now) {
      try {
        writeFileSync(markerOf(end), '{}\n', { flag: 'wx' });
        say(event, { additionalContext: returnLine(machineText('since', env), QUEUE) });
      } catch (error) {
        // The return is a reminder: a marker it cannot write leaves it to off, without failing the prompt.
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') stderr += `CedarLoom ask hook: the return was not started: ${(error as Error).message}\n`;
      }
    }
  }
  return { stdout, stderr, status: 0 };
}
