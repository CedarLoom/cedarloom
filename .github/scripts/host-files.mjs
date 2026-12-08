// Writes the Codex, Antigravity and OpenCode files of the cedarloom plugin from its Claude Code files: the hooks of
// hooks/claude-code.json, the agents of agents/*.md with the model of their role in skills/workflow/models.json, the skills
// OpenCode registers, and the Claude Code manifest's version.
// Usage: node .github/scripts/host-files.mjs [--check | --build <folder>]
//   --check: exit 1 when a committed file differs.  --build: also write the installable Antigravity plugin into <folder>.
// Antigravity reads agents/*.md, where the Claude Code agents sit, so its files are committed in antigravity/ and the build copies
// them over a copy of the plugin. OpenCode loads the plugin folder itself: package.json names hooks/opencode.mts, which reads
// opencode/plugin.json.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';
import { flag, frontMatter } from './skill-lint.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const plugin = join(root, 'plugins/cedarloom');

// The role whose model each agent runs on; verify runs on the verifier, the strongest reviewer.
const ROLES = { gather: 'light', recheck: 'light', research: 'light', review: 'review', verify: 'review' };
// Per hook script, the tool its PreToolUse entry guards on each host; null leaves the script out on that host. Codex runs no
// question switch: it has no question or plan tool to refuse and no prompt-expansion hook.
const TOOLS = {
  'hooks/github-guard/github-guard.mts': { codex: 'Bash', antigravity: 'run_command', opencode: 'shell' },
  'hooks/ask/ask.mjs': { codex: null, antigravity: 'ask_question', opencode: 'question' },
};
// The scripts that take the host they run on.
const HOST_ARG = ['skills/workflow/config.mts', 'hooks/ask/ask.mjs'];
// The events the other hosts have; UserPromptExpansion has no counterpart.
const EVENTS = ['SessionStart', 'PreToolUse'];
// Codex cuts SessionStart context above about 2,500 tokens; the working rules and the host notes arrive whole under this limit.
const CONTEXT_LIMITS = { 'hooks/working-rules.mjs': 4000, 'skills/workflow/config.mts': 4000 };
// The Antigravity and OpenCode manifests' description: the coordinator, the assistant and the watcher run only in Claude Code.
const HOST_DESCRIPTION = 'Picks the flow for each task by its risk class, sets up and maintains a repository, adds the working rules, the GitHub guard, the away switch and the mishap log. Each feature is switched in cedarloom.json.';
// Only Claude Code fills in ${CLAUDE_PLUGIN_ROOT}, so an agent body's link to the findings rule becomes the rule itself.
const FINDINGS_LINK = /\[failure scenario\]\(\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/workflow\/review-findings\.md\)/g;
const FINDINGS_RULE = 'failure scenario (the inputs or state and the wrong result, or a written rule of the repository it breaks)';
// Claude Code tool names as Antigravity names them; a tool without a counterpart is left out.
const AGY_TOOLS = { Read: 'read_file', Grep: 'read_file', Glob: 'read_file', Edit: 'edit_file', Write: 'write_file', Bash: 'run_command', WebFetch: 'search_web', WebSearch: 'search_web', Agent: 'invoke_subagent' };
// Claude Code tool names as OpenCode's permission actions, and the effect each gets in an OpenCode agent: every other action, MCP
// tools included, is denied. Shell commands and edits ask, as a Claude Code subagent's do by default, so no user rule is widened.
const OPENCODE_ACTIONS = { Read: 'read', Grep: 'grep', Glob: 'glob', Edit: 'edit', Write: 'edit', Bash: 'shell', WebFetch: 'webfetch', WebSearch: 'websearch', Agent: 'subagent', Skill: 'skill' };
const OPENCODE_ASKS = ['shell', 'edit'];

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
// A YAML double-quoted scalar as its string; the agent files quote their descriptions.
const unquote = (v) => (v?.startsWith('"') ? JSON.parse(v) : v ?? '');

