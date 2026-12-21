// Writes the host files of the cedarloom plugin from its sources: every host's agents from instructions/agents/*.md, each with
// the defaults of its role in core/models.json where that host's agent file takes them, the Codex, Antigravity and OpenCode hooks of hooks/claude-code.json, the skills OpenCode registers, the Claude Code manifest's version, and Antigravity's rule from the output style.
// git holds none of them but package.json, the plugin's workspace package (.gitignore): the build writes them into each host's
// bundle, and running the plugin from its source needs them written into plugins/cedarloom first (docs/development.md#host-files).
// Usage: node .github/scripts/agent-files.mjs [--check]   --check: exit 1 when package.json differs, git holds a host file or a
// source is out of step.
// Antigravity reads agents/, rules/ and hooks.json from the plugin root alone, so its files sit there, its manifest in
// .antigravity-plugin/, and the Claude Code agents in claude-code/agents/, which the Claude Code manifest lists.
// OpenCode loads the plugin folder itself: package.json names hooks/opencode.mts, which reads opencode/plugin.json.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './main.mjs';
import { flag, frontMatter, readFrontMatter } from '../../plugins/cedarloom/core/front-matter.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const plugin = join(root, 'plugins/cedarloom');
// The one source of each agent, from the plugin folder.
const AGENT_SOURCES = 'instructions/agents';
// The one host file git holds: the plugin's workspace package.
const COMMITTED = ['package.json'];

// The role whose model each agent runs on; verify runs on the verifier, the strongest reviewer.
const ROLES = { recheck: 'light', research: 'light', review: 'review', verify: 'review' };
// The hook map: per Claude Code hook, what each other host runs it on, or { lacks } with why that host has no counterpart.
// EVENTS: per event, the host's event of the same name, true, or { lacks }. TOOLS: per PreToolUse script and matcher, the host's
// tool or tools. Sources: https://learn.chatgpt.com/docs/hooks, https://antigravity.google/docs/hooks,
// https://opencode.ai/docs/build/plugins/server and OpenCode's tool sources (write, edit, patch).
const EVENTS = {
  SessionStart: { codex: true, antigravity: true, opencode: true },
  SubagentStart: {
    codex: true,
    antigravity: { lacks: 'Antigravity has no subagent start event; a subagent works from its brief' },
    opencode: { lacks: 'OpenCode has no subagent start event; its context hook adds the start context to each request of every session, a subagent\'s too' },
  },
  UserPromptExpansion: {
    codex: { lacks: 'Codex has no prompt-expansion event; its UserPromptSubmit hook reads a typed $cedarloom:away' },
    antigravity: { lacks: 'Antigravity has no prompt-expansion event; /away runs the away script' },
    opencode: { lacks: 'OpenCode has no prompt-expansion hook; the away skill runs the away script' },
  },
  UserPromptSubmit: {
    codex: true,
    antigravity: { lacks: 'Antigravity\'s hooks have no prompt-submit event (PreInvocation may fire at each model step); the question switch reads the away state at each ask_question call' },
    opencode: { lacks: 'OpenCode\'s prompt hook cannot add system text; its context hook runs the question switch at each request' },
  },
};
const TOOLS = {
  'hooks/guard/guard.mts Bash|Monitor|PowerShell': { codex: 'Bash', antigravity: 'run_command', opencode: 'shell' },
  // Codex writes files through apply_patch alone; OpenCode offers a model either write and edit or patch.
  'hooks/guard/guard.mts Write|Edit|MultiEdit|NotebookEdit': { codex: 'apply_patch', antigravity: ['write_file', 'edit_file'], opencode: ['write', 'edit', 'patch'] },
  'hooks/ask/ask.mts AskUserQuestion|EnterPlanMode': { codex: { lacks: 'Codex has no question tool or plan mode to refuse' }, antigravity: 'ask_question', opencode: 'question' },
};
// The scripts that take the agent they run on.
const AGENT_ARG = ['core/config.mts', 'hooks/ask/ask.mts', 'hooks/guard/guard.mts', 'hooks/working-rules.mts'];
// Codex cuts SessionStart context above about 2,500 tokens; the working rules and the agent notes arrive whole under this limit.
const CONTEXT_LIMITS = { 'hooks/working-rules.mts': 4000, 'core/config.mts': 4000 };
// The Antigravity and OpenCode manifests' description: the watcher needs Claude Code, so its follow-ups and merges stay out.
const AGENT_DESCRIPTION = 'Picks the flow for each task by its risk class, sets up and maintains a repository, starts one worker per issue, adds the working rules, the guard, the away switch and the mishap log. Each feature is switched in cedarloom.json.';
// Only Claude Code fills in ${CLAUDE_PLUGIN_ROOT}, so an agent body's link to the findings rule becomes the rule itself.
const FINDINGS_LINK = /\[failure scenario\]\(\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/workflow\/references\/review-findings\.md\)/g;
const FINDINGS_RULE = 'failure scenario (the inputs or state and the wrong result, or a written rule it breaks: of the repository, the workflow skill or the spec)';
// Claude Code tool names as Antigravity names them; a tool without a counterpart is left out.
const AGY_TOOLS = { Read: 'read_file', Grep: 'read_file', Glob: 'read_file', Edit: 'edit_file', Write: 'write_file', Bash: 'run_command', WebFetch: 'search_web', WebSearch: 'search_web', Agent: 'invoke_subagent' };
// Claude Code tool names as OpenCode's permission actions, and the effect each gets in an OpenCode agent: every other action, MCP
// tools included, is denied. Shell commands and edits ask, as a Claude Code subagent's do by default, so no user rule is widened.
const OPENCODE_ACTIONS = { Read: 'read', Grep: 'grep', Glob: 'glob', Edit: 'edit', Write: 'edit', Bash: 'shell', WebFetch: 'webfetch', WebSearch: 'websearch', Agent: 'subagent', Skill: 'skill' };
const OPENCODE_ASKS = ['shell', 'edit'];

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

