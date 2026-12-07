// Usage, as an Antigravity hook command: node ./hooks/antigravity.mts <script from the plugin folder> [<argument>...]
// Runs a hook script of the plugin with Antigravity's hook input mapped to the shape the script reads, in the agent's folder, and
// maps its output back: additionalContext to an injected system message, a deny to Antigravity's deny, and no decision to allow,
// which leaves the call to the default policy (Antigravity refuses a PreToolUse answer without a decision). Antigravity starts hook
// commands in the plugin folder and logs a non-zero exit as a hook error that lets the call through. At session start a failure, or
// an agent folder that does not exist, also reaches the session as a warning.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const inject = (context: string) => process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] }));

const [script, ...args] = process.argv.slice(2);
let event = '';
try {
  if (!script) throw new Error('usage: node hooks/antigravity.mts <hook script> [args]');
  const input = JSON.parse(await text(process.stdin));
  event = input?.hookEventName ?? '';
  const call = input?.toolCall;
  // The agent's folder, else a workspace folder; a missing one would fail the start of every hook (spawnSync reports it as ENOENT).
  const folders = [input?.cwd, ...(Array.isArray(input?.workspacePaths) ? input.workspacePaths : [])].filter((f): f is string => typeof f === 'string' && f !== '');
  const folder = folders.find(isFolder);
  const notes = folders.length && !folder ? [`cedarloom: no agent folder exists (${folders.join(', ')}), so the project's cedarloom.json was not read.`] : [];
  for (const note of notes) process.stderr.write(`${note}\n`);
  const mapped = {
    hook_event_name: event,
    session_id: input?.conversationId,
    transcript_path: input?.transcriptPath,
    cwd: folder ?? process.cwd(),
    // Antigravity has one start event; the scripts match it as a start.
    ...(event === 'SessionStart' ? { source: 'startup' } : {}),
    // No input field tells an unattended run apart, so the question switch reads every session as one a person answers in.
    ...(event === 'PreToolUse' ? { tool_name: call?.name, tool_input: { command: call?.args?.CommandLine }, permission_mode: 'default' } : {}),
  };
  // The away state of Claude Code's marketplace install, so an away set there holds here too.
  const data = process.env['CLAUDE_PLUGIN_DATA'] || join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'plugins', 'data', 'cedarloom-cedarloom');
  const run = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], {
    cwd: folder ?? process.cwd(),
    input: JSON.stringify(mapped),
    encoding: 'utf8',
    // A CLAUDE_PID no window file has, so the switch follows the mode: an inherited one, or the adapter's process id, could name a
    // Claude Code process's file.
    env: { ...process.env, CLAUDE_PID: 'antigravity', CLAUDE_PLUGIN_DATA: data, CLAUDE_CODE_ENTRYPOINT: 'antigravity' },
    timeout: 25_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
  process.stderr.write(run.stderr ?? '');
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`it exited with ${run.status ?? run.signal}`);
  const out = run.stdout.trim() ? JSON.parse(run.stdout) : {};
  const hook = out.hookSpecificOutput ?? {};
  // A warning meant for the user only, never the model, goes to the hook log.
  if (out.systemMessage) process.stderr.write(`${out.systemMessage}\n`);
  // A tool hook's answer needs a decision, so there a note stays in the hook log.
  const context = [...(event === 'SessionStart' ? notes : []), hook.additionalContext].filter(Boolean).join('\n');
  if (hook.permissionDecision === 'deny') process.stdout.write(JSON.stringify({ decision: 'deny', reason: hook.permissionDecisionReason }));
  else if (context) inject(context);
  else process.stdout.write(event === 'PreToolUse' ? '{"decision":"allow"}' : '{}');
} catch (error) {
  const warning = `cedarloom: the Antigravity hook ${script} failed (${(error as Error).message}); this session runs without it.`;
  process.stderr.write(`${warning}\n`);
  if (event === 'SessionStart') inject(warning);
  else process.exitCode = 1;
}
