// Usage, as OpenCode's plugin entry (package.json exports it): the default export { id, setup }.
//   or, as the away skill's command from the project folder: node <plugin folder>/hooks/opencode.mts --away [<span>|off]
// setup registers the skills of opencode/plugin.json and of the cedarloom-skills plugin, and runs the first one's hook scripts and the
// second one's mishap hook on OpenCode's V2 plugin hooks, with each event mapped to the shape the scripts read, in the project folder.
// The start scripts run once per session, at its first model request, the away switch's again once the away state changed, and their
// context goes into the system prompt of each request. A tool script's deny becomes a throw, which refuses the call and gives the model
// the reason. A script that fails is logged and lets the call through, unless Claude Code blocks on its failure (block), as for the
// away switch.
// --away runs the away command, which OpenCode has no prompt-expansion hook for, through the question switch's own hook logic, and
// prints its line.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Script = { args: [string, ...string[]]; block?: true };
type Plugin = { hooks: { SessionStart: Script[]; PreToolUse: Record<string, Script[]> }; skills: { name: string; description: string; autoinvoke: boolean }[] };
type Output = { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string; permissionDecision?: string; permissionDecisionReason?: string } };
// The parts of OpenCode's plugin context this file uses (https://opencode.ai/docs/build/plugins/server).
type Skill = { id: string; name: string; description: string; path: string; content: string };
// A permission check, whose effect and message the hook may set. source names the call of the model it belongs to.
type Permission = { action: string; resources: string[]; metadata?: Record<string, unknown>; sessionID: string; source?: { id: string }; effect: string; message?: string };
type Context = {
  location: { directory: string };
  skill: { transform(fn: (editor: { add(skill: Skill): void; update(id: string, fn: (skill: { autoinvoke: boolean }) => void): void }) => void): Promise<void> };
  tool: { hook(name: 'execute.before' | 'execute.after', fn: (event: { tool: string; input: unknown; sessionID?: string; id: string }) => Promise<void>): Promise<void> };
  permission: { hook(name: 'evaluate', fn: (event: Permission) => Promise<void>): Promise<void> };
  mcp: { list(): Promise<unknown> };
  session: { hook(name: 'context', fn: (event: { sessionID: string; system: { type: 'text'; text: string }[] }) => Promise<void>): Promise<void> };
};

const root = new URL('../', import.meta.url);
const plugin: Plugin = JSON.parse(readFileSync(new URL('opencode/plugin.json', root), 'utf8'));
const warn = (line: string) => process.stderr.write(`${line}\n`);

// A hook script's run, by its path from the plugin folder or its file URL, with input in folder: its stdout parsed, its stderr passed
// on; a failure rejects. OpenCode runs plugins in its own process, so the scripts run under the node of PATH, as on the other agents, and
// without blocking that process. packages/shared/src/git.mts loads here, not at the top, so a module that fails to load fails the
// script's run, which refuses a guarded call, not the plugin.
async function runScript([script, ...args]: Script['args'], input: object, folder: string): Promise<Output> {
  const { program } = await import('@cedarloom/shared/git');
  return new Promise((resolve, reject) => {
    const node = program('node');
    if (!node) return reject(new Error('no node on PATH'));
    const child = spawn(node, [fileURLToPath(new URL(script, root)), ...args], { cwd: folder, timeout: 25_000, killSignal: 'SIGKILL', windowsHide: true });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { out += chunk; });
    child.stderr.pipe(process.stderr, { end: false });
    child.on('error', reject);
    child.on('close', (status, signal) => {
      if (status !== 0) return reject(new Error(`it exited with ${status ?? signal}`));
      try { resolve(out.trim() ? JSON.parse(out) : {}); } catch (error) { reject(error); }
    });
    child.stdin.on('error', () => {}).end(JSON.stringify(input));
  });
}

// The context of start scripts for a session, in their order; a warning meant for the user only goes to the log.
async function startContext(scripts: Script[], sessionID: string, folder: string, run = runScript): Promise<string> {
  const parts = await Promise.all(scripts.map(async ({ args }) => {
    try {
      const out = await run(args, { hook_event_name: 'SessionStart', session_id: sessionID, cwd: folder, source: 'startup' }, folder);
      if (out.systemMessage) warn(out.systemMessage);
      return out.hookSpecificOutput?.additionalContext ?? '';
    } catch (error) {
      return `cedarloom: the OpenCode hook ${args[0]} failed (${(error as Error).message}); this session runs without it.`;
    }
  }));
  return parts.filter(Boolean).join('\n');
}

