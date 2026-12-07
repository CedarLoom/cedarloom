// Writes the Codex and Antigravity files of the cedarloom plugin from its Claude Code files: the hooks of hooks/claude-code.json,
// the agents of agents/*.md with the model of their role in skills/workflow/models.json, and the Claude Code manifest's version.
// Usage: node .github/scripts/host-files.mjs [--check | --build <folder>]
//   --check: exit 1 when a committed file differs.  --build: also write the installable Antigravity plugin into <folder>.
// Antigravity reads agents/*.md, where the Claude Code agents sit, so its files are committed in antigravity/ and the build copies
// them over a copy of the plugin.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';
import { frontMatter } from './skill-lint.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const plugin = join(root, 'plugins/cedarloom');

// The role whose model each agent runs on; verify runs on the verifier, the strongest reviewer.
const ROLES = { gather: 'light', recheck: 'light', research: 'light', review: 'review', verify: 'review' };
// Per hook script, the tool its PreToolUse entry guards on each host; null leaves the script out on that host. Codex runs no
// question switch: it has no question or plan tool to refuse and no prompt-expansion hook.
const TOOLS = {
  'hooks/github-guard/github-guard.mts': { codex: 'Bash', antigravity: 'run_command' },
  'hooks/ask/ask.mjs': { codex: null, antigravity: 'ask_question' },
};
// SessionStart scripts each host leaves out: the question switch's start state, as above; Antigravity starts every session in
// the mode and reads an away from the machine-wide file.
const START_SKIPS = ['hooks/ask/ask.mjs'];
// The events the other hosts have; UserPromptExpansion has no counterpart.
const EVENTS = ['SessionStart', 'PreToolUse'];
// Codex cuts SessionStart context above about 2,500 tokens; the working rules arrive whole under this limit.
const CONTEXT_LIMITS = { 'hooks/working-rules.mjs': 4000 };
// Claude Code tool names as Antigravity names them; a tool without a counterpart is left out.
const AGY_TOOLS = { Read: 'read_file', Grep: 'read_file', Glob: 'read_file', Edit: 'edit_file', Write: 'write_file', Bash: 'run_command', WebFetch: 'search_web', WebSearch: 'search_web', Agent: 'invoke_subagent' };

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
// A YAML double-quoted scalar as its string; the agent files quote their descriptions.
const unquote = (v) => (v?.startsWith('"') ? JSON.parse(v) : v ?? '');

// The hook handlers of claude-code.json for a host: each { event, matcher, script, args }.
function handlers(host) {
  const { hooks } = readJson(join(plugin, 'hooks/claude-code.json'));
  const out = [];
  for (const event of EVENTS) {
    for (const group of hooks[event] ?? []) {
      for (const { args } of group.hooks) {
        const script = args[0].replace('${CLAUDE_PLUGIN_ROOT}/', '');
        const rest = script === 'skills/workflow/config.mts' ? [...args.slice(1), '--host', host] : args.slice(1);
        if (event === 'SessionStart' && START_SKIPS.includes(script)) continue;
        if (event === 'PreToolUse') {
          if (!(script in TOOLS)) throw new Error(`${script}: add its ${host} tool to TOOLS in host-files.mjs`);
          if (TOOLS[script][host] === null) continue;
        }
        out.push({ event, matcher: event === 'PreToolUse' ? `^${TOOLS[script][host]}$` : group.matcher, script, args: rest });
      }
    }
  }
  return out;
}

// hooks/codex.json: Claude Code's groups, the scripts started through $PLUGIN_ROOT.
function codexHooks() {
  const hooks = {};
  for (const { event, matcher, script, args } of handlers('codex')) {
    const groups = (hooks[event] ??= []);
    let group = groups.find((g) => g.matcher === matcher);
    if (!group) groups.push((group = { matcher, hooks: [] }));
    const limit = CONTEXT_LIMITS[script];
    group.hooks.push({ type: 'command', command: ['node', `"$PLUGIN_ROOT/${script}"`, ...args].join(' '), ...(limit ? { additionalContextLimit: limit } : {}) });
  }
  return { hooks };
}

// Antigravity's hooks.json: one hook named cedarloom; each command runs the script through the adapter, from the plugin folder.
function antigravityHooks() {
  const hook = {};
  for (const { event, matcher, script, args } of handlers('antigravity')) {
    const handler = { type: 'command', command: ['node', './hooks/antigravity.mts', script, ...args].join(' '), timeout: 30 };
    if (event === 'SessionStart') (hook[event] ??= []).push(handler);
    else {
      const groups = (hook[event] ??= []);
      const group = groups.find((g) => g.matcher === matcher);
      if (group) group.hooks.push(handler);
      else groups.push({ matcher, hooks: [handler] });
    }
  }
  return { cedarloom: hook };
}

