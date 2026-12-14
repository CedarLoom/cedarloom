// Each host loads its own tools and commands alone: the text a host loads (its session-start hook output, notes, agents and
// native rules) names no tool or command of another host. The shared texts every host loads name none (check.mjs, Host-neutral text).
// Usage: node .github/scripts/host-text.mjs   prints one line per hit and exits 1 on any.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handlers } from './host-files.mjs';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const plugin = join(root, 'plugins/cedarloom');

// Each host's command prefixes, tools and built-in commands, as PCRE and JavaScript patterns. OpenCode's tools are common words, so
// they count in code form before "tool"; Antigravity's bare slash commands cannot be told from a path.
export const NAMES = {
  claude: ['/cedarloom:', 'AskUserQuestion', 'EnterPlanMode', '/code-review', '/security-review', '/skill-doctor', '/output-style', '(?<![\\w.-])/(?:clear|compact)\\b'],
  codex: ['\\$cedarloom:'],
  antigravity: ['ask_question', 'run_command', 'invoke_subagent', 'search_web'],
  opencode: ['@cedarloom-', '`(?:question|shell|subagent|skill|webfetch|websearch)` tool'],
};

// The files only one host loads, from the plugin folder.
const OWN = {
  claude: ['providers/agent/claude-notes.md', 'instructions/style.md', 'instructions/worker.md', 'claude-code/agents'],
  codex: ['providers/agent/codex-notes.md', 'codex/agents'],
  antigravity: ['providers/agent/antigravity-notes.md', 'agents', 'rules'],
  opencode: ['providers/agent/opencode-notes.md', 'opencode/agents'],
};

const read = (path) => {
  const full = join(plugin, path);
  try { return readdirSync(full).map((f) => [`${path}/${f}`, readFileSync(join(full, f), 'utf8')]); } catch (e) { if (e.code !== 'ENOTDIR') throw e; }
  return [[path, readFileSync(full, 'utf8')]];
};

// The context the host's session-start scripts add, run on the defaults: an empty home and project folder.
function startText(host) {
  const home = mkdtempSync(join(tmpdir(), 'host-text-'));
  try {
    const env = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), XDG_STATE_HOME: join(home, '.state') };
    const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'host-text', cwd: home });
    return handlers(host).filter((h) => h.event === 'SessionStart').map(({ script, args }) => {
      const r = spawnSync(process.execPath, [join(plugin, script), ...args], { cwd: home, env, input, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`${script} ${args.join(' ')}: exit ${r.status}: ${r.stderr}`);
      return [`${script} --host ${host}`, r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput?.additionalContext ?? '' : ''];
    });
  } finally { rmSync(home, { recursive: true, force: true }); }
}

// Each hit as "<host> loads <file>: <name> of <other host>".
export function hits(texts = (host) => [...OWN[host].flatMap(read), ...startText(host)]) {
  return Object.keys(NAMES).flatMap((host) => texts(host).flatMap(([file, text]) => Object.entries(NAMES).filter(([other]) => other !== host)
    .flatMap(([other, names]) => names.flatMap((name) => [...text.matchAll(new RegExp(name, 'g'))].map((m) => `${host} loads ${file}: ${m[0]} of ${other}`)))));
}

if (isMain(import.meta.url)) {
  const found = hits();
  for (const hit of found) console.log(`::error::${hit}`);
  console.log(`${Object.keys(NAMES).length} hosts checked, ${found.length} other hosts' names`);
  process.exit(found.length ? 1 : 0);
}
