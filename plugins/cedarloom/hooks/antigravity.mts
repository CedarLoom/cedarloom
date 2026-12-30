// Usage, as an Antigravity hook command: node ./hooks/antigravity.mts <script from the plugin folder> [<argument>...]
//   or, as the away skill's command from the agent's folder: node <plugin folder>/hooks/antigravity.mts --away [<span>|off]
// Runs a hook script of the plugin with Antigravity's hook input mapped to the shape the script reads, in the agent's folder, and
// maps its output back: additionalContext to an injected system message, a deny to Antigravity's deny, and no decision to allow,
// which leaves the call to the default policy (Antigravity refuses a PreToolUse answer without a decision). Antigravity starts hook
// commands in the plugin folder and logs a non-zero exit as a hook error that lets the call through, so a failed tool hook answers
// deny itself. At session start a failure, or an agent folder that does not exist, also reaches the session as a warning.
// --away runs the away command, which Antigravity has no prompt-expansion hook for, through the question switch's own hook logic,
// and prints its line.
import { statSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { endNow, hung, runScript } from './script-thread.mts';

// An MCP call as the guard reads it: call_mcp_tool names the server and the tool, and gives the tool's input as an object or its JSON text; with eager
// loading each MCP tool has a name of its own, mcp_<server>_<tool>. Null for another tool.
function mcpCall(name: unknown, args: Record<string, unknown> | undefined): { tool_name: string; tool_input: unknown } | null {
  if (name === 'call_mcp_tool') {
    if (typeof args?.['ToolName'] !== 'string') throw new Error('the call_mcp_tool call names no tool');
    const given = args['Arguments'];
    return { tool_name: `mcp__${String(args['ServerName'] ?? '')}__${args['ToolName']}`, tool_input: typeof given === 'string' ? JSON.parse(given || '{}') : given };
  }
  return typeof name === 'string' && name.startsWith('mcp_') ? { tool_name: `mcp__${name.slice('mcp_'.length)}`, tool_input: args } : null;
}
const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const inject = (context: string) => process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] }));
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
    // manage_task's Action tells text typed into a running command from a read of it.
    ...(event === 'PreToolUse' ? { ...(mcpCall(call?.name, call?.args) ?? { tool_name: call?.name, tool_input: { command: call?.args?.CommandLine, file_path: call?.args?.Path, content: call?.args?.Append ? undefined : call?.args?.Content, old_string: call?.args?.Target, new_string: call?.args?.Replacement, operation: call?.args?.Action } }), permission_mode: 'default' } : {}),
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
if (hung) endNow();