// The plugin's agents: { name, description, tools, body, role } each, by file name.
function agents() {
  return readdirSync(join(plugin, 'agents')).filter((f) => f.endsWith('.md')).sort().map((file) => {
    const name = file.slice(0, -3);
    const text = readFileSync(join(plugin, 'agents', file), 'utf8');
    const role = ROLES[name];
    if (!role) throw new Error(`agents/${file}: add its role to ROLES in host-files.mjs`);
    const fm = frontMatter(text);
    return { name, description: unquote(fm.description), tools: (fm.tools ?? '').split(',').map((t) => t.trim()).filter(Boolean), body: text.replace(/^---\n[\s\S]*?\n---\n+/, ''), role };
  });
}

// A TOML multi-line basic string.
const tomlText = (s) => `"""\n${s.replace(/\\/g, '\\\\').replace(/"""/g, '""\\"')}"""`;

// Each agent as a Codex agent role, on its role's codex model where the defaults name one.
function codexAgent({ name, description, body, role }, models) {
  const codex = models[role].codex;
  const lines = [`name = ${JSON.stringify(`cedarloom-${name}`)}`, `description = ${JSON.stringify(description)}`];
  if (codex?.model) lines.push(`model = ${JSON.stringify(codex.model)}`);
  if (codex?.effort) lines.push(`model_reasoning_effort = ${JSON.stringify(codex.effort)}`);
  lines.push(`developer_instructions = ${tomlText(body)}`);
  return `${lines.join('\n')}\n`;
}

// Each agent as an Antigravity subagent, on its role's tier.
function antigravityAgent({ name, description, tools, body, role }, models) {
  const mapped = [...new Set(tools.flatMap((t) => AGY_TOOLS[t] ?? []))];
  const tier = models[role].antigravity ?? 'inherit';
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\ntools: [${mapped.join(', ')}]\nmodel: ${tier}\nmainAgent: false\nsubagent: true\n---\n\n${body}`;
}

// Every committed file: path from the plugin folder, content.
export function files() {
  const { models } = readJson(join(plugin, 'skills/workflow/models.json'));
  const manifest = readJson(join(plugin, '.claude-plugin/plugin.json'));
  const list = agents();
  return [
    ['hooks/codex.json', json(codexHooks())],
    ...list.map((a) => [`codex/agents/cedarloom-${a.name}.toml`, codexAgent(a, models)]),
    ['antigravity/plugin.json', json({ name: manifest.name, displayName: manifest.displayName, version: manifest.version, description: manifest.description })],
    ['antigravity/hooks.json', json(antigravityHooks())],
    ...list.map((a) => [`antigravity/agents/${a.name}.md`, antigravityAgent(a, models)]),
  ];
}

// The installable Antigravity plugin: the plugin's files without the other hosts' agents, manifests and the development folders,
// and the committed antigravity/ files at its root. A skill that runs only in Claude Code (metadata.codex "false") loses its
// SKILL.md; its scripts stay for the parts that import them.
function build(out) {
  rmSync(out, { recursive: true, force: true });
  const claudeOnly = readdirSync(join(plugin, 'skills')).filter((n) => frontMatter(readFileSync(join(plugin, 'skills', n, 'SKILL.md'), 'utf8'))?.metadata?.codex === '"false"').map((n) => `skills/${n}/SKILL.md`);
  const skip = new Set(['agents', 'antigravity', 'codex', 'evals', 'test', '.claude-plugin', '.codex-plugin', 'hooks/claude-code.json', 'hooks/codex.json', ...claudeOnly]);
  cpSync(plugin, out, { recursive: true, filter: (src) => !skip.has(src.slice(plugin.length + 1)) });
  cpSync(join(plugin, 'antigravity'), out, { recursive: true });
}

if (isMain(import.meta.url)) {
  const [mode, out] = process.argv.slice(2);
  let stale = false;
  for (const [path, content] of files()) {
    const file = join(plugin, path);
    let current = '';
    try { current = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (mode !== '--check') {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    } else if (current !== content) {
      console.log(`::error::plugins/cedarloom/${path} differs from its Claude Code source: run node .github/scripts/host-files.mjs`);
      stale = true;
    }
  }
  // A committed generated file no source makes any more.
  const made = new Set(files().map(([p]) => p));
  for (const dir of ['codex/agents', 'antigravity/agents']) {
    if (!existsSync(join(plugin, dir))) continue;
    for (const f of readdirSync(join(plugin, dir), { withFileTypes: true }).filter((e) => e.isFile())) {
      if (made.has(`${dir}/${f.name}`)) continue;
      if (mode === '--check') { console.log(`::error::plugins/cedarloom/${dir}/${f.name} has no source agent: run node .github/scripts/host-files.mjs`); stale = true; }
      else rmSync(join(plugin, dir, f.name));
    }
  }
  if (mode === '--build') {
    if (!out) throw new Error('usage: node .github/scripts/host-files.mjs --build <folder>');
    build(resolve(out));
  }
  if (stale) process.exitCode = 1;
}
