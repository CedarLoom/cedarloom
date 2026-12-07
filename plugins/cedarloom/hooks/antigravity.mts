// Usage, as an Antigravity hook command: node ./hooks/antigravity.mts <script from the plugin folder> [<argument>...]
// Runs a hook script of the plugin with Antigravity's hook input mapped to the shape the script reads, in the agent's folder, and
// maps its output back: additionalContext to an injected system message, a deny to Antigravity's deny, and no decision to allow,
// which leaves the call to the default policy (Antigravity refuses a PreToolUse answer without a decision). Antigravity starts hook
// commands in the plugin folder and logs a non-zero exit as a hook error that lets the call through.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

const [script, ...args] = process.argv.slice(2);
const input = JSON.parse(await text(process.stdin));
const event = input?.hookEventName;
const call = input?.toolCall;
const mapped = {
  hook_event_name: event,
  session_id: input?.conversationId,
  transcript_path: input?.transcriptPath,
  cwd: input?.cwd,
  // Antigravity has one start event; the scripts match it as a start.
  ...(event === 'SessionStart' ? { source: 'startup' } : {}),
  // No input field tells an unattended run apart, so the question switch reads every session as one a person answers in.
  ...(event === 'PreToolUse' ? { tool_name: call?.name, tool_input: { command: call?.args?.CommandLine }, permission_mode: 'default' } : {}),
};
// The away state of Claude Code's marketplace install, so an away set there holds here too.
const data = process.env['CLAUDE_PLUGIN_DATA'] || join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'plugins', 'data', 'cedarloom-cedarloom');
const run = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], {
  cwd: typeof input?.cwd === 'string' ? input.cwd : process.cwd(),
  input: JSON.stringify(mapped),
  encoding: 'utf8',
  // CLAUDE_PID, inherited from a Claude Code shell, would name that process's window file; without it the switch follows the mode.
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDE_PID')), CLAUDE_PLUGIN_DATA: data, CLAUDE_CODE_ENTRYPOINT: 'antigravity' },
  timeout: 25_000,
  killSignal: 'SIGKILL',
  windowsHide: true,
});
process.stderr.write(run.stderr ?? '');
if (run.error || run.status !== 0) {
  process.exitCode = 1;
} else {
  const out = run.stdout.trim() ? JSON.parse(run.stdout) : {};
  const hook = out.hookSpecificOutput ?? {};
  // A warning meant for the user only, never the model, goes to the hook log.
  if (out.systemMessage) process.stderr.write(`${out.systemMessage}\n`);
  if (hook.permissionDecision === 'deny') process.stdout.write(JSON.stringify({ decision: 'deny', reason: hook.permissionDecisionReason }));
  else if (hook.additionalContext) process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: hook.additionalContext } }] }));
  else process.stdout.write(event === 'PreToolUse' ? '{"decision":"allow"}' : '{}');
}
