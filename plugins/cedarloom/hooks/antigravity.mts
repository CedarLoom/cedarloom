// Antigravity hook adapter: node hooks/antigravity.mts <hook script> [args]. Antigravity starts a plugin hook in the plugin folder with
// camelCase input and reads its own output shape (the hooks page its app embeds); the adapter runs the hook script in the agent's
// folder with the input Claude Code sends and turns its answer into Antigravity's: added context or a warning into an injected
// system message, a deny into a top-level decision. Like the hooks it runs, it fails open. At session start a failure, or an agent
// folder that does not exist, reaches the session as a warning; a tool hook has no field for one, so there it goes to stderr alone.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';

type Input = { hookEventName?: string; cwd?: string; workspacePaths?: unknown; toolCall?: { name?: string; args?: { CommandLine?: unknown } } };
type Output = { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string; permissionDecision?: string; permissionDecisionReason?: string } };

const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
const inject = (context: string) => process.stdout.write(JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] }));

const [script, ...args] = process.argv.slice(2);
let event = '';
try {
  if (!script) throw new Error('usage: node hooks/antigravity.mts <hook script> [args]');
  const input = JSON.parse(await text(process.stdin)) as Input;
  event = input.hookEventName ?? '';
  const claude = event === 'PreToolUse'
    ? { hook_event_name: event, tool_name: input.toolCall?.name, tool_input: { command: input.toolCall?.args?.CommandLine } }
    : { hook_event_name: event };
  // The agent's folder, else a workspace folder; a missing one would fail the start of every hook (spawnSync reports it as ENOENT).
  const folders = [input.cwd, ...(Array.isArray(input.workspacePaths) ? input.workspacePaths : [])].filter((f): f is string => typeof f === 'string' && f !== '');
  const folder = folders.find(isFolder);
  const notes = folders.length && !folder ? [`cedarloom: no agent folder exists (${folders.join(', ')}), so the project's cedarloom.json was not read.`] : [];
  for (const note of notes) process.stderr.write(`${note}\n`);
  const run = spawnSync(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], {
    cwd: folder ?? process.cwd(),
    input: JSON.stringify(claude),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`it exited with ${run.status ?? run.signal}`);
  const out = (run.stdout.trim() ? JSON.parse(run.stdout) : {}) as Output;
  const { additionalContext, permissionDecision, permissionDecisionReason } = out.hookSpecificOutput ?? {};
  const context = [...notes, out.systemMessage, additionalContext].filter(Boolean).join('\n');
  if (permissionDecision === 'deny') process.stdout.write(JSON.stringify({ decision: 'deny', reason: permissionDecisionReason }));
  else if (context && event === 'SessionStart') inject(context);
} catch (error) {
  const warning = `cedarloom: the Antigravity hook ${script} failed (${(error as Error).message}); this session runs without it.`;
  process.stderr.write(`${warning}\n`);
  if (event === 'SessionStart') inject(warning);
}
