// The question tool's switch for three hooks: SessionStart starts the session in the plugin option mode and says the state,
// UserPromptExpansion sets it for /cl-workflow:away, PreToolUse refuses while away or where nobody answers.
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { FORMS, HERE, QUEUE_LINE, SESSION, alone, away, awayUntil, everyone } from './window.mjs';
import { answerFlag, awayEnd, machineBy, machineEnd, machineFile, optionMode, processId, startsAway, windowDir, windowFile } from './window-file.mjs';
import { logFile, logRun } from './questions-log.mjs';

const dir = windowDir();
const file = windowFile();
const machine = machineFile();

// The permission modes a person can answer in. Any other value, a mode added later too, refuses until it is judged.
const ATTENDED = new Set(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions']);
// Why CLAUDE_CODE_ENTRYPOINT shows a session nobody may answer in, else null. SessionStart reads only this: its input has no permission mode.
// Claude Code sets it before hooks run and keeps a host's own name. Python Agent SDK: sdk-py over any value. TypeScript SDK: sdk-ts
// only where unset. claude -p: sdk-cli only where unset or cli, so a child of an IDE or orchestrator keeps the parent's value.
function unattendedEntrypoint() {
  const entrypoint = process.env.CLAUDE_CODE_ENTRYPOINT;
  if (!entrypoint) return 'CLAUDE_CODE_ENTRYPOINT is unset, which no Claude Code session leaves';
  if (/^sdk-/i.test(entrypoint)) return 'the session runs headless or under an Agent SDK (CLAUDE_CODE_ENTRYPOINT starts with sdk-)';
  return null;
}

// Whether no process has this id (ESRCH); a process of another user (EPERM) runs.
const quit = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
};
// The age after which a quit process's window file goes even while it holds an away: no session runs that long untouched.
const STALE = 30 * 86_400_000;
// A file another start removed meanwhile is not stale: it is gone.
const stale = (path, now) => now - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? now) > STALE;

// The entrypoints a person types in: the terminal and the hosts Claude Code 2.1.334 itself counts as attended. Off ends every session's
// away, so it sets nothing under any other entrypoint, a host that types prompts into the sessions it starts or one added later.
const TYPED = new Set(['cli', 'claude-vscode', 'claude-desktop', 'claude-desktop-3p', 'local-agent', 'local_agent', 'remote', 'remote_desktop', 'remote_mobile', 'remote_projects', 'remote_cowork', 'ssh-remote', 'claude-in-slack', 'claude_in_slack', 'claude-in-teams', 'claude-coworker', 'claude-coworker-terminal']);
const untyped = () => (TYPED.has(process.env.CLAUDE_CODE_ENTRYPOINT) ? null : `the session runs under CLAUDE_CODE_ENTRYPOINT "${process.env.CLAUDE_CODE_ENTRYPOINT}", which is no terminal or host a person types in`);

// Why the input shows a session nobody may answer in, else null.
function unattended(input) {
  const mode = input.permission_mode;
  if (mode === 'dontAsk') return 'the session runs in dontAsk mode, which asks nobody';
  if (!ATTENDED.has(mode)) return 'the hook input names no permission mode a person answers in';
  return unattendedEntrypoint();
}

