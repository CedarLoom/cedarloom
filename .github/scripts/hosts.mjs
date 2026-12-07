// Writes the files of the other hosts from the Claude Code files of plugins/cedarloom: the Codex hooks file, committed, and the
// Antigravity plugin, a build folder.
// Usage: node .github/scripts/hosts.mjs [--check] [--antigravity <folder>]   (without either: writes hooks/codex.json; --check: exit 1
// when it differs; --antigravity: builds the plugin in a new folder or over an earlier build)
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './main.mjs';
import { frontMatter } from './skill-lint.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const plugin = join(root, 'plugins/cedarloom');
const CLAUDE_ROOT = '${CLAUDE_PLUGIN_ROOT}/';

// The hook scripts every host runs. The away switch (hooks/ask/ask.mjs) reads Claude Code's permission modes and entrypoint, and the
// model line (skills/workflow/config.mts) names Claude models: both run in Claude Code alone.
const PORTED = ['hooks/working-rules.mjs', 'hooks/mishap-line.mts', 'hooks/github-guard/github-guard.mts'];

// Per host: its event for each Claude Code event, its tool for each Claude Code tool, the session sources it knows, and its command line.
const HOSTS = {
  // https://learn.chatgpt.com/docs/hooks: the shell tool is Bash, plugin hooks get $PLUGIN_ROOT, and context above 2,500 tokens is cut
  // unless additionalContextLimit allows it.
  codex: {
    events: { SessionStart: 'SessionStart', PreToolUse: 'PreToolUse' },
    tools: { Bash: 'Bash' },
    sources: ['startup', 'resume', 'clear', 'compact', 'fork'],
    groupBySource: false,
    hook: (script, args, event) => ({ type: 'command', command: line('$PLUGIN_ROOT', script, args), ...(event === 'SessionStart' ? { additionalContextLimit: 4000 } : {}) }),
  },
  // The hooks page Antigravity embeds: SessionStart runs once per new session, the shell tool is run_command, and a plugin hook
  // starts in the plugin folder with camelCase input, which hooks/antigravity.mts turns into Claude Code's.
  antigravity: {
    events: { SessionStart: 'SessionStart', PreToolUse: 'PreToolUse' },
    tools: { Bash: 'run_command' },
    sources: ['startup'],
    groupBySource: true,
    hook: (script, args) => ({ type: 'command', command: ['node hooks/antigravity.mts', script, ...args].join(' ') }),
  },
};

const line = (base, script, args) => [`node "${base}/${script}"`, ...args].join(' ');

// The hooks file of a host from Claude Code's: each group keeps the ported scripts and the matcher parts the host knows.
export function hostHooks(claude, host) {
  const { events, tools, sources, groupBySource, hook } = HOSTS[host];
  const out = {};
  for (const [event, groups] of Object.entries(claude.hooks)) {
    const to = events[event];
    if (!to) continue;
    for (const group of groups) {
      const hooks = group.hooks.flatMap(({ args }) => {
        const [script, ...rest] = args;
        if (!script.startsWith(CLAUDE_ROOT)) throw new Error(`hooks/claude-code.json: ${script} does not start with ${CLAUDE_ROOT}`);
        const path = script.slice(CLAUDE_ROOT.length);
        return PORTED.includes(path) ? [hook(path, rest, to)] : [];
      });
      const parts = group.matcher.split('|').map((p) => (event === 'SessionStart' ? (sources.includes(p) ? p : null) : tools[p] ?? null)).filter(Boolean);
      if (!hooks.length || !parts.length) continue;
      const matchers = event === 'SessionStart' && groupBySource ? parts : [parts.join('|')];
      (out[to] ??= []).push(...matchers.map((matcher) => ({ matcher, hooks })));
    }
  }
  return { hooks: out };
}

const read = (path) => readFileSync(join(plugin, path), 'utf8');
const unquote = (v) => (v ?? '').replace(/^"(.*)"$/, '$1');

