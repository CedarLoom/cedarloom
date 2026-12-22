import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
const isFolder = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const inject = (context) => process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] }));
function runScript(script2, args2, input, folder) {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script2}`, import.meta.url)), ...args2], {
    cwd: folder,
    input: JSON.stringify(input),
    encoding: "utf8",
    timeout: 25e3,
    killSignal: "SIGKILL",
    windowsHide: true
  });
  process.stderr.write(run.stderr ?? "");
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`it exited with ${run.status ?? run.signal}`);
  return run.stdout.trim() ? JSON.parse(run.stdout) : {};
}
const [script, ...args] = process.argv.slice(2);
let event = "";
if (script === "--away") {
  try {
    const input = { hook_event_name: "UserPromptExpansion", command_name: "cedarloom:away", command_args: args.join(" "), cwd: process.cwd(), permission_mode: "default" };
    const line = runScript("hooks/ask/ask.mjs", ["--agent", "antigravity"], input, process.cwd()).hookSpecificOutput?.additionalContext;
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
    ...event === "PreToolUse" ? { tool_name: call?.name, tool_input: { command: call?.args?.CommandLine, file_path: call?.args?.Path, content: call?.args?.Append ? void 0 : call?.args?.Content, old_string: call?.args?.Target, new_string: call?.args?.Replacement }, permission_mode: "default" } : {}
  };
  const out = runScript(script, args, mapped, folder ?? process.cwd());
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
