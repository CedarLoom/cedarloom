// The agent provider of GitHub Copilot CLI (contract.mts): its worker's command line, its usage-limit end and what keeps a worker from
// starting. Experimental: run on a real Copilot CLI against fixed answers (.github/scripts/live-agents.mjs), never on a real model.
// Its --assisted-approval runs with -p alone, so a session worker runs one prompt too: a person watches it, and answers nothing.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { copilot as host, hooksDisabled, WORKFLOW_TOOLS } from '../copilot.mts';
import type { WorkerProvider } from './contract.mts';
import type { Worker } from '../registry.mts';
import { firstSession, lastJson, SESSION_ID, text, toolCall, unknown } from './usage.mts';
import { isObject } from '@cedarloom/shared/is-object';

// auto lets Copilot's own safety review approve what it judges safe; a hook's deny holds in both modes.
const flags = ({ mode, model, effort }: Worker) => [
  '--no-ask-user', `--excluded-tools=${WORKFLOW_TOOLS.join(',')}`,
  ...(mode === 'auto' ? ['--assisted-approval'] : mode === 'bypassPermissions' ? ['--allow-all'] : []),
  ...(model === undefined ? [] : [`--model=${model}`]), ...(effort === undefined ? [] : [`--effort=${effort}`]),
];

// What a checkout may hold that Copilot reads as hooks, as settings, which can turn every hook off (disableAllHooks), or as MCP servers,
// language servers and extensions, which it starts outside any hook: at the root, and by folder.
const ROOT_FILES = ['.mcp.json', '.copilot'];
const PROJECT_FILES: Record<string, string[]> = { '.github': ['hooks', 'copilot', 'mcp.json', 'lsp.json', 'extensions'], '.claude': ['settings.json', 'settings.local.json'] };