// The away state can change during a session, so its start script runs again once awayState changed; the others run once.
const live = (script: Script) => script.args[0] === 'hooks/ask/ask.mts';
// What that script's answer comes from: the end of the machine-wide away while it lasts, who set it, today (an end on another day is
// said with its date) and the config files, which hold the mode and the feature.
async function awayState(folder: string): Promise<string> {
  const [{ machineEnd, machineText }, { userFolder }] = await Promise.all([import('@cedarloom/guard/window-file'), import('@cedarloom/shared/state')]);
  const now = Date.now();
  const configs = [userFolder(), folder].map((dir) => statSync(join(dir, 'cedarloom.json'), { throwIfNoEntry: false })?.mtimeMs);
  return JSON.stringify([String(machineEnd(now, process.env)), machineText('by', process.env), new Date(now).toDateString(), configs]);
}

// The entry of plugin.json for the MCP tools (packages/hosts/src/opencode.mts), and the name the guard reads such a tool by. OpenCode names it
// <server>_<tool>, with a _ for each sign but letters, digits, _ and -, as it does no tool of its own; the longest server name that fits is the tool's.
// Where the list of servers cannot be read, any name with a _ in it counts as one.
const MCP = '<server>_<tool>';
async function mcpName(tool: string, list: () => Promise<unknown>): Promise<string | null> {
  if (!tool.includes('_')) return null;
  let servers: string[];
  try {
    servers = (await list() as { name: string }[]).map(({ name }) => name.replace(/[^\w-]/g, '_'));
  } catch { return `mcp__${tool}`; }
  const server = servers.filter((name) => tool.startsWith(`${name}_`)).sort((a, b) => b.length - a.length)[0];
  return server === undefined ? null : `mcp__${server}__${tool.slice(server.length + 1)}`;
}

// The calls the guard judges of a permission check: a request to OpenCode's API as the command that sends it (packages/guard/src/opencode-api.mts),
// with self for the session's own ID, the command of an automation, and the files a call writes that is none of judged, the calls of the file tools.
function permissionCalls({ action, resources, metadata, sessionID, source }: Permission, judged: Set<string>): ['shell' | 'write', object][] {
  if (action === 'opencode_api') return resources.map((request) => ['shell', { command: `opencode api ${request.replace(`/api/session/${sessionID}/`, '/api/session/self/').split(' ').map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(' ')}` }]);
  if (action === 'shell' && metadata && 'automation' in metadata) return [['shell', { command: metadata['command'] }]];
  if (action === 'edit' && !(source && judged.has(source.id))) return resources.map((path) => ['write', { path }]);
  return [];
}

