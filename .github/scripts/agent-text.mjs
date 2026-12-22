// Each agent loads its own tools and commands alone: the text an agent loads (its session-start hook output, notes, agents and
// native rules) names no tool or command of another agent. The shared texts every agent loads name none (check.mjs, Agent-neutral text).
// Usage: node .github/scripts/agent-text.mjs   prints one line per hit and exits 1 on any.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { files, handlers } from './agent-files.mjs';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const plugin = join(root, 'plugins/cedarloom');

// Each agent's command prefixes, tools and built-in commands, as PCRE and JavaScript patterns. OpenCode's tools are common words, so
// they count in code form before "tool"; Antigravity's bare slash commands cannot be told from a path.
export const NAMES = {
  claude: ['/cedarloom:', '/cedarloom-skills:', 'AskUserQuestion', 'EnterPlanMode', '/code-review', '/security-review', '/skill-doctor', '/output-style', '(?<![\\w.-])/(?:clear|compact)\\b'],
  codex: ['\\$cedarloom:', '\\$cedarloom-skills:'],
  antigravity: ['ask_question', 'run_command', 'invoke_subagent', 'search_web'],
  opencode: ['@cedarloom-', '@cedarloom-skills-', '`(?:question|shell|subagent|skill|webfetch|websearch)` tool'],
  copilot: ['ask_user'],
};

// The files only one agent loads, from the plugin folder; its notes from the repository.
const OWN = {
  claude: ['packages/hosts/src/agent/claude-notes.md', 'instructions/style.md', 'instructions/worker.md', 'claude-code/agents'],
  codex: ['packages/hosts/src/agent/codex-notes.md', 'codex/agents'],
  antigravity: ['packages/hosts/src/agent/antigravity-notes.md', 'agents', 'rules'],
  opencode: ['packages/hosts/src/agent/opencode-notes.md', 'opencode/agents'],
  copilot: ['packages/hosts/src/agent/copilot-notes.md', 'copilot/agents'],
};

// A file or folder of the plugin: the host files as agent-files.mjs makes them, which git does not hold, else from the source.
const read = (path) => {
  const made = files().filter(([p]) => p === path || p.startsWith(`${path}/`)).map(([p, text]) => [p, text]);
  if (made.length) return made;
  const full = join(path.startsWith('packages/') ? root : plugin, path);
  try { return readdirSync(full).map((f) => [`${path}/${f}`, readFileSync(join(full, f), 'utf8')]); } catch (e) { if (e.code !== 'ENOTDIR') throw e; }
  return [[path, readFileSync(full, 'utf8')]];
};

// The context the agent's session-start scripts add, run on the defaults: an empty home and project folder.
function startText(agent) {
  const home = mkdtempSync(join(tmpdir(), 'agent-text-'));
  try {
    const env = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_STATE_HOME: join(home, '.state') };
    const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'agent-text', cwd: home });
    return handlers(agent).filter((h) => h.event === 'SessionStart').map(({ script, args }) => {
      const r = spawnSync(process.execPath, [join(plugin, script), ...args], { cwd: home, env, input, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`${script} ${args.join(' ')}: exit ${r.status}: ${r.stderr}`);
      return [`${script} --agent ${agent}`, r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput?.additionalContext ?? '' : ''];
    });
  } finally { rmSync(home, { recursive: true, force: true }); }
}

// Each hit as "<agent> loads <file>: <name> of <other agent>".
export function hits(texts = (agent) => [...OWN[agent].flatMap(read), ...startText(agent)]) {
  return Object.keys(NAMES).flatMap((agent) => texts(agent).flatMap(([file, text]) => Object.entries(NAMES).filter(([other]) => other !== agent)
    .flatMap(([other, names]) => names.flatMap((name) => [...text.matchAll(new RegExp(name, 'g'))].map((m) => `${agent} loads ${file}: ${m[0]} of ${other}`)))));
}

if (isMain(import.meta.url)) {
  const found = hits();
  for (const hit of found) console.log(`::error::${hit}`);
  console.log(`${Object.keys(NAMES).length} agents checked, ${found.length} other agents' names`);
  process.exit(found.length ? 1 : 0);
}
