// Antigravity hook adapter: node hooks/antigravity.mts <hook script> [args]. Antigravity starts a plugin hook in the plugin folder with
// camelCase input and reads its own output shape (the hooks page its app embeds); the adapter runs the hook script in the agent's
// folder with the input Claude Code sends and turns its answer into Antigravity's: added context into an injected system message,
// a deny into a top-level decision.
import { spawnSync } from 'node:child_process';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

type Input = { hookEventName?: string; cwd?: string; toolCall?: { name?: string; args?: { CommandLine?: unknown } } };
type Output = { hookSpecificOutput?: { additionalContext?: string; permissionDecision?: string; permissionDecisionReason?: string } };

const [script, ...args] = process.argv.slice(2);
if (!script) throw new Error('usage: node hooks/antigravity.mts <hook script> [args]');
const input = JSON.parse(await text(process.stdin)) as Input;
const event = input.hookEventName ?? '';
const claude = event === 'PreToolUse'
  ? { hook_event_name: event, tool_name: input.toolCall?.name, tool_input: { command: input.toolCall?.args?.CommandLine } }
  : { hook_event_name: event };
const run = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], {
  cwd: input.cwd ?? process.cwd(),
  input: JSON.stringify(claude),
  encoding: 'utf8',
  stdio: ['pipe', 'pipe', 'inherit'],
});
if (run.error) throw run.error;
const out = (run.stdout.trim() ? JSON.parse(run.stdout) : {}) as Output;
const { additionalContext, permissionDecision, permissionDecisionReason } = out.hookSpecificOutput ?? {};
if (permissionDecision === 'deny') process.stdout.write(JSON.stringify({ decision: 'deny', reason: permissionDecisionReason }));
else if (additionalContext) process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: additionalContext } }] }));
process.exitCode = run.status ?? 1;