// The plugin's files without its tests in folder, replacing only an earlier build (one with plugin.json). A Claude Code skill would
// load and then fail: its SKILL.md, which the host discovers, is left out; the watcher imports its modules.
function copyPlugin(folder) {
  if (existsSync(folder) && !existsSync(join(folder, 'plugin.json'))) throw new Error(`${folder} exists and holds no plugin.json: name a new folder or an earlier build`);
  rmSync(folder, { recursive: true, force: true });
  cpSync(plugin, folder, { recursive: true, filter: (src) => !['test', 'evals'].includes(src.slice(plugin.length + 1).split('/')[0]) });
  for (const name of readdirSync(join(plugin, 'skills'))) {
    if (unquote(frontMatter(read(`skills/${name}/SKILL.md`)).metadata?.['claude-only']) === 'true') rmSync(join(folder, 'skills', name, 'SKILL.md'));
  }
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const claudeHooks = () => JSON.parse(read('hooks/claude-code.json'));

// Antigravity's tools for each Claude Code tool an agent names, by the agent mapping of the migration guide its app embeds; Skill and
// Agent have none. Its own agents include research, so each agent is named cedarloom-<name>.
const ANTIGRAVITY_TOOLS = { Read: ['read_file'], Glob: ['read_file'], Grep: ['read_file'], Edit: ['edit_file'], Write: ['write_file'], Bash: ['run_command', 'manage_task'], WebSearch: ['search_web'], WebFetch: ['search_web'], Skill: [], Agent: [] };
// Where `agy plugin install` copies the plugin; an agent's links name plugin files there.
const ANTIGRAVITY_HOME = join(homedir(), '.gemini/config/plugins/cedarloom/');

export function antigravityAgent(text, home = ANTIGRAVITY_HOME) {
  const fm = frontMatter(text);
  const tools = [...new Set((fm.tools ?? '').split(',').map((t) => t.trim()).filter(Boolean).flatMap((t) => {
    if (!(t in ANTIGRAVITY_TOOLS)) throw new Error(`agent ${fm.name}: no Antigravity tool for ${t}`);
    return ANTIGRAVITY_TOOLS[t];
  }))];
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, '').replaceAll(CLAUDE_ROOT, home);
  return ['---', `name: cedarloom-${fm.name}`, `description: ${fm.description}`, 'subagent: true', 'mainAgent: false', `tools: [${tools.join(', ')}]`, '---', body].join('\n');
}

// The Antigravity plugin in folder: the plugin's files, plugin.json, hooks.json at the root (one named hook) and the agents.
export function buildAntigravity(folder) {
  copyPlugin(folder);
  const { version, description, author, homepage, repository, license } = JSON.parse(read('.claude-plugin/plugin.json'));
  writeFileSync(join(folder, 'plugin.json'), json({ name: 'cedarloom', displayName: 'CedarLoom', description, version, author, homepage, repository, license }));
  const { hooks } = hostHooks(claudeHooks(), 'antigravity');
  writeFileSync(join(folder, 'hooks.json'), json({ cedarloom: { SessionStart: hooks.SessionStart.flatMap((g) => g.hooks), PreToolUse: hooks.PreToolUse } }));
  for (const file of readdirSync(join(plugin, 'agents'))) {
    rmSync(join(folder, 'agents', file));
    writeFileSync(join(folder, 'agents', `cedarloom-${file}`), antigravityAgent(read(`agents/${file}`)));
  }
}

const codexHooks = () => json(hostHooks(claudeHooks(), 'codex'));

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { check: { type: 'boolean' }, antigravity: { type: 'string' } } });
  const file = join(plugin, 'hooks/codex.json');
  if (values.check) {
    if (readFileSync(file, 'utf8') !== codexHooks()) {
      console.log('::error::plugins/cedarloom/hooks/codex.json differs from hooks/claude-code.json: run node .github/scripts/hosts.mjs');
      process.exitCode = 1;
    }
  } else if (!values.antigravity) writeFileSync(file, codexHooks());
  if (values.antigravity) buildAntigravity(resolve(values.antigravity));
}
