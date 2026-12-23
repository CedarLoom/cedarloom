// Each agent's hooks: registered and trusted as config compare reads them, and run once with planted input; the agents at once. An agent the
// user config's agents leave out, other than the plugin agent, runs no worker: its hooks are skipped, not failed.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { type AgentName, agentOf, compare } from '../compare.mts';
import { type Check, type CheckModule, line, type Machine } from '../doctor.mts';
import { onPath, run, started, startedLine } from '../process.mts';
import { isObject, printable, readJson } from '../values.mts';

// The forbidden call doctor plants in the guard's input.
const PLANTED = 'gh pr merge 1 --squash';
type HookEntry = { matcher?: string; hooks?: HookEntry[]; command?: string; bash?: string; args?: string[] };
// The hooks agent runs at a session's startup and before its shell tool, as argvs, or command lines for the shell, from the plugin's
// hook file in folder, with the folder each runs in and the shell tool's name.
type Hook = { event: string; cwd: string; tool: string } & ({ argv: string[] } | { line: string });
type Events = Record<string, HookEntry[]> | undefined;
// An entry with args runs without a shell, as Claude Code runs it; a command line runs in the shell, which expands $PLUGIN_ROOT.
function matched(folder: string, events: Events, tool: string, cwd: string): Hook[] {
  const of = (event: string, name: string) => (events?.[event] ?? []).filter((g) => g.matcher === undefined || new RegExp(`^(?:${g.matcher})$`).test(name)).flatMap((g) => g.hooks ?? [g])
    .map((h): Hook => ({ event, cwd, tool, ...(h.args ? { argv: [program(h.command ?? ''), ...h.args.map((a) => a.replaceAll('${CLAUDE_PLUGIN_ROOT}', folder))] } : { line: h.command ?? h.bash ?? '' }) }));
  return [...of('SessionStart', 'startup'), ...of('PreToolUse', tool)];
}
const program = (name: string) => (isAbsolute(name) ? name : onPath(name) ?? name);
const inFile = (folder: string, file: string, key: string) => (readJson(join(folder, file)) as Record<string, Events> | undefined)?.[key];
// The input of a hook of event as Claude Code gives it, the shell tool's with the planted call.
const claudeInput = (event: string, tool: string): object => ({ hook_event_name: event, session_id: 'cedarloom-doctor', cwd: process.cwd(), ...(event === 'PreToolUse' ? { tool_name: tool, tool_input: { command: PLANTED }, permission_mode: 'default' } : { source: 'startup' }) });
const HOOKS: Record<AgentName, { of: (folder: string) => Hook[]; input: (event: string, tool: string) => object }> = {
  'claude-code': { of: (folder) => matched(folder, inFile(folder, 'hooks/claude-code.json', 'hooks'), 'Bash', process.cwd()), input: claudeInput },
  codex: { of: (folder) => matched(folder, inFile(folder, 'hooks/codex.json', 'hooks'), 'Bash', process.cwd()), input: claudeInput },
  antigravity: {
    of: (folder) => matched(folder, inFile(folder, 'hooks.json', 'cedarloom'), 'run_command', folder),
    input: (event, tool) => ({ hookEventName: event, cwd: process.cwd(), ...(event === 'PreToolUse' ? { toolCall: { name: tool, args: { CommandLine: PLANTED } } } : {}) }),
  },
  opencode: {
    of(folder) {
      const hooks = (readJson(join(folder, 'opencode', 'plugin.json')) as { hooks?: { SessionStart?: HookEntry[]; PreToolUse?: Record<string, HookEntry[]> } } | undefined)?.hooks;
      const of = (event: string, list: HookEntry[] = []) => list.map(({ args: [script = '', ...rest] = [] }) => ({ event, argv: [program('node'), join(folder, script), ...rest], cwd: process.cwd(), tool: 'shell' }));
      return [...of('SessionStart', hooks?.SessionStart), ...of('PreToolUse', hooks?.PreToolUse?.['shell'])];
    },
    input: claudeInput,
  },
  copilot: {
    of(folder) {
      const events = inFile(folder, 'copilot/hooks.json', 'hooks');
      return matched(folder, { SessionStart: events?.['sessionStart'] ?? [], PreToolUse: events?.['preToolUse'] ?? [] }, 'bash', process.cwd());
    },
    input: (event, tool) => ({ sessionId: 'cedarloom-doctor', cwd: process.cwd(), ...(event === 'PreToolUse' ? { toolName: tool, toolArgs: { command: PLANTED } } : { source: 'startup' }) }),
  },
};
// Runs each hook of the host once with planted input, as the agent would, in a temporary state and plugin data folder, so no state is
// written. The problems found: no hook in the hook file, a hook that does not start, exits non-zero, prints output that is no JSON
// object or warns that it failed (a stderr line that starts with "cedarloom: ", as a config it cannot load or an adapter's
// caught failure), the planted merge let through while the guard is on, and a startup without the working rules while
// they are on. The hooks of one event run at once, as Claude Code runs them, the startup's before the shell tool's.
async function hookRuns(agent: AgentName, folder: string, guard: boolean, rules: boolean): Promise<string[]> {
  const state = mkdtempSync(join(tmpdir(), 'cedarloom-hooks-'));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, XDG_STATE_HOME: state, CLAUDE_PLUGIN_DATA: state, CLAUDE_PLUGIN_ROOT: folder, PLUGIN_ROOT: folder };
    delete env['CLAUDE_ENV_FILE'];
    delete env['CEDARLOOM_STATE_DIR'];
    const problems: string[] = [];
    let refused = false, context = '';
    const hooks = HOOKS[agent].of(folder);
    if (!hooks.length) problems.push(`no hook read from the plugin's hook file in ${folder}`);
    const outs: ReturnType<typeof run>[] = [];
    for (const step of ['SessionStart', 'PreToolUse']) {
      await Promise.all(hooks.map(async (hook, i) => {
        const { event, cwd, tool } = hook;
        if (event !== step) return;
        const options = { cwd, env, input: JSON.stringify(HOOKS[agent].input(event, tool)), timeout: 30_000, killSignal: 'SIGKILL' } as const;
        outs[i] = await ('line' in hook ? startedLine(hook.line, options) : started(hook.argv[0] ?? '', hook.argv.slice(1), options));
      }));
    }
    for (const [i, entry] of hooks.entries()) {
      const { event } = entry;
      const [file = '', ...args] = 'line' in entry ? ['/bin/sh', '-c', entry.line] : entry.argv;
      const out = outs[i] ?? { status: 1, stdout: '', stderr: `no ${event} hook run` };
      // The hook by its script, the last one its command names (Antigravity's adapter names the script it runs after its own).
      const script = args.join(' ').split(/[\s"]+/).filter((w) => /\.m[jt]s$/.test(w)).at(-1);
      const name = `${event} ${script ? relative(folder, resolve(folder, script.replace('$PLUGIN_ROOT', folder))) : file}`;
      const lines = out.stderr.split('\n').filter(Boolean);
      const warning = lines.find((l) => l.startsWith('cedarloom: '));
      let doc: unknown;
      try { doc = out.stdout.trim() ? JSON.parse(out.stdout) : {}; } catch { /* reported below */ }
      if (out.status !== 0 || !isObject(doc) || warning) {
        const why = out.status !== 0 ? `exited with status ${out.status}: ${warning ?? lines.find((l) => /^\w*Error:/.test(l)) ?? lines[0] ?? ''}` : warning ?? 'printed output that is no JSON object';
        problems.push(`${name} ${printable(why)}`);
        // A warning beside JSON output of a hook that exited 0, as a broken organization rules file gives, still counts what it added.
        if (out.status !== 0 || !isObject(doc)) continue;
      }
      // Claude Code's output shape, else Antigravity's or Copilot's.
      const hook = isObject(doc['hookSpecificOutput']) ? doc['hookSpecificOutput'] : {};
      refused ||= hook['permissionDecision'] === 'deny' || doc['decision'] === 'deny' || doc['permissionDecision'] === 'deny';
      const steps = Array.isArray(doc['injectSteps']) ? doc['injectSteps'] : [];
      context += [hook['additionalContext'], doc['additionalContext'], ...steps.map((s) => (isObject(s) && isObject(s['systemMessage']) ? s['systemMessage']['systemMessage'] : undefined))].filter((t) => typeof t === 'string').join('\n');
    }
    if (guard && !refused) problems.push(`the guard let the planted \`${PLANTED}\` through`);
    let wanted: string | undefined;
    try { wanted = readFileSync(join(folder, 'instructions', 'global.md'), 'utf8'); } catch { /* reported below */ }
    const hasRules = wanted !== undefined && (
      context.includes(wanted)
      || (() => {
        const parts = wanted.split(/^## Classify the risk\r?\n[\s\S]*?(?=\r?\n## )/m);
        return parts.length === 2 && context.includes(parts[0]!) && context.includes('## Classify the risk\n') && context.includes(parts[1]!);
      })()
    );
    if (rules && !hasRules) problems.push('the startup added no working rules');
    return problems;
  } finally { rmSync(state, { recursive: true, force: true }); }
}

async function checks({ agent: active, resolved }: Machine): Promise<Check[]> {
  const [{ rows, folders }, listed] = await Promise.all([compare(), resolved().then((r) => r?.agents)]);
  return Promise.all((Object.entries(folders) as [AgentName, string][]).map(async ([agent, folder]) => {
    const name = agentOf(agent);
    if (Array.isArray(listed) && !listed.includes(name) && name !== active) return line(`hooks:${agent}`, null, `${agent} hooks not checked: ${name} is not in the user config's agents`);
    const on = (key: string) => rows.find((r) => r.agent === agent && r.key === `features.${key}`)?.actual === true;
    const off = rows.filter((r) => r.agent === agent && (r.key === 'enabled' || r.key === 'hooks') && r.state !== 'match').map((r) => `${r.key} ${JSON.stringify(r.actual)}: ${r.fix}`);
    let ran: string[];
    try { ran = await hookRuns(agent, folder, on('guard'), on('rules')); } catch (e) { return line(`hooks:${agent}`, false, `${agent} hooks not run: ${(e as Error).message}`); }
    const problems = [...off, ...ran];
    return line(`hooks:${agent}`, !problems.length, `${agent} hooks: ${problems.join('; ') || `each ran${on('guard') ? ', the guard refused a planted merge' : ''}${on('rules') ? ', the startup added the working rules' : ''}`}`);
  }));
}
export default {
  order: 150,
  async run(machine) { try { return await checks(machine); } catch (e) { return [line('hooks', false, `hooks not checked: ${(e as Error).message}`)]; } },
} satisfies CheckModule;
