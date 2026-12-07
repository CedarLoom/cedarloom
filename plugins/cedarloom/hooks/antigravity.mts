// Antigravity hook adapter: node hooks/antigravity.mts <hook script> [args]. Antigravity starts a plugin hook in the plugin folder with
// camelCase input and reads its own output shape (the hooks page its app embeds); the adapter runs the hook script in the agent's
// folder with the input Claude Code sends and turns its answer into Antigravity's: added context or a warning into an injected
// system message, a deny into a top-level decision. Like the hooks it runs, it fails open: on an error of its own it prints nothing.
import { spawnSync } from 'node:child_process';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

type Input = { hookEventName?: string; cwd?: string; toolCall?: { name?: string; args?: { CommandLine?: unknown } } };
type Output = { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string; permissionDecision?: string; permissionDecisionReason?: string } };

const [script, ...args] = process.argv.slice(2);
try {
  if (!script) throw new Error('usage: node hooks/antigravity.mts <hook script> [args]');
  const input = JSON.parse(await text(process.stdin)) as Input;
  const event = input.hookEventName ?? '';
  const claude = event === 'PreToolUse'
    ? { hook_event_name: event, tool_name: input.toolCall?.name, tool_input: { command: input.toolCall?.args?.CommandLine } }
    : { hook_event_name: event };
  const run = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], {
    cwd: input.cwd || process.cwd(),
    input: JSON.stringify(claude),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  if (run.error) throw run.error;
  const out = (run.stdout.trim() ? JSON.parse(run.stdout) : {}) as Output;
  const { additionalContext, permissionDecision, permissionDecisionReason } = out.hookSpecificOutput ?? {};
  const context = [out.systemMessage, additionalContext].filter(Boolean).join('\n');
  if (permissionDecision === 'deny') process.stdout.write(JSON.stringify({ decision: 'deny', reason: permissionDecisionReason }));
  else if (context) process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] }));
} catch (error) {
  process.stderr.write(`cedarloom: the Antigravity hook adapter failed for ${script}: ${(error as Error).message}\n`);
}
