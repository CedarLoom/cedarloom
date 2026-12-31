import { statSync } from "node:fs";
import { text } from "node:stream/consumers";
import { endNow, hung, runScript } from "./script-thread.mjs";
function mcpCall(name, args2) {
  if (name === "call_mcp_tool") {
    if (typeof args2?.["ToolName"] !== "string") throw new Error("the call_mcp_tool call names no tool");
    const given = args2["Arguments"];
    return { tool_name: `mcp__${String(args2["ServerName"] ?? "")}__${args2["ToolName"]}`, tool_input: typeof given === "string" ? JSON.parse(given || "{}") : given };
  }
  return typeof name === "string" && name.startsWith("mcp_") ? { tool_name: `mcp__${name.slice("mcp_".length)}`, tool_input: args2 } : null;
}
const isFolder = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const inject = (context) => process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] }));
const [script, ...args] = process.argv.slice(2);
let event = "";
if (script === "--away") {
  try {
    const input = { hook_event_name: "UserPromptExpansion", command_name: "cedarloom:away", command_args: args.join(" "), cwd: process.cwd(), permission_mode: "default" };
    const line = (await runScript("hooks/ask/ask.mjs", ["--agent", "antigravity"], input, process.cwd())).hookSpecificOutput?.additionalContext;
    process.stdout.write(`${line ?? "The away command changed nothing: the away feature is off."}
`);
  } catch (error) {
    process.stderr.write(`cedarloom: the away command failed (${error.message}); nothing changed.
`);
    process.exitCode = 1;
  }
} else try {
  if (!script) throw new Error("usage: node hooks/antigravity.mjs <hook script> [args]");
  const input = JSON.parse(await text(process.stdin));
  event = input?.hookEventName ?? "";
  const call = input?.toolCall;
  const folders = [input?.cwd, ...Array.isArray(input?.workspacePaths) ? input.workspacePaths : []].filter((f) => typeof f === "string" && f !== "");
  const folder = folders.find(isFolder);
  const notes = folders.length && !folder ? [`cedarloom: no agent folder exists (${folders.join(", ")}), so the project's cedarloom.json was not read.`] : [];
  for (const note of notes) process.stderr.write(`${note}
`);
  const mapped = {
    hook_event_name: event,
    session_id: input?.conversationId,
    transcript_path: input?.transcriptPath,
    cwd: folder ?? process.cwd(),
    // Antigravity has one start event; the scripts match it as a start.
    ...event === "SessionStart" ? { source: "startup" } : {},
    // No input field tells an unattended run apart, so the question switch reads every session as one a person answers in.
    // run_command's CommandLine is the shell command, write_file's and edit_file's Path the file the guard judges by the
    // text they give (https://antigravity.google/docs/hooks); appended text alone does not show the file, so it is left out.
    // manage_task's Action tells text typed into a running command from a read of it.
    ...event === "PreToolUse" ? { ...mcpCall(call?.name, call?.args) ?? { tool_name: call?.name, tool_input: { command: call?.args?.CommandLine, file_path: call?.args?.Path, content: call?.args?.Append ? void 0 : call?.args?.Content, old_string: call?.args?.Target, new_string: call?.args?.Replacement, operation: call?.args?.Action } }, permission_mode: "default" } : {}
  };
  const out = await runScript(script, args, mapped, folder ?? process.cwd());
  const hook = out.hookSpecificOutput ?? {};
  if (out.systemMessage) process.stderr.write(`${out.systemMessage}
`);
  const context = [...event === "SessionStart" ? notes : [], hook.additionalContext].filter(Boolean).join("\n");
  if (hook.permissionDecision === "deny") process.stdout.write(JSON.stringify({ decision: "deny", reason: hook.permissionDecisionReason }));
  else if (context) inject(context);
  else process.stdout.write(event === "PreToolUse" ? '{"decision":"allow"}' : "{}");
} catch (error) {
  const failed = `cedarloom: the Antigravity hook ${script} failed (${error.message})`;
  if (event === "SessionStart") {
    process.stderr.write(`${failed}; this session runs without it.
`);
    inject(`${failed}; this session runs without it.`);
  } else {
    process.stderr.write(`${failed}, so the call is refused.
`);
    process.stdout.write(JSON.stringify({ decision: "deny", reason: `${failed}, so the call is refused.` }));
  }
}
if (hung) endNow();
