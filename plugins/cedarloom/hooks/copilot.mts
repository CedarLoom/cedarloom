// Usage, as a Copilot CLI hook command: node "$PLUGIN_ROOT/hooks/copilot.mts" <event>[:<source>|...] <script from the plugin folder> [<argument>...]
//   or, as the away skill's command from the agent's folder: node <plugin folder>/hooks/copilot.mts --away [<span>|off]
// Runs a hook script of the plugin with Copilot's hook input mapped to the shape the script reads, in the session's folder, and maps its
// output back (https://docs.github.com/en/copilot/reference/hooks-reference). Copilot's input does not name its event, and sessionStart
// takes no matcher, so the command gives both. A call the script does not refuse gets no answer: allow would skip Copilot's own
// approval prompt. Copilot lets a call through when its hook times out, so this process answers before the timeoutSec of the hook file;
// a tool hook that fails or does not end refuses the call, and a start hook that does tells the session.
// Copilot's shell keeps its folder from one call to the next, and the input names the session's alone, so the scripts get
// CEDARLOOM_SHELL_FOLDER=kept (packages/guard/src/owner-files.mts lostFolder), and a refusal that may rest on it says how to name the folder.
// --away runs the away command, which Copilot has no prompt-expansion hook for, through the question switch's own hook logic, and prints
// its line.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

const LIMIT = 25_000;
type Output = { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string; permissionDecision?: string; permissionDecisionReason?: string } };

// A process of its own per script: one that blocks this process, as on a git call, would stop the LIMIT timer too, and Copilot lets a call through when its hook times out.
// A hook script's run with input in folder: its stdout parsed, its stderr passed on; a failure throws.
async function runScript(script: string, args: string[], input: object, folder: string): Promise<Output> {
  const child = spawn(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], { cwd: folder, env: { ...process.env, CEDARLOOM_SHELL_FOLDER: 'kept' }, stdio: 'pipe', windowsHide: true });
  child.stderr.pipe(process.stderr, { end: false });
  // A script that reads no input closes it early.
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(input));
  const [out, [status]] = await Promise.all([text(child.stdout), once(child, 'close')]);
  if (status !== 0) throw new Error(`it exited with ${status}`);
  return out.trim() ? JSON.parse(out) as Output : {};
}

const PATCH = '*** Begin Patch';
// The tool call as the scripts read it. toolArgs is an object or its JSON text, and for apply_patch also the patch itself. A call that
// does not show what the guard judges throws. GitHub documents the path of a file tool, not the names of its texts, so the guard reads
// none and refuses a change to a host settings file.
function toolCall(name: unknown, given: unknown): { tool_name: string; tool_input: object } {
  let args = given;
  if (typeof given === 'string') try { args = JSON.parse(given); } catch { /* a patch */ }
  const fields = args !== null && typeof args === 'object' ? args as Record<string, unknown> : {};
  switch (name) {
    case 'bash': case 'powershell':
      if (typeof fields['command'] !== 'string') throw new Error(`the ${name} call names no command`);
      return { tool_name: name === 'bash' ? 'Bash' : 'PowerShell', tool_input: { command: fields['command'] } };
    case 'create': case 'edit': case 'str_replace_editor':
      if (typeof fields['path'] !== 'string') throw new Error(`the ${name} call names no path`);
      return { tool_name: name === 'create' ? 'Write' : 'Edit', tool_input: { file_path: fields['path'] } };
    case 'apply_patch': {
      const patches = [args, ...Object.values(fields)].filter((v): v is string => typeof v === 'string' && v.includes(PATCH));
      if (!patches.length) throw new Error('the apply_patch call holds no patch');
      return { tool_name: name, tool_input: { command: patches.join('\n') } };
    }
    case 'ask_user': return { tool_name: 'AskUserQuestion', tool_input: fields };
    default: throw new Error(`the tool ${String(name)} is unknown`);
  }
}

const [first = '', script = '', ...args] = process.argv.slice(2);
if (first === '--away') {
  try {
    // A person types the skill's command, so the input reads as attended, as Copilot's question switch reads every session.
    const input = { hook_event_name: 'UserPromptExpansion', command_name: 'cedarloom:away', command_args: [script, ...args].join(' ').trim(), cwd: process.cwd(), permission_mode: 'default' };
    const line = (await runScript('hooks/ask/ask.mts', ['--agent', 'copilot'], input, process.cwd())).hookSpecificOutput?.additionalContext;
    process.stdout.write(`${line ?? 'The away command changed nothing: the away feature is off.'}\n`);
  } catch (error) {
    process.stderr.write(`cedarloom: the away command failed (${(error as Error).message}); nothing changed.\n`);
    process.exitCode = 1;
  }
} else {
  const [event = '', sources] = first.split(':');
  const fail = (cause: string) => {
    const failed = `cedarloom: the Copilot hook ${script} failed (${cause}), so ${event === 'preToolUse' ? 'the call is refused' : 'this session runs without it'}.`;
    process.stderr.write(`${failed}\n`);
    process.stdout.write(JSON.stringify(event === 'preToolUse' ? { permissionDecision: 'deny', permissionDecisionReason: failed } : { additionalContext: failed }));
    // Not the end of a script that still runs, or of input that never ends.
    process.exit(0);
  };
  setTimeout(() => fail(`it did not end within ${LIMIT / 1000} seconds`), LIMIT).unref();
  try {
    const input = JSON.parse(await text(process.stdin)) as { sessionId?: unknown; cwd?: unknown; source?: unknown; agentName?: unknown; toolName?: unknown; toolArgs?: unknown };
    if (typeof input.cwd !== 'string') throw new Error('its input names no folder');
    // A session that replaces another in the same process starts as Claude Code's does after /clear.
    const source = input.source === 'new' ? 'clear' : input.source;
    if (!sources || sources.split('|').includes(String(source))) {
      const out = await runScript(script, args, {
        hook_event_name: event.charAt(0).toUpperCase() + event.slice(1),
        session_id: input.sessionId,
        cwd: input.cwd,
        ...(event === 'sessionStart' ? { source } : {}),
        ...(event === 'subagentStart' ? { agent_type: input.agentName } : {}),
        // No input field tells an unattended run apart, so the question switch reads every session as one a person answers in.
        ...(event === 'preToolUse' ? { ...toolCall(input.toolName, input.toolArgs), permission_mode: 'default' } : {}),
      }, input.cwd);
      const { additionalContext, permissionDecision, permissionDecisionReason } = out.hookSpecificOutput ?? {};
      // A warning meant for the user only, never the model, goes to the hook log.
      if (out.systemMessage) process.stderr.write(`${out.systemMessage}\n`);
      if (permissionDecision === 'deny') {
        const placed = ['bash', 'powershell'].includes(String(input.toolName)) && /\[(?:git-push-unread|guard-files|guard-switch|guard-shell|owner-files)\]$| paths\), so it is refused/.test(permissionDecisionReason ?? '');
        const hint = placed ? ` Copilot's shell keeps its folder between calls, so the guard cannot tell where a relative path leads: if the command works on other files, start it with cd and the absolute path of their folder, such as cd ${JSON.stringify(input.cwd)} && ...` : '';
        process.stdout.write(JSON.stringify({ permissionDecision, permissionDecisionReason: `${permissionDecisionReason ?? ''}${hint}` }));
      }
      else if (additionalContext && event !== 'preToolUse') process.stdout.write(JSON.stringify({ additionalContext }));
    }
  } catch (error) {
    fail((error as Error).message);
  }
}
