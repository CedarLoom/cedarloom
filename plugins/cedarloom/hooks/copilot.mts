// Usage, as a Copilot CLI hook command: node "$PLUGIN_ROOT/hooks/copilot.mts" <event>[:<source>|...] <script from the plugin folder> [<argument>...]
//   or, as the away skill's command from the agent's folder: node <plugin folder>/hooks/copilot.mts --away [<span>|off]
// Runs a hook script of the plugin with Copilot's hook input mapped to the shape the script reads, in the session's folder, and maps its
// output back (https://docs.github.com/en/copilot/reference/hooks-reference). Copilot's input does not name its event, and sessionStart
// takes no matcher, so the command gives both. A call the script does not refuse gets no answer: allow would skip Copilot's own
// approval prompt. Copilot lets a call through when its hook times out, so this process answers before the timeoutSec of the hook file;
// a tool hook that fails or does not end refuses the call, and a start hook that does tells the session.
// Each bash call starts in the session's folder, which the input names, but one that names a shell (shellId) starts where that shell was made,
// and PowerShell's is not tried: for these the scripts get CEDARLOOM_SHELL_FOLDER=kept (packages/guard/src/owner-files.mts lostFolder), and a
// refusal that may rest on it says how to name the folder.
// --away runs the away command, which Copilot has no prompt-expansion hook for, through the question switch's own hook logic, and prints
// its line.
import { text } from 'node:stream/consumers';
import { endNow, runScript } from './script-thread.mts';

const LIMIT = 25_000;

const PATCH = '*** Begin Patch';
// The tool call as the scripts read it. toolArgs is an object or its JSON text, and for apply_patch also the patch itself. A call that
// does not show what the guard judges throws. GitHub documents the path of a file tool, not the names of its texts, so the guard reads
// none and refuses a change to a host settings file.
function toolCall(name: unknown, given: unknown): { tool_name: string; tool_input: object; lost?: boolean } {
  let args = given;
  if (typeof given === 'string') try { args = JSON.parse(given); } catch { /* a patch */ }
  const fields = args !== null && typeof args === 'object' ? args as Record<string, unknown> : {};
  switch (name) {
    case 'bash': case 'powershell':
      if (typeof fields['command'] !== 'string') throw new Error(`the ${name} call names no command`);
      return { tool_name: name === 'bash' ? 'Bash' : 'PowerShell', tool_input: { command: fields['command'] }, lost: name !== 'bash' || fields['shellId'] !== undefined };
    case 'create': case 'edit': case 'str_replace_editor':
      if (typeof fields['path'] !== 'string') throw new Error(`the ${name} call names no path`);
      return { tool_name: name === 'create' ? 'Write' : 'Edit', tool_input: { file_path: fields['path'] } };
    case 'apply_patch': {
      const patches = [args, ...Object.values(fields)].filter((v): v is string => typeof v === 'string' && v.includes(PATCH));
      if (!patches.length) throw new Error('the apply_patch call holds no patch');
      return { tool_name: name, tool_input: { command: patches.join('\n') } };
    }
    // GitHub documents no argument of these, so the guard judges them by name (packages/guard/src/guard-core.mts).
    case 'write_bash': case 'write_powershell': case 'stop_bash': case 'stop_powershell': case 'task': case 'write_agent': return { tool_name: name, tool_input: {} };
    case 'run_dynamic_workflow': case 'dynamic_workflows_manage': return { tool_name: name, tool_input: fields };
    case 'ask_user': return { tool_name: 'AskUserQuestion', tool_input: fields };
    default:
      // An MCP tool is <server>-<tool>, and its server's name may hold a hyphen too.
      if (typeof name === 'string' && name.includes('-')) return { tool_name: `mcp__${name}`, tool_input: args as object };
      throw new Error(`the tool ${String(name)} is unknown`);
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
    endNow();
  };
  setTimeout(() => fail(`it did not end within ${LIMIT / 1000} seconds`), LIMIT).unref();
  try {
    const input = JSON.parse(await text(process.stdin)) as { sessionId?: unknown; cwd?: unknown; source?: unknown; agentName?: unknown; toolName?: unknown; toolArgs?: unknown };
    if (typeof input.cwd !== 'string') throw new Error('its input names no folder');
    // A session that starts with a prompt, as a worker's, or replaces another in the same process: every hook that runs on startup runs on clear too.
    const source = input.source === 'new' ? 'clear' : input.source;
    if (!sources || sources.split('|').includes(String(source))) {
      const { lost, ...call }: Partial<ReturnType<typeof toolCall>> = event === 'preToolUse' ? toolCall(input.toolName, input.toolArgs) : {};
      const out = await runScript(script, args, {
        hook_event_name: event.charAt(0).toUpperCase() + event.slice(1),
        session_id: input.sessionId,
        cwd: input.cwd,
        ...(event === 'sessionStart' ? { source } : {}),
        ...(event === 'subagentStart' ? { agent_type: input.agentName } : {}),
        // No input field tells an unattended run apart, so the question switch reads every session as one a person answers in.
        ...(event === 'preToolUse' ? { ...call, permission_mode: 'default' } : {}),
      }, input.cwd, { CEDARLOOM_SHELL_FOLDER: lost ? 'kept' : '' });
      const { additionalContext, permissionDecision, permissionDecisionReason } = out.hookSpecificOutput ?? {};
      // A warning meant for the user only, never the model, goes to the hook log.
      if (out.systemMessage) process.stderr.write(`${out.systemMessage}\n`);
      if (permissionDecision === 'deny') {
        const placed = lost && /\[(?:git-push-unread|guard-files|guard-switch|guard-shell|owner-files)\]$| paths\), so it is refused/.test(permissionDecisionReason ?? '');
        const hint = placed ? ` This shell may start in another folder than the session's, so the guard cannot tell where a relative path leads: if the command works on other files, start it with cd and the absolute path of their folder, such as cd ${JSON.stringify(input.cwd)} && ...` : '';
        process.stdout.write(JSON.stringify({ permissionDecision, permissionDecisionReason: `${permissionDecisionReason ?? ''}${hint}` }));
      }
      else if (additionalContext && event !== 'preToolUse') process.stdout.write(JSON.stringify({ additionalContext }));
    }
  } catch (error) {
    fail((error as Error).message);
  }
}