// The hook handlers of claude-code.json for an agent: each { event, matcher, tool, script, args, block }, one per tool; block: the host
// refuses the call when the script fails. A Claude Code hook the map does not name fails, so none is left out unseen.
export function handlers(agent) {
  const { hooks } = readJson(join(plugin, 'hooks/claude-code.json'));
  const out = [];
  for (const [event, groups] of Object.entries(hooks)) {
    for (const group of groups) {
      for (const { args, onFailure } of group.hooks) {
        const script = args[0].replace('${CLAUDE_PLUGIN_ROOT}/', '');
        const rest = AGENT_ARG.includes(script) ? [...args.slice(1), '--agent', agent] : args.slice(1);
        const entry = event === 'PreToolUse' ? `${script} ${group.matcher}` : event;
        // Claude Code runs its own hooks as they are.
        const on = agent === 'claude' ? true : (event === 'PreToolUse' ? TOOLS : EVENTS)[entry]?.[agent];
        if (on === undefined) throw new Error(`${event} ${entry}: add its ${agent} counterpart to the hook map in agent-files.mjs`);
        if (on.lacks) continue;
        const block = onFailure === 'block';
        if (on === true) out.push({ event, matcher: group.matcher, script, args: rest, block });
        else for (const tool of [on].flat()) out.push({ event, matcher: `^${tool}$`, tool, script, args: rest, block });
      }
    }
  }
  return out;
}