export default {
  id: 'cedarloom',
  async setup(ctx: Context) {
    const folder = ctx.location.directory;
    // Loaded here so that a module that fails to load costs the portable skills, not the guard's hook. external-skills.mts loads the
    // yaml package: a plugin folder without its packages loses the portable skills alone.
    const skills = await import('@cedarloom/shared/skills').catch((error: Error) => { warn(`cedarloom: the skills could not load (${error.message.split('\n')[0]}); portable skills were not registered.`); });
    const external = skills && await import('@cedarloom/shared/external-skills').then((m) => m.loadExternalSkills(), (e: Error) => ({ root: null, skills: [], error: e.message.split('\n')[0] }));
    await ctx.skill.transform((editor) => {
      const added = new Set<string>();
      for (const { name, description, autoinvoke } of plugin.skills) {
        const path = fileURLToPath(new URL(`skills/${name}/SKILL.md`, root));
        // A registered skill gets no front matter parsing, so the body goes in alone and autoinvoke is set here.
        editor.add({ id: `cedarloom-${name}`, name, description, path, content: readFileSync(path, 'utf8').replace(/^---\n[\s\S]*?\n---\n+/, '') });
        if (!autoinvoke) editor.update(`cedarloom-${name}`, (skill) => { skill.autoinvoke = false; });
        added.add(name);
      }
      if (!skills || !external) return;
      if ('error' in external) {
        warn(`cedarloom: portable skills were not registered: ${external.error}`);
        return;
      }
      if (!external.root) {
        warn(`cedarloom: no cedarloom-skills folder beside the plugin's; portable skills were not registered.`);
        return;
      }
      for (const skill of external.skills) {
        if (added.has(skill.name)) continue;
        const id = `${skills.SKILLS}-${skill.name}`;
        editor.add({ id, name: skill.name, description: skill.description, path: skill.path, content: skill.content });
        if (!skill.autoinvoke) editor.update(id, (entry) => { entry.autoinvoke = false; });
        added.add(skill.name);
      }
    });
    // The mishap hook of the skills plugin, which OpenCode starts no hook of: .mjs in a build, .mts in a checkout.
    const skillsRoot = external?.root;
    const mishap = skillsRoot ? ['mjs', 'mts'].map((type) => join(skillsRoot, 'hooks', `mishap-hook.${type}`)).find((path) => existsSync(path)) : undefined;
    const starts: Script[] = [...plugin.hooks.SessionStart, ...(mishap ? [{ args: [pathToFileURL(mishap).href, '--agent', 'opencode'] } satisfies Script] : [])];
    // OpenCode has no session start event and keeps no added text in the session, so the context goes into every request.
    const started = new Map<string, Promise<string>>();
    // The away switch's last answer, the same for each session, with the state it was given in. A failed run is not kept.
    let last: { state: string | undefined; out: Output } | undefined;
    const runLive: typeof runScript = async (...run) => {
      const state = await awayState(folder).catch(() => undefined);
      if (!last || state === undefined || last.state !== state) last = { state, out: await runScript(...run) };
      return last.out;
    };
    await ctx.session.hook('context', async (event) => {
      let once = started.get(event.sessionID);
      if (once === undefined) started.set(event.sessionID, (once = startContext(starts.filter((s) => !live(s)), event.sessionID, folder)));
      const context = [await startContext(starts.filter(live), event.sessionID, folder, runLive), await once].filter(Boolean).join('\n');
      if (context) event.system.push({ type: 'text', text: context });
    });
    // Throws where one of the scripts refuses the call.
    const judge = async (scripts: Script[], tool: string, input: unknown, sessionID: string | undefined) => {
      for (const { args, block } of scripts) {
        let out: Output;
        try {
          // No event field tells an unattended run apart, so the question switch reads every session as one a person answers in.
          out = await runScript(args, { hook_event_name: 'PreToolUse', session_id: sessionID, cwd: folder, tool_name: tool, tool_input: input, permission_mode: 'default' }, folder);
        } catch (error) {
          const message = `cedarloom: the OpenCode hook ${args[0]} failed (${(error as Error).message})`;
          if (block) throw new Error(`${message}, so the call is refused.`);
          warn(`${message}; the call goes through.`);
          continue;
        }
        const hook = out.hookSpecificOutput;
        if (hook?.permissionDecision === 'deny') throw new Error(hook.permissionDecisionReason);
      }
    };
    // The calls of a file tool the guard judged and that still run.
    const files = new Set<string>();
    await ctx.tool.hook('execute.before', async (event) => {
      const own = plugin.hooks.PreToolUse[event.tool], mcp = own ? null : await mcpName(event.tool, () => ctx.mcp.list());
      await judge(own ?? (mcp === null ? [] : plugin.hooks.PreToolUse[MCP] ?? []), mcp ?? event.tool, event.input, event.sessionID);
      if (own && event.tool !== 'shell') files.add(event.id);
    });
    await ctx.tool.hook('execute.after', async (event) => { files.delete(event.id); });
    await ctx.permission.hook('evaluate', async (event) => {
      if (event.effect === 'deny') return;
      try {
        for (const [tool, input] of permissionCalls(event, files)) await judge(plugin.hooks.PreToolUse[tool]!, tool, input, event.sessionID);
      } catch (error) {
        event.effect = 'deny';
        event.message = (error as Error).message;
      }
    });
  },
};

if (import.meta.main) {
  const [flag, ...args] = process.argv.slice(2);
  try {
    if (flag !== '--away') throw new Error('usage: node hooks/opencode.mts --away [<span>|off]');
    // A person loads the skill, so the input reads as attended, as the question switch reads every OpenCode session.
    const input = { hook_event_name: 'UserPromptExpansion', command_name: 'cedarloom:away', command_args: args.join(' '), cwd: process.cwd(), permission_mode: 'default' };
    const line = (await runScript(['hooks/ask/ask.mts', '--agent', 'opencode'], input, process.cwd())).hookSpecificOutput?.additionalContext;
    process.stdout.write(`${line ?? 'The away command changed nothing: the away feature is off.'}\n`);
  } catch (error) {
    process.stderr.write(`cedarloom: the away command failed (${(error as Error).message}); nothing changed.\n`);
    process.exitCode = 1;
  }
}