// The hook handlers of claude-code.json for a host: each { event, matcher, tool, script, args, block }; block: Claude Code refuses
// the call when the script fails.
function handlers(host) {
  const { hooks } = readJson(join(plugin, 'hooks/claude-code.json'));
  const out = [];
  for (const event of EVENTS) {
    for (const group of hooks[event] ?? []) {
      for (const { args, onFailure } of group.hooks) {
        const script = args[0].replace('${CLAUDE_PLUGIN_ROOT}/', '');
        const rest = HOST_ARG.includes(script) ? [...args.slice(1), '--host', host] : args.slice(1);
        if (event === 'PreToolUse') {
          if (!(script in TOOLS)) throw new Error(`${script}: add its ${host} tool to TOOLS in host-files.mjs`);
          if (TOOLS[script][host] === null) continue;
        }
        const tool = event === 'PreToolUse' ? TOOLS[script][host] : undefined;
        out.push({ event, matcher: tool ? `^${tool}$` : group.matcher, tool, script, args: rest, block: onFailure === 'block' });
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

// OpenCode's plugin.json, which hooks/opencode.mts reads: the start scripts and the tool scripts by tool, each { args, block },
// and the skills it registers, the Claude-only ones (metadata.claude-only "true") left out.
function opencodePlugin() {
  const hooks = { SessionStart: [], PreToolUse: {} };
  for (const { event, tool, script, args, block } of handlers('opencode')) {
    const entry = { args: [script, ...args], ...(block ? { block } : {}) };
    if (event === 'SessionStart') hooks.SessionStart.push(entry);
    else (hooks.PreToolUse[tool] ??= []).push(entry);
  }
  const skills = readdirSync(join(plugin, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort().flatMap((name) => {
    const fm = frontMatter(readFileSync(join(plugin, 'skills', name, 'SKILL.md'), 'utf8'));
    if (fm?.metadata?.['claude-only'] === '"true"') return [];
    return [{ name, description: unquote(fm.description), autoinvoke: !flag(fm, 'disable-model-invocation') }];
  });
  return { hooks, skills };
}

// The plugin's agents: { name, description, tools, body, role } each, by file name.
function agents() {
  return readdirSync(join(plugin, 'agents')).filter((f) => f.endsWith('.md')).sort().map((file) => {
    const name = file.slice(0, -3);
    const text = readFileSync(join(plugin, 'agents', file), 'utf8');
    const role = ROLES[name];
    if (!role) throw new Error(`agents/${file}: add its role to ROLES in host-files.mjs`);
    const fm = frontMatter(text);
    const body = text.replace(/^---\n[\s\S]*?\n---\n+/, '').replace(FINDINGS_LINK, FINDINGS_RULE);
    if (body.includes('${CLAUDE_PLUGIN_ROOT}')) throw new Error(`agents/${file}: \${CLAUDE_PLUGIN_ROOT} works only in Claude Code; map it in host-files.mjs`);
    return { name, description: unquote(fm.description), tools: (fm.tools ?? '').split(',').map((t) => t.trim()).filter(Boolean), body, role };
  });
}

// A TOML multi-line basic string.
const tomlText = (s) => `"""\n${s.replace(/\\/g, '\\\\').replace(/"""/g, '""\\"')}"""`;

// The first candidate on host of a role in the defaults, a grade's row on host included; review's across its reviewers in order.
function firstOn({ models, grades }, role, host) {
  const entries = typeof models[role] === 'string' ? [models[role]] : models[role];
  return entries.flatMap((e) => (typeof e === 'string' ? (grades[host]?.[e] ? [{ ...grades[host][e], host }] : []) : [e].flat())).find((c) => c.host === host);
}

// Each agent as a Codex agent role, on its role's first Codex candidate where the defaults name one.
function codexAgent({ name, description, body, role }, models) {
  const codex = firstOn(models, role, 'codex');
  const lines = [`name = ${JSON.stringify(`cedarloom-${name}`)}`, `description = ${JSON.stringify(description)}`];
  if (codex?.model) lines.push(`model = ${JSON.stringify(codex.model)}`);
  if (codex?.effort) lines.push(`model_reasoning_effort = ${JSON.stringify(codex.effort)}`);
  lines.push(`developer_instructions = ${tomlText(body)}`);
  return `${lines.join('\n')}\n`;
}

// Each agent as an Antigravity subagent, on its role's first Antigravity candidate where the defaults name one, else the host default.
function antigravityAgent({ name, description, tools, body, role }, models) {
  const mapped = [...new Set(tools.flatMap((t) => AGY_TOOLS[t] ?? []))];
  const tier = firstOn(models, role, 'antigravity')?.model ?? 'inherit';
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\ntools: [${mapped.join(', ')}]\nmodel: ${tier}\nmainAgent: false\nsubagent: true\n---\n\n${body}`;
}

// Each agent as an OpenCode subagent, limited to the actions of its tools (the last matching rule wins), on its role's first
// OpenCode candidate where the defaults name one, else the model of the session that starts it.
function opencodeAgent({ description, tools, body, role }, models) {
  const rule = (action, effect) => `  - action: ${JSON.stringify(action)}\n    resource: "*"\n    effect: ${effect}\n`;
  const allowed = [...new Set(tools.flatMap((t) => OPENCODE_ACTIONS[t] ?? []))];
  const rules = [rule('*', 'deny'), ...allowed.map((a) => rule(a, OPENCODE_ASKS.includes(a) ? 'ask' : 'allow'))].join('');
  const c = firstOn(models, role, 'opencode');
  const model = c ? `model: ${c.model}${c.effort ? `#${c.effort}` : ''}\n` : '';
  return `---\ndescription: ${JSON.stringify(description)}\nmode: subagent\n${model}permissions:\n${rules}---\n\n${body}`;
}

// Every committed file: path from the plugin folder, content.
export function files() {
  const models = readJson(join(plugin, 'skills/workflow/models.json'));
  const manifest = readJson(join(plugin, '.claude-plugin/plugin.json'));
  const list = agents();
  return [
    ['hooks/codex.json', json(codexHooks())],
    ...list.map((a) => [`codex/agents/cedarloom-${a.name}.toml`, codexAgent(a, models)]),
    ['antigravity/plugin.json', json({ name: manifest.name, displayName: manifest.displayName, version: manifest.version, description: HOST_DESCRIPTION })],
    ['antigravity/hooks.json', json(antigravityHooks())],
    ...list.map((a) => [`antigravity/agents/${a.name}.md`, antigravityAgent(a, models)]),
    ['package.json', json({ name: manifest.name, version: manifest.version, description: HOST_DESCRIPTION, private: true, exports: { '.': './hooks/opencode.mts' } })],
    ['opencode/plugin.json', json(opencodePlugin())],
    ...list.map((a) => [`opencode/agents/cedarloom-${a.name}.md`, opencodeAgent(a, models)]),
  ];
}

// The installable Antigravity plugin: the plugin's files without the other hosts' agents, manifests and the development folders,
// and the committed antigravity/ files at its root. A skill that runs only in Claude Code (metadata.claude-only "true") loses its
// SKILL.md; its scripts stay for the parts that import them.
function build(out) {
  // The folder is replaced whole, so it must be new or an earlier build, and outside the repository.
  const earlier = () => { try { return readJson(join(out, 'plugin.json')).name === 'cedarloom'; } catch { return false; } };
  if (out === root || out.startsWith(`${root}/`) || root.startsWith(`${out}/`) || (existsSync(out) && !earlier())) throw new Error(`--build ${out}: give a new folder outside the repository, or an earlier build`);
  rmSync(out, { recursive: true, force: true });
  const claudeOnly = readdirSync(join(plugin, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).filter((n) => frontMatter(readFileSync(join(plugin, 'skills', n, 'SKILL.md'), 'utf8'))?.metadata?.['claude-only'] === '"true"').map((n) => `skills/${n}/SKILL.md`);
  const skip = new Set(['agents', 'antigravity', 'codex', 'opencode', 'evals', 'test', '.claude-plugin', '.codex-plugin', 'package.json', 'hooks/claude-code.json', 'hooks/codex.json', 'hooks/opencode.mts', ...claudeOnly]);
  cpSync(plugin, out, { recursive: true, filter: (src) => !skip.has(src.slice(plugin.length + 1)) });
  cpSync(join(plugin, 'antigravity'), out, { recursive: true });
}

if (isMain(import.meta.url)) {
  const [mode, out, ...extra] = process.argv.slice(2);
  if (!(mode === undefined || (mode === '--check' && out === undefined) || (mode === '--build' && out)) || extra.length) throw new Error('usage: node .github/scripts/host-files.mjs [--check | --build <folder>]');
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
  for (const dir of ['codex/agents', 'antigravity/agents', 'opencode/agents']) {
    if (!existsSync(join(plugin, dir))) continue;
    for (const f of readdirSync(join(plugin, dir), { withFileTypes: true }).filter((e) => e.isFile())) {
      if (made.has(`${dir}/${f.name}`)) continue;
      if (mode === '--check') { console.log(`::error::plugins/cedarloom/${dir}/${f.name} has no source agent: run node .github/scripts/host-files.mjs`); stale = true; }
      else rmSync(join(plugin, dir, f.name));
    }
  }
  if (mode === '--build') build(resolve(out));
  if (stale) process.exitCode = 1;
}