// docs/plugins/index.md with its hook table written from the hook map: each Claude Code hook and what each other host runs it on.
const HOOKS_DOC = join(root, 'docs/plugins/index.md');
export function hooksDoc(text = readFileSync(HOOKS_DOC, 'utf8')) {
  const [start, end] = ['<!-- generated:hooks -->', '<!-- /generated:hooks -->'];
  const [before, rest] = text.split(start);
  const after = rest?.split(end)[1];
  if (after === undefined) throw new Error(`docs/plugins/index.md: add the lines ${start} and ${end} around the hook table`);
  const cell = (on) => (on === true ? 'yes' : on.lacks ? `no: ${on.lacks}` : `yes: ${[on].flat().map((t) => `\`${t}\``).join(', ')}`);
  const rows = [...Object.entries(EVENTS), ...Object.entries(TOOLS).map(([key, on]) => [`PreToolUse ${key.replace(' ', ' on ')}`, on])];
  const table = [
    '| Claude Code hook | Codex | Antigravity | OpenCode |',
    '| --- | --- | --- | --- |',
    ...rows.map(([hook, on]) => `| ${[hook, ...['codex', 'antigravity', 'opencode'].map((a) => cell(on[a]))].map((c) => c.replace(/[\\|]/g, '\\$&')).join(' | ')} |`),
  ];
  return `${before}${start}\n${table.join('\n')}\n${end}${after}`;
}

// hooks/codex.json: Claude Code's groups, the scripts started through $PLUGIN_ROOT.
function codexHooks() {
  const hooks = {};
  for (const { event, matcher, script, args, block } of handlers('codex')) {
    const groups = (hooks[event] ??= []);
    let group = groups.find((g) => g.matcher === matcher);
    if (!group) groups.push((group = { matcher, hooks: [] }));
    const limit = CONTEXT_LIMITS[script];
    group.hooks.push({ type: 'command', command: ['node', `"$PLUGIN_ROOT/${script}"`, ...args].join(' '), ...(limit ? { additionalContextLimit: limit } : {}), ...(block ? { onFailure: 'block' } : {}) });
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
// and the skills it registers.
function opencodePlugin() {
  const hooks = { SessionStart: [], PreToolUse: {} };
  for (const { event, tool, script, args, block } of handlers('opencode')) {
    const entry = { args: [script, ...args], ...(block ? { block } : {}) };
    if (event === 'SessionStart') hooks.SessionStart.push(entry);
    else (hooks.PreToolUse[tool] ??= []).push(entry);
  }
  const skills = readdirSync(join(plugin, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort().flatMap((name) => {
    const fm = frontMatter(readFileSync(join(plugin, 'skills', name, 'SKILL.md'), 'utf8'));
    return [{ name, description: fm.description ?? '', autoinvoke: !flag(fm, 'disable-model-invocation') }];
  });
  return { hooks, skills };
}

// The plugin's agents: { name, description, tools, body, role, text } each, by file name; text: the source.
function agents() {
  return readdirSync(join(plugin, AGENT_SOURCES)).filter((f) => f.endsWith('.md')).sort().map((file) => {
    const name = file.slice(0, -3);
    const text = readFileSync(join(plugin, AGENT_SOURCES, file), 'utf8');
    const role = ROLES[name];
    if (!role) throw new Error(`${AGENT_SOURCES}/${file}: add its role to ROLES in agent-files.mjs`);
    const read = readFrontMatter(text);
    if ('error' in read) throw new Error(`${AGENT_SOURCES}/${file}: ${read.error}`);
    const fm = read.data;
    // claudeAgent adds model and effort as block-style lines, which a flow-style map ({...}) cannot take.
    if (/^---\r?\n\s*\{/.test(text)) throw new Error(`${AGENT_SOURCES}/${file}: front matter must be a block-style map, one key per line`);
    if ('model' in fm || 'effort' in fm) throw new Error(`${AGENT_SOURCES}/${file}: no model or effort here; its role's in core/models.json sets them on every host`);
    const body = text.replace(/^---\n[\s\S]*?\n---\n+/, '').replace(FINDINGS_LINK, FINDINGS_RULE);
    if (body.includes('${CLAUDE_PLUGIN_ROOT}')) throw new Error(`${AGENT_SOURCES}/${file}: \${CLAUDE_PLUGIN_ROOT} works only in Claude Code; map it in agent-files.mjs`);
    return { name, description: fm.description ?? '', tools: (fm.tools ?? '').split(',').map((t) => t.trim()).filter(Boolean), body, role, text };
  });
}

// A TOML multi-line basic string.
const tomlText = (s) => `"""\n${s.replace(/\\/g, '\\\\').replace(/"""/g, '""\\"')}"""`;

