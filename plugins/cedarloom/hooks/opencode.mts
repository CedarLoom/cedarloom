// Usage, as OpenCode's plugin entry (package.json exports it): the default export { id, setup }.
//   or, as the away skill's command from the project folder: node <plugin folder>/hooks/opencode.mts --away [<span>|off]
// setup registers the skills of opencode/plugin.json and runs its hook scripts on OpenCode's V2 plugin hooks, with each event
// mapped to the shape the scripts read, in the project folder. The start scripts run once per session, at its first model request,
// and their context goes into the system prompt of each request. A tool script's deny becomes a throw, which refuses the call and
// gives the model the reason. A script that fails is logged and lets the call through, as on Antigravity.
// --away runs the away command, which OpenCode has no prompt-expansion hook for, through the question switch's own hook logic, and
// prints its line.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { program } from './git-program.mts';

type Script = [string, ...string[]];
type Plugin = { hooks: { SessionStart: Script[]; PreToolUse: Record<string, Script[]> }; skills: { name: string; description: string; autoinvoke: boolean }[] };
type Output = { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string; permissionDecision?: string; permissionDecisionReason?: string } };
// The parts of OpenCode's plugin context this file uses (https://opencode.ai/docs/build/plugins/server).
type Skill = { id: string; name: string; description: string; path: string; content: string };
type Context = {
  location: { directory: string };
  skill: { transform(fn: (editor: { add(skill: Skill): void; update(id: string, fn: (skill: { autoinvoke: boolean }) => void): void }) => void): Promise<void> };
  tool: { hook(name: 'execute.before', fn: (event: { tool: string; input: unknown; sessionID?: string }) => void): Promise<void> };
  session: { hook(name: 'context', fn: (event: { sessionID: string; system: { type: 'text'; text: string }[] }) => void): Promise<void> };
};

const root = new URL('../', import.meta.url);
const plugin: Plugin = JSON.parse(readFileSync(new URL('opencode/plugin.json', root), 'utf8'));
const warn = (line: string) => process.stderr.write(`${line}\n`);

// A hook script's run with input in folder: its stdout parsed, its stderr passed on; a failure throws. OpenCode runs plugins in its
// own runtime, so the scripts run under the node of PATH, as on the other hosts.
function runScript([script, ...args]: Script, input: object, folder: string): Output {
  const node = program('node');
  if (!node) throw new Error('no node on PATH');
  const run = spawnSync(node, [fileURLToPath(new URL(script, root)), ...args], {
    cwd: folder,
    input: JSON.stringify(input),
    encoding: 'utf8',
    timeout: 25_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
  process.stderr.write(run.stderr ?? '');
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`it exited with ${run.status ?? run.signal}`);
  return run.stdout.trim() ? JSON.parse(run.stdout) : {};
}

// The start scripts' context for a session; a warning meant for the user only goes to the log.
function startContext(sessionID: string, folder: string): string {
  return plugin.hooks.SessionStart.flatMap((script) => {
    try {
      const out = runScript(script, { hook_event_name: 'SessionStart', session_id: sessionID, cwd: folder, source: 'startup' }, folder);
      if (out.systemMessage) warn(out.systemMessage);
      return out.hookSpecificOutput?.additionalContext ?? [];
    } catch (error) {
      return `cedarloom: the OpenCode hook ${script[0]} failed (${(error as Error).message}); this session runs without it.`;
    }
  }).join('\n');
}

export default {
  id: 'cedarloom',
  async setup(ctx: Context) {
    const folder = ctx.location.directory;
    await ctx.skill.transform((editor) => {
      for (const { name, description, autoinvoke } of plugin.skills) {
        const path = fileURLToPath(new URL(`skills/${name}/SKILL.md`, root));
        // A registered skill gets no front matter parsing, so the body goes in alone and autoinvoke is set here.
        editor.add({ id: `cedarloom-${name}`, name, description, path, content: readFileSync(path, 'utf8').replace(/^---\n[\s\S]*?\n---\n+/, '') });
        if (!autoinvoke) editor.update(`cedarloom-${name}`, (skill) => { skill.autoinvoke = false; });
      }
    });
    // OpenCode has no session start event and keeps no added text in the session, so the context goes into every request.
    const started = new Map<string, string>();
    await ctx.session.hook('context', (event) => {
      let context = started.get(event.sessionID);
      if (context === undefined) started.set(event.sessionID, (context = startContext(event.sessionID, folder)));
      if (context) event.system.push({ type: 'text', text: context });
    });
    await ctx.tool.hook('execute.before', (event) => {
      for (const script of plugin.hooks.PreToolUse[event.tool] ?? []) {
        let out: Output;
        try {
          // No event field tells an unattended run apart, so the question switch reads every session as one a person answers in.
          out = runScript(script, { hook_event_name: 'PreToolUse', session_id: event.sessionID, cwd: folder, tool_name: event.tool, tool_input: event.input, permission_mode: 'default' }, folder);
        } catch (error) {
          warn(`cedarloom: the OpenCode hook ${script[0]} failed (${(error as Error).message}); the call goes through.`);
          continue;
        }
        const hook = out.hookSpecificOutput;
        if (hook?.permissionDecision === 'deny') throw new Error(hook.permissionDecisionReason);
      }
    });
  },
};

// Compared as real paths, so the away command also runs through a symlinked folder.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const [flag, ...args] = process.argv.slice(2);
  try {
    if (flag !== '--away') throw new Error('usage: node hooks/opencode.mts --away [<span>|off]');
    // A person loads the skill, so the input reads as attended, as the question switch reads every OpenCode session.
    const input = { hook_event_name: 'UserPromptExpansion', command_name: 'cedarloom:away', command_args: args.join(' '), cwd: process.cwd(), permission_mode: 'default' };
    const line = runScript(['hooks/ask/ask.mjs', '--host', 'opencode'], input, process.cwd()).hookSpecificOutput?.additionalContext;
    process.stdout.write(`${line ?? 'The away command changed nothing: the away feature is off.'}\n`);
  } catch (error) {
    process.stderr.write(`cedarloom: the away command failed (${(error as Error).message}); nothing changed.\n`);
    process.exitCode = 1;
  }
}
