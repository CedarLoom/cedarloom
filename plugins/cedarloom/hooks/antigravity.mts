// Usage, as an Antigravity hook command: node ./hooks/antigravity.mts <script from the plugin folder> [<argument>...]
//   or, as the away skill's command from the agent's folder: node <plugin folder>/hooks/antigravity.mts --away [<span>|off]
// Runs a hook script of the plugin with Antigravity's hook input mapped to the shape the script reads, in the agent's folder, and
// maps its output back: additionalContext to an injected system message, a deny to Antigravity's deny, and no decision to allow,
// which leaves the call to the default policy (Antigravity refuses a PreToolUse answer without a decision). Antigravity starts hook
// commands in the plugin folder and logs a non-zero exit as a hook error that lets the call through, so a failed tool hook answers
// deny itself. At session start a failure, or an agent folder that does not exist, also reaches the session as a warning.
// --away runs the away command, which Antigravity has no prompt-expansion hook for, through the question switch's own hook logic,
// and prints its line.
import { once } from 'node:events';
import { statSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { Worker } from 'node:worker_threads';

const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const inject = (context: string) => process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] }));
// A hook script's run with input in folder: its stdout parsed, its stderr passed on; a failure throws. It runs on a thread of this
// process, which a script that never ends does not block, so the call is refused in time.
let hung = false;
async function runScript(script: string, args: string[], input: object, folder: string) {
  process.chdir(folder);
  // The config loader reads no input, and input a thread leaves unread keeps it running.
  const worker = new Worker(new URL(`../${script}`, import.meta.url), { argv: args, stdin: script !== 'packages/config/src/config.mts', stdout: true, stderr: true });
  worker.stderr.pipe(process.stderr, { end: false });
  worker.stdin?.end(JSON.stringify(input));
  const limit = AbortSignal.timeout(25_000);
  try {
    const [out, [status]] = await Promise.all([text(worker.stdout), once(worker, 'exit', { signal: limit })]);
    if (status !== 0) throw new Error(`it exited with ${status}`);
    return out.trim() ? JSON.parse(out) : {};
  } catch (error) {
    hung = limit.aborted;
    throw hung ? new Error('it did not end within 25 seconds') : error;
  }
}

const [script, ...args] = process.argv.slice(2);
let event = '';
if (script === '--away') {
  try {
    // A person types the skill's command, so the input reads as attended, as Antigravity's question switch reads every session.
    const input = { hook_event_name: 'UserPromptExpansion', command_name: 'cedarloom:away', command_args: args.join(' '), cwd: process.cwd(), permission_mode: 'default' };
    const line = (await runScript('hooks/ask/ask.mts', ['--agent', 'antigravity'], input, process.cwd())).hookSpecificOutput?.additionalContext;
    process.stdout.write(`${line ?? 'The away command changed nothing: the away feature is off.'}\n`);
  } catch (error) {
    process.stderr.write(`cedarloom: the away command failed (${(error as Error).message}); nothing changed.\n`);
    process.exitCode = 1;
  }
} else try {
  if (!script) throw new Error('usage: node hooks/antigravity.mts <hook script> [args]');
  const input = JSON.parse(await text(process.stdin));
  event = input?.hookEventName ?? '';
  const call = input?.toolCall;
  // The agent's folder, else a workspace folder; a missing one would fail every hook.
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
    // run_command's CommandLine is the shell command, write_file's and edit_file's Path the file the guard judges by the
    // text they give (https://antigravity.google/docs/hooks); appended text alone does not show the file, so it is left out.
    ...(event === 'PreToolUse' ? { tool_name: call?.name, tool_input: { command: call?.args?.CommandLine, file_path: call?.args?.Path, content: call?.args?.Append ? undefined : call?.args?.Content, old_string: call?.args?.Target, new_string: call?.args?.Replacement }, permission_mode: 'default' } : {}),
  };
  const out = await runScript(script, args, mapped, folder ?? process.cwd());
  const hook = out.hookSpecificOutput ?? {};
  // A warning meant for the user only, never the model, goes to the hook log.
  if (out.systemMessage) process.stderr.write(`${out.systemMessage}\n`);
  // A tool hook's answer needs a decision, so there a note stays in the hook log.
  const context = [...(event === 'SessionStart' ? notes : []), hook.additionalContext].filter(Boolean).join('\n');
  if (hook.permissionDecision === 'deny') process.stdout.write(JSON.stringify({ decision: 'deny', reason: hook.permissionDecisionReason }));
  else if (context) inject(context);
  else process.stdout.write(event === 'PreToolUse' ? '{"decision":"allow"}' : '{}');
} catch (error) {
  const failed = `cedarloom: the Antigravity hook ${script} failed (${(error as Error).message})`;
  if (event === 'SessionStart') {
    process.stderr.write(`${failed}; this session runs without it.\n`);
    inject(`${failed}; this session runs without it.`);
  } else {
    // A tool hook that cannot check the call refuses it, as Claude Code's onFailure block and OpenCode's block do.
    process.stderr.write(`${failed}, so the call is refused.\n`);
    process.stdout.write(JSON.stringify({ decision: 'deny', reason: `${failed}, so the call is refused.` }));
  }
}
// An exit waits for a thread that waits for a child process; the answer is written, so another program ends this process at once.
if (hung) process.execve!('/bin/sh', ['sh', '-c', `exit ${process.exitCode ?? 0}`]);