// The agents folder beside them holds the project's custom agents, whose front matter can declare MCP servers
// (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference#custom-agent-frontmatter-fields) and, by
// Copilot's changelog (1.0.97), hooks.
const DECLARES = /^(?:mcp[-_]?servers|hooks|<<)$/i;
// The same key in a front matter that is no YAML the reader takes, as a description with a colon makes it; an alias may be any key.
const DECLARES_TEXT = /(?:^\s*(?:\?\s*)?|[{,]\s*)(?:(?:!|&\S)\S*\s+)*["']?(?:mcp[-_]?servers|hooks)["']?\s*:|^\s*\?\s*(?:(?:!|&\S)\S*\s+)*["']?(?:mcp[-_]?servers|hooks)["']?\s*(?:#|$)|^\s*(?:\?\s*)?\*\S+\s*:|\\[xuU][\da-fA-F]/im;
// The most characters that pattern reads, as its time grows with their square; a longer front matter counts as one that declares.
const MOST_TEXT = 8192;
// The reader loads the yaml package, and the guard imports this file: it loads at a worker's start alone.
const load = createRequire(import.meta.url);
function declares(file: string): boolean {
  const text = file.replace(/^\uFEFF?\s*/, '').replace(/^---[ \t]*\r?\n/, '---\n');
  if (!text.startsWith('---')) return false;
  const { readFrontMatter } = load('@cedarloom/shared/front-matter') as typeof import('@cedarloom/shared/front-matter');
  const read = readFrontMatter(text);
  if (!('error' in read)) return Object.keys(read.data).some((key) => DECLARES.test(key));
  const front = /^---\n([^]*?)\n---[ \t]*\r?(?:\n|$)/.exec(text)?.[1] ?? text;
  return front.length > MOST_TEXT || DECLARES_TEXT.test(front);
}
// Whether an agent file below folder declares one. A link, or a file or folder that cannot be read, counts as one that does.
const agentsDeclare = (folder: string): boolean => {
  try {
    return readdirSync(folder, { withFileTypes: true }).some((entry) => {
      const path = join(folder, entry.name);
      return entry.isDirectory() ? agentsDeclare(path) : entry.isSymbolicLink() || (/\.md$/i.test(entry.name) && declares(readFileSync(path, 'utf8')));
    });
  } catch { return true; }
};

// A Copilot worker does not start where the branch or the main checkout holds one of these files, a link in place of their folder, or
// an agent that declares MCP servers or hooks; of a commit only names are read, so any agents folder there refuses. Tree names compare
// case-folded, as macOS checks them out, and a non-ASCII name refuses, as it may fold to one.
function refuseBranchHooks(branch: string | { commit: string; lsTree: (tree: string) => string }, main: string) {
  const at = (path: string) => { try { return lstatSync(path); } catch { return undefined; } };
  const holds = (checkout: string) => ROOT_FILES.some((name) => at(join(checkout, name)) !== undefined) || Object.entries(PROJECT_FILES).some(([folder, names]) => {
    const found = at(join(checkout, folder));
    return found !== undefined && (!found.isDirectory() || names.some((name) => at(join(checkout, folder, name)) !== undefined) || (at(join(checkout, folder, 'agents')) !== undefined && agentsDeclare(join(checkout, folder, 'agents'))));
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
      return ROOT_FILES.includes(e.name) || names !== undefined && (e.type !== 'tree' || entries(e.object).some((c) => names.includes(c.name) || c.name === 'agents' || /[^\x20-\x7e]/.test(c.name)));
    });
  };
  for (const [has, what] of [[typeof branch === 'string' ? holds(branch) : inTree(branch), 'the branch'], [holds(main), 'the main checkout']] as const) {
    if (has) throw new Error(`${what} has ${ROOT_FILES.join(', ')}, .claude/settings.json, one of ${PROJECT_FILES['.github']?.join(', ')} in .github, or an agent with MCP servers or hooks in .github/agents or .claude/agents, which could run commands unreviewed in a Copilot worker or turn its CedarLoom hooks off: start it on another agent`);
  }
}

// What keeps a Copilot worker from the CedarLoom hooks, or null.
function hooksOff(env: NodeJS.ProcessEnv): string | null {
  const listed = spawnSync(host.program, ['plugin', 'list', '--json'], { env, encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL', windowsHide: true });
  let plugins: unknown;
  try { plugins = listed.status === 0 ? JSON.parse(listed.stdout) : undefined; } catch { plugins = undefined; }
  const own: unknown = Array.isArray(plugins) ? plugins.find((p) => isObject(p) && p['name'] === 'cedarloom' && p['marketplace'] === 'cedarloom') : undefined;
  if (!isObject(own)) return `copilot plugin list --json names no cedarloom plugin of the marketplace cedarloom: (${host.install('stable').join(' && ')})`;
  if (own['enabled'] !== true) return 'turn the plugin on with copilot plugin enable cedarloom';
  // The project's settings files refuse a start by their presence (refuseBranchHooks), so the user's alone is read here.
  const { off, file } = hooksDisabled(host.stateFolder(env), null);
  return off === null ? `make ${file} readable as plain JSON without comments` : off ? `remove disableAllHooks or disable_all_hooks from ${file}` : null;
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
  // By the events its SDK documents (https://github.com/github/copilot-sdk/blob/main/docs/features/streaming-events.md).
  said: ({ type, data }) => (!isObject(data) ? [] : type === 'assistant.message' ? [text(data['content'])] : type === 'tool.execution_start' ? [toolCall(data['toolName'], data['arguments'])] : type === 'session.error' ? [text(data['message'])] : []),
  readUsage: () => Promise.resolve(unknown('copilot', 'copilot', 'Copilot CLI has no command that prints its usage')),
  // The session of its session.start event.
  session: { id: (output) => firstSession(output, (v) => (v['type'] === 'session.start' && isObject(v['data']) ? v['data']['sessionId'] : undefined), SESSION_ID), open: (id) => [`--resume=${id}`], container: false },
  refuseBranchHooks,
  // Either would take the place of the stored sign-in; COPILOT_GITHUB_TOKEN, which is Copilot's alone, stays
  // (https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli).
  unset: ['GH_TOKEN', 'GITHUB_TOKEN'],
  refuseHooksOff: () => {
    const fix = hooksOff(process.env);
    if (fix) throw new Error(`a Copilot worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
  },
} satisfies WorkerProvider;