// The first candidate on agent of a role in the defaults, a grade's rows on agent included (Antigravity's grade lists several); review's
// across its reviewers in order. An OpenCode grade names open models whose route is found at run time, so it gives no candidate here.
function firstOn({ models, grades }, role, agent) {
  const entries = typeof models[role] === 'string' ? [models[role]] : models[role];
  const row = (grade) => (agent === 'opencode' ? [] : [grades[agent]?.[grade] ?? []].flat().map((r) => ({ ...r, agent })));
  return entries.flatMap((e) => (typeof e === 'string' ? row(e) : [e].flat())).find((c) => c.agent === agent);
}

// Each agent as a Claude Code agent: its source with the model and effort of its role's first Claude Code candidate.
function claudeAgent({ name, text, role }, models) {
  const claude = firstOn(models, role, 'claude');
  if (!claude?.model || !claude.effort) throw new Error(`core/models.json: the role ${role} of the agent ${name} names no Claude Code model and effort`);
  const out = text.replace(/^(---\n[\s\S]*?\n)(---\n)/, `$1model: ${claude.model}\neffort: ${claude.effort}\n$2`);
  if (out === text) throw new Error(`${AGENT_SOURCES}/${name}.md: front matter must open and close with --- lines and LF line ends`);
  return out;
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

// Each agent as an Antigravity subagent, on its role's first Antigravity candidate where the defaults name one, else the agent default.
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

// Write for the reader, the working rules' section in Claude Code's output style (instructions/style.md), as an Antigravity rule the plugin loads in
// every session (https://antigravity.google/docs/build-plugins); the rules hook adds it on Codex and OpenCode.
function antigravityRule() {
  const text = readFileSync(join(plugin, 'instructions/style.md'), 'utf8');
  return `---\ntrigger: always_on\ndescription: ${JSON.stringify(frontMatter(text).description ?? '')}\n---\n\n${text.replace(/^---\n[\s\S]*?\n---\n+/, '')}`;
}

// Every host file: path from the plugin folder, content.
export function files() {
  const models = readJson(join(plugin, 'core/models.json'));
  const manifest = readJson(join(plugin, '.claude-plugin/plugin.json'));
  const skills = readJson(join(plugin, 'core/skills-version.json'));
  const list = agents();
  // The manifest's agents replace Claude Code's default agents/ scan, which now holds the Antigravity agents.
  const listed = list.map((a) => `./claude-code/agents/${a.name}.md`);
  if (JSON.stringify(manifest.agents) !== JSON.stringify(listed)) throw new Error(`.claude-plugin/plugin.json: set agents to ${JSON.stringify(listed)}`);
  return [
    ...list.map((a) => [`claude-code/agents/${a.name}.md`, claudeAgent(a, models)]),
    ['hooks/codex.json', json(codexHooks())],
    ...list.map((a) => [`codex/agents/cedarloom-${a.name}.toml`, codexAgent(a, models)]),
    ['.antigravity-plugin/plugin.json', json({ name: manifest.name, displayName: manifest.displayName, version: manifest.version, description: AGENT_DESCRIPTION })],
    ['hooks.json', json(antigravityHooks())],
    ...list.map((a) => [`agents/${a.name}.md`, antigravityAgent(a, models)]),
    ['rules/writing.md', antigravityRule()],
    ['package.json', json({ name: manifest.name, version: manifest.version, description: AGENT_DESCRIPTION, private: true, exports: { '.': './hooks/opencode.mts' }, dependencies: { [skills.package]: skills.version } })],
    ['opencode/plugin.json', json(opencodePlugin())],
    ...list.map((a) => [`opencode/agents/cedarloom-${a.name}.md`, opencodeAgent(a, models)]),
  ];
}

// Writes every host file into plugins/cedarloom, a file whose text is already there left alone, and removes the ones no source makes
// any more.
function writeFiles() {
  const made = files();
  for (const [path, content] of made) {
    const file = join(plugin, path);
    let current = null;
    try { current = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (current === content) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  const paths = new Set(made.map(([p]) => p));
  for (const dir of ['claude-code/agents', 'codex/agents', 'agents', 'opencode/agents', 'rules']) {
    if (!existsSync(join(plugin, dir))) continue;
    for (const f of readdirSync(join(plugin, dir), { withFileTypes: true }).filter((e) => e.isFile())) if (!paths.has(`${dir}/${f.name}`)) rmSync(join(plugin, dir, f.name));
  }
}

// Parity errors between plugins/cedarloom/core/skills-version.json and every manifest/CLI pin that mirrors it.
export function skillsVersionIssues(repoRoot = root) {
  const issues = [];
  const p = (rel) => join(repoRoot, rel);
  const skills = readJson(p('plugins/cedarloom/core/skills-version.json'));
  for (const field of ['package', 'version', 'constraint', 'repo', 'marketplace', 'bundle']) {
    if (typeof skills[field] !== 'string' || !skills[field]) issues.push(`plugins/cedarloom/core/skills-version.json: missing string field ${field}`);
  }
  const manifest = readJson(p('plugins/cedarloom/.claude-plugin/plugin.json'));
  const dep = (manifest.dependencies ?? []).find((d) => d.name === skills.bundle && d.marketplace === skills.marketplace);
  if (!dep || dep.version !== skills.constraint) {
    issues.push(`plugins/cedarloom/.claude-plugin/plugin.json: dependencies must include { name: ${JSON.stringify(skills.bundle)}, marketplace: ${JSON.stringify(skills.marketplace)}, version: ${JSON.stringify(skills.constraint)} }`);
  }
  const pluginPkg = readJson(p('plugins/cedarloom/package.json'));
  if (pluginPkg.dependencies?.[skills.package] !== skills.version) {
    issues.push(`plugins/cedarloom/package.json: dependencies[${JSON.stringify(skills.package)}] must be ${JSON.stringify(skills.version)}`);
  }
  const rootPkg = readJson(p('package.json'));
  if (rootPkg.devDependencies?.[skills.package] !== skills.version) {
    issues.push(`package.json: devDependencies[${JSON.stringify(skills.package)}] must be ${JSON.stringify(skills.version)}`);
  }
  const cli = readFileSync(p('cli/src/plugin.mts'), 'utf8');
  for (const [name, expected] of [
    ['SKILLS_REPO', skills.repo],
    ['SKILLS_MARKETPLACE', skills.marketplace],
    ['SKILLS_BUNDLE', skills.bundle],
    ['SKILLS_VERSION_DEFAULT', skills.version],
  ]) {
    const match = new RegExp(`\\b${name}\\s*=\\s*'([^']+)'`).exec(cli);
    if (!match || match[1] !== expected) {
      issues.push(`cli/src/plugin.mts: ${name} must be ${JSON.stringify(expected)}`);
    }
  }
  return issues;
}

if (isMain(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { check: { type: 'boolean' } } });
  if (positionals.length) throw new Error('usage: node .github/scripts/agent-files.mjs [--check]');
  const check = values.check ?? false;
  let stale = false;
  if (!check) {
    writeFiles();
    writeFileSync(HOOKS_DOC, hooksDoc());
  }
  // --check also builds every file, so a source the generator refuses fails it.
  else for (const [path, content] of files()) {
    if (COMMITTED.includes(path) && readFileSync(join(plugin, path), 'utf8') !== content) {
      console.log(`::error::plugins/cedarloom/${path} differs from its sources: run node .github/scripts/agent-files.mjs`);
      stale = true;
    }
  }
  if (check) {
    if (readFileSync(HOOKS_DOC, 'utf8') !== hooksDoc()) {
      console.log('::error::docs/plugins/index.md: its hook table differs from the hook map: run node .github/scripts/agent-files.mjs');
      stale = true;
    }
    // A host file git holds after all, such as one added with git add -f: the bundles would ship it unchecked.
    const tracked = execFileSync('git', ['-C', root, 'ls-files', '-ci', '--exclude-standard', '--', 'plugins/cedarloom'], { encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const path of tracked) {
      console.log(`::error::${path} is a host file agent-files.mjs writes; git holds none: git rm --cached ${path}`);
      stale = true;
    }
    for (const issue of skillsVersionIssues()) {
      console.log(`::error::${issue}`);
      stale = true;
    }
  }
  if (stale) process.exitCode = 1;
}