// This session's away line, ending with the later of the machine-wide window, which it names with who set it, and the away the
// mode started this session in; null while here.
const awayLine = (now) => {
  const own = awayEnd(file, now);
  const all = machineEnd(now);
  if (all !== null) return `${away(Math.max(all, own ?? all), now)} ${everyone(machineBy())}`;
  return own === null ? null : away(own, now);
};
// The rule while away or where nobody answers, else null.
const refusal = (input, now) => {
  const line = awayLine(now);
  if (line) return line;
  const why = unattended(input);
  return why && alone(why);
};
const save = (window, path = file) => {
  mkdirSync(dir, { recursive: true });
  // A rename replaces the file whole, so another process never reads a half-written window, which would read as away until off.
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(window)}\n`);
  renameSync(temp, path);
};
const say = (event, fields) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, ...fields } }));

const input = await text(process.stdin).then(JSON.parse).catch(() => null);
const event = input?.hook_event_name;
const now = Date.now();
if (input === null || typeof input !== 'object' || Array.isArray(input)) {
  // Exit 2 refuses the question tool; onFailure "block" also refuses it when the hook cannot start.
  process.stderr.write('CedarLoom ask hook: the hook input is no JSON object.\n');
  process.exitCode = 2;
} else if (event === 'PreToolUse') {
  const reason = refusal(input, now);
  if (reason) say(event, { permissionDecision: 'deny', permissionDecisionReason: reason });
} else if (event === 'SessionStart') {
  const mode = optionMode();
  let note = '';
  // A new process or a resumed conversation starts in the mode. A quit process's file goes too, unless it holds an away and is
  // younger than STALE: a live session in another process id namespace keeps it.
  if (input.source === 'startup' || input.source === 'resume') {
    if (dir) {
      rmSync(file, { force: true });
      let entries = [];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { /* no window was ever written */ }
      // Window files only: rmSync without recursive throws on a folder.
      for (const entry of entries) {
        const pid = /^(\d+)\.json$/.exec(entry.name)?.[1];
        const path = join(dir, entry.name);
        if (entry.isFile() && pid && quit(Number(pid)) && (awayEnd(path, now) === null || stale(path, now))) rmSync(path, { force: true });
      }
    }
    // A start that cannot write the state still ends away: with no file, awayEnd reads a mode other than here as away.
    if (startsAway(mode)) {
      if (mode.trim().toLowerCase() !== 'away') note = ` The plugin option mode reads "${mode}", which is not here, so the session started away.`;
      if (!dir) throw new Error('the plugin has no data folder (CLAUDE_PLUGIN_DATA), so the session cannot keep its away state');
      save({ awayUntil: SESSION });
    }
  }
  const why = unattendedEntrypoint();
  say(event, { additionalContext: `${awayLine(now) ?? (why ? alone(why) : HERE)}${note}` });
} else if (event === 'UserPromptExpansion' && input.command_name === 'cl-workflow:away') {
  const args = String(input.command_args ?? '');
  const end = awayUntil(args, now);
  if (end === undefined) {
    say(event, { additionalContext: `/cl-workflow:away read no span in "${args}", so nothing changed: use ${FORMS}.` });
  } else if (!machine) {
    throw new Error('the plugin has no data folder (CLAUDE_PLUGIN_DATA), so /cl-workflow:away cannot keep its state');
  } else if (end !== null) {
    // Only off ends an away sooner, so another session that types a short span cannot open the question tool.
    // shortcut: two commands within the same milliseconds both read the old end, and the later rename wins, a shorter span too;
    // a lock file would close it, once that is seen.
    const current = machineEnd(now);
    if (current !== null && end < current) {
      say(event, { additionalContext: `/cl-workflow:away ${args.trim()} would end before the current away, so nothing changed. ${awayLine(now)}` });
    } else {
      // Going away first drops every session's answer flag, so only an off typed after it grants one, in the session it is typed in.
      mkdirSync(dir, { recursive: true });
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isFile() && /^\d+\.json$/.test(entry.name) && answerFlag(path)) rmSync(path, { force: true });
      }
      save({ awayUntil: end === Infinity ? SESSION : new Date(end).toISOString(), by: `${input.cwd ?? '?'}, process ${processId()}` }, machine);
      say(event, { additionalContext: awayLine(now) });
    }
  } else {
    // A command expands alike when typed, piped to claude -p or sent as a stream-json message, and no field of this input tells
    // them apart. So off changes nothing where the input shows an unattended session or the entrypoint is none a person types in,
    // role-guard.mjs refuses a launch that names it, and the log shows each run to the next one.
    const refused = unattended(input) ?? untyped();
    const log = (flag) => logRun(logFile(dir), { time: new Date(now).toISOString(), session: input.session_id ?? null, folder: input.cwd ?? null, mode: input.permission_mode ?? null, entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT ?? null, pid: processId(), flag });
    if (refused) {
      log(false);
      say(event, { additionalContext: `/cl-workflow:away off set no answer flag and changed nothing: ${refused}. Typed into an interactive terminal session, it can set the flag. ${refusal(input, now)}` });
    } else {
      // An attended off ends the away of every session. The flag lets this session, and no other, write answers into the local
      // question queue (role-guard.mjs).
      rmSync(machine, { force: true });
      save({ answers: true });
      // A run logs as one that set the flag only once the flag is written; where the log cannot be written, the flag goes again.
      let earlier;
      try {
        earlier = log(true);
      } catch (error) {
        rmSync(file, { force: true });
        throw error;
      }
      say(event, { additionalContext: `${HERE}\n${QUEUE_LINE}\n${earlier}` });
    }
  }
}
