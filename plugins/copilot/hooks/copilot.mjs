import { text } from "node:stream/consumers";
import { endNow, runScript } from "./script-thread.mjs";
const LIMIT = 25e3;
const PATCH = "*** Begin Patch";
function toolCall(name, given) {
  let args2 = given;
  if (typeof given === "string") try {
    args2 = JSON.parse(given);
  } catch {
  }
  const fields = args2 !== null && typeof args2 === "object" ? args2 : {};
  switch (name) {
    case "bash":
    case "powershell":
      if (typeof fields["command"] !== "string") throw new Error(`the ${name} call names no command`);
      return { tool_name: name === "bash" ? "Bash" : "PowerShell", tool_input: { command: fields["command"] }, lost: name !== "bash" || fields["shellId"] !== void 0 };
    case "create":
    case "edit":
    case "str_replace_editor":
      if (typeof fields["path"] !== "string") throw new Error(`the ${name} call names no path`);
      return { tool_name: name === "create" ? "Write" : "Edit", tool_input: { file_path: fields["path"] } };
    case "apply_patch": {
      const patches = [args2, ...Object.values(fields)].filter((v) => typeof v === "string" && v.includes(PATCH));
      if (!patches.length) throw new Error("the apply_patch call holds no patch");
      return { tool_name: name, tool_input: { command: patches.join("\n") } };
    }
    // GitHub documents no argument of these, so the guard judges them by name (packages/guard/src/guard-core.mts).
    case "write_bash":
    case "write_powershell":
    case "stop_bash":
    case "stop_powershell":
    case "task":
    case "write_agent":
      return { tool_name: name, tool_input: {} };
    case "run_dynamic_workflow":
    case "dynamic_workflows_manage":
      return { tool_name: name, tool_input: fields };
    case "ask_user":
      return { tool_name: "AskUserQuestion", tool_input: fields };
    default:
      if (typeof name === "string" && name.includes("-")) return { tool_name: `mcp__${name}`, tool_input: args2 };
      throw new Error(`the tool ${String(name)} is unknown`);
  }
}
const [first = "", script = "", ...args] = process.argv.slice(2);
if (first === "--away") {
  try {
    const input = { hook_event_name: "UserPromptExpansion", command_name: "cedarloom:away", command_args: [script, ...args].join(" ").trim(), cwd: process.cwd(), permission_mode: "default" };
    const line = (await runScript("hooks/ask/ask.mjs", ["--agent", "copilot"], input, process.cwd())).hookSpecificOutput?.additionalContext;
    process.stdout.write(`${line ?? "The away command changed nothing: the away feature is off."}
`);
  } catch (error) {
    process.stderr.write(`cedarloom: the away command failed (${error.message}); nothing changed.
`);
    process.exitCode = 1;
  }
} else {
  const [event = "", sources] = first.split(":");
  const fail = (cause) => {
    const failed = `cedarloom: the Copilot hook ${script} failed (${cause}), so ${event === "preToolUse" ? "the call is refused" : "this session runs without it"}.`;
    process.stderr.write(`${failed}
`);
    process.stdout.write(JSON.stringify(event === "preToolUse" ? { permissionDecision: "deny", permissionDecisionReason: failed } : { additionalContext: failed }));
    endNow();
  };
  setTimeout(() => fail(`it did not end within ${LIMIT / 1e3} seconds`), LIMIT).unref();
  try {
    const input = JSON.parse(await text(process.stdin));
    if (typeof input.cwd !== "string") throw new Error("its input names no folder");
    const source = input.source === "new" ? "clear" : input.source;
    if (!sources || sources.split("|").includes(String(source))) {
      const { lost, ...call } = event === "preToolUse" ? toolCall(input.toolName, input.toolArgs) : {};
      const out = await runScript(script, args, {
        hook_event_name: event.charAt(0).toUpperCase() + event.slice(1),
        session_id: input.sessionId,
        cwd: input.cwd,
        ...event === "sessionStart" ? { source } : {},
        ...event === "subagentStart" ? { agent_type: input.agentName } : {},
        // No input field tells an unattended run apart, so the question switch reads every session as one a person answers in.
        ...event === "preToolUse" ? { ...call, permission_mode: "default" } : {}
      }, input.cwd, { CEDARLOOM_SHELL_FOLDER: lost ? "kept" : "" });
      const { additionalContext, permissionDecision, permissionDecisionReason } = out.hookSpecificOutput ?? {};
      if (out.systemMessage) process.stderr.write(`${out.systemMessage}
`);
      if (permissionDecision === "deny") {
        const placed = lost && /\[(?:git-push-unread|guard-files|guard-switch|guard-shell|owner-files)\]$| paths\), so it is refused/.test(permissionDecisionReason ?? "");
        const hint = placed ? ` This shell may start in another folder than the session's, so the guard cannot tell where a relative path leads: if the command works on other files, start it with cd and the absolute path of their folder, such as cd ${JSON.stringify(input.cwd)} && ...` : "";
        process.stdout.write(JSON.stringify({ permissionDecision, permissionDecisionReason: `${permissionDecisionReason ?? ""}${hint}` }));
      } else if (additionalContext && event !== "preToolUse") process.stdout.write(JSON.stringify({ additionalContext }));
    }
  } catch (error) {
    fail(error.message);
  }
}
