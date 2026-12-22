// The agent provider of GitHub Copilot CLI (contract.mts): its worker's command line, its usage-limit end and what keeps a worker from
// starting. Experimental: built from GitHub's docs (https://docs.github.com/en/copilot/reference/copilot-cli-reference), untested live.
// Its --assisted-approval runs with -p alone, so a session worker runs one prompt too: a person watches it, and answers nothing.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { copilot as host } from '../copilot.mts';
import type { WorkerProvider } from './contract.mts';
import type { Worker } from '../registry.mts';
import { firstSession, isObject, lastJson, SESSION_ID, unknown } from './usage.mts';

// auto lets Copilot's own safety review approve what it judges safe; a hook's deny holds in both modes.
const flags = ({ mode, model, effort }: Worker) => [
  '--no-ask-user',
  ...(mode === 'auto' ? ['--assisted-approval'] : mode === 'bypassPermissions' ? ['--allow-all'] : []),
  ...(model === undefined ? [] : [`--model=${model}`]), ...(effort === undefined ? [] : [`--effort=${effort}`]),
];

// What a checkout may hold that Copilot reads as hooks, as settings, which can turn every hook off (disableAllHooks), or as MCP servers
// and extensions, which it starts before any hook: at the root, and by folder.
const ROOT_FILES = ['.mcp.json', '.copilot'];
const PROJECT_FILES: Record<string, string[]> = { '.github': ['hooks', 'copilot', 'mcp.json', 'extensions'], '.claude': ['settings.json', 'settings.local.json'] };

// A Copilot worker does not start where the branch or the main checkout holds one of these files, or a link in place of their folder;
// nothing is read. Tree names compare case-folded, as macOS checks them out, and a non-ASCII name refuses, as it may fold to one.
function refuseBranchHooks(branch: string | { commit: string; lsTree: (tree: string) => string }, main: string) {
  const at = (path: string) => { try { return lstatSync(path); } catch { return undefined; } };
  const holds = (checkout: string) => ROOT_FILES.some((name) => at(join(checkout, name)) !== undefined) || Object.entries(PROJECT_FILES).some(([folder, names]) => {
    const found = at(join(checkout, folder));
    return found !== undefined && (!found.isDirectory() || names.some((name) => at(join(checkout, folder, name)) !== undefined));
  });
  const inTree = ({ commit, lsTree }: { commit: string; lsTree: (tree: string) => string }) => {
    // Each entry of ls-tree -z: "<mode> <type> <object>\t<name>".
    const entries = (tree: string) => lsTree(tree).split('\0').filter(Boolean).map((entry) => {
      const [meta = '', name = ''] = entry.split('\t');
      const [, type, object = ''] = meta.split(' ');
      return { type, object, name: name.toUpperCase().toLowerCase() };
    });
    return entries(commit).some((e) => {
      const names = PROJECT_FILES[e.name];
      return ROOT_FILES.includes(e.name) || names !== undefined && (e.type !== 'tree' || entries(e.object).some((c) => names.includes(c.name) || /[^\x20-\x7e]/.test(c.name)));
    });
  };
  for (const [has, what] of [[typeof branch === 'string' ? holds(branch) : inTree(branch), 'the branch'], [holds(main), 'the main checkout']] as const) {
    if (has) throw new Error(`${what} has ${ROOT_FILES.join(', ')}, .claude/settings.json or one of ${PROJECT_FILES['.github']?.join(', ')} in .github, which could run commands unreviewed in a Copilot worker or turn its CedarLoom hooks off: start it on another agent`);
  }
}

// What keeps a Copilot worker from the CedarLoom hooks, or null.
function hooksOff(env: NodeJS.ProcessEnv): string | null {
  const listed = spawnSync(host.program, ['plugin', 'list', '--json'], { env, encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL', windowsHide: true });
  let plugins: unknown;
  try { plugins = listed.status === 0 ? JSON.parse(listed.stdout) : undefined; } catch { plugins = undefined; }
  const own: unknown = Array.isArray(plugins) ? plugins.find((p) => isObject(p) && p['name'] === 'cedarloom' && p['marketplace'] === 'cedarloom') : undefined;
  if (!isObject(own)) return 'copilot plugin list --json names no cedarloom plugin of the marketplace cedarloom: install it with cedarloom setup';
  if (own['enabled'] !== true) return 'turn the plugin on with copilot plugin enable cedarloom';
  const file = join(host.stateFolder(env), 'settings.json');
  // shortcut: reads plain JSON, where Copilot takes comments too, and refuses what it cannot read; add a reader once a user keeps comments.
  let settings: unknown;
  try { settings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}; } catch { return `make ${file} readable as plain JSON without comments`; }
  return !isObject(settings) || ![undefined, false].includes(settings['disableAllHooks'] as undefined) ? `remove disableAllHooks from ${file}` : null;
}

export const copilot = {
  program: host.program,
  flags,
  args: (w, how, text) => [...(how === 'print' ? ['--output-format=json'] : []), ...flags(w), '-p', text],
  prompt: (text) => text,
  // Its last session.error, by the error type GitHub's SDK names (session-events.ts); only this record counts, never the model's own text.
  // It names no reset time. An error of a subagent (agentId) ends no run.
  limitOf: (output) => {
    const data = lastJson(output, (v) => v['type'] === 'session.error' && v['agentId'] === undefined)?.['data'];
    return isObject(data) && ['quota', 'rate_limit'].includes(data['errorType'] as string) ? { resetsAt: null } : null;
  },
  readUsage: () => Promise.resolve(unknown('copilot', 'copilot', 'Copilot CLI has no command that prints its usage')),
  // The session of its session.start event.
  session: { id: (output) => firstSession(output, (v) => (v['type'] === 'session.start' && isObject(v['data']) ? v['data']['sessionId'] : undefined), SESSION_ID), open: (id) => [`--resume=${id}`], container: false },
  refuseBranchHooks,
  refuseHooksOff: () => {
    const fix = hooksOff(process.env);
    if (fix) throw new Error(`a Copilot worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
  },
} satisfies WorkerProvider;
