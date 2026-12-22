// Writes the host files of the cedarloom plugin from its sources: every host's agents from instructions/agents/*.md, each with
// the defaults of its role in packages/config/src/models.json where that host's agent file takes them, the Codex, Antigravity, OpenCode and Copilot CLI hooks of hooks/claude-code.json, the skills OpenCode registers, the other hosts' manifests from the Claude Code one, and Antigravity's rule from the output style.
// git holds none of them but the Codex manifest and package.json, the plugin's workspace package (.gitignore): the build writes them into each host's
// bundle, and running the plugin from its source needs them written into plugins/cedarloom first (docs/development.md#host-files).
// Usage: node .github/scripts/agent-files.mjs [--check]   --check: exit 1 when one of those two differs, git holds a host file or a
// source is out of step.
// Antigravity reads agents/, rules/ and hooks.json from the plugin root alone, so its files sit there, its manifest in
// .antigravity-plugin/, and the Claude Code agents in claude-code/agents/, which the Claude Code manifest lists.
// OpenCode loads the plugin folder itself: package.json names hooks/opencode.mts, which reads opencode/plugin.json.
// Copilot CLI reads plugin.json at the plugin root, which names its agents and hooks in copilot/.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './main.mjs';
// By path, not by name: the bench writes a version's host files in a checkout without an install (bench.mts pluginAt).
import { AGENTS, HOSTS } from '../../packages/hosts/src/registry.mts';
import { flag, frontMatter, readFrontMatter } from '../../packages/shared/src/front-matter.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const plugin = join(root, 'plugins/cedarloom');
// The one source of each agent, from the plugin folder.
const AGENT_SOURCES = 'instructions/agents';
// The host files git holds: the plugin's workspace package and the Codex manifest, whose versions release-please sets.
const COMMITTED = ['package.json', '.codex-plugin/plugin.json'];

// The role whose model each agent runs on; verify runs on the verifier, the strongest reviewer.
const ROLES = { recheck: 'light', research: 'light', review: 'review', verify: 'review' };
// The hosts besides Claude Code, whose own hook file is the source of their hooks.
const OTHERS = AGENTS.filter((agent) => agent !== 'claude');
// The scripts that take the agent they run on.
const AGENT_ARG = ['hooks/config.mts', 'hooks/ask/ask.mts', 'hooks/guard/guard.mts', 'hooks/working-rules.mts'];
// Codex cuts SessionStart context above about 2,500 tokens; the working rules and the agent notes arrive whole under this limit.
const CONTEXT_LIMITS = { 'hooks/working-rules.mts': 4000, 'hooks/config.mts': 4000 };
// The Claude Code manifest's description with the limit of another host, which has no watcher of its own.
const described = (manifest, agent) => `${manifest.description} In ${HOSTS[agent].name}, the watcher needs Claude Code on the machine.`;
// Only Claude Code fills in ${CLAUDE_PLUGIN_ROOT}, so an agent body's link to the findings rule becomes the rule itself.
const FINDINGS_LINK = /\[failure scenario\]\(\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/workflow\/references\/review-findings\.md\)/g;
const FINDINGS_RULE = 'failure scenario (the inputs or state and the wrong result, or a written rule it breaks: of the repository, the workflow skill or the spec)';
// The effect an allowed action gets in an OpenCode agent: every other action, MCP tools included, is denied. Shell commands and edits
// ask, as a Claude Code subagent's do by default, so no user rule is widened.
const OPENCODE_ASKS = ['shell', 'edit'];

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

// The hook handlers of claude-code.json for an agent: each { event, matcher, tool, script, args, block }, one per tool; block: the host
// refuses the call when the script fails. A Claude Code hook the host's file in packages/hosts does not name fails, so none is left out unseen.
export function handlers(agent) {
  const { hooks } = readJson(join(plugin, 'hooks/claude-code.json'));
  const out = [];
  for (const [event, groups] of Object.entries(hooks)) {
    for (const group of groups) {
      for (const { args, onFailure } of group.hooks) {
        const script = args[0].replace('${CLAUDE_PLUGIN_ROOT}/', '');
        const rest = AGENT_ARG.includes(script) ? [...args.slice(1), '--agent', agent] : args.slice(1);
        const { events, tools } = HOSTS[agent].hooks;
        const [map, entry] = event === 'PreToolUse' ? [tools, `${script} ${group.matcher}`] : [events, event];
        const on = map[entry];
        if (on === undefined) throw new Error(`${event} ${entry}: add its ${agent} counterpart to packages/hosts/src/${agent}.mts`);
        if (on.lacks) continue;
        const block = onFailure === 'block';
        if (on === true) out.push({ event, matcher: group.matcher, script, args: rest, block });
        else for (const tool of [on].flat()) out.push({ event, matcher: `^${tool}$`, tool, script, args: rest, block });
      }
    }
  }
  return out;
}

// docs/plugins/index.md with its hook table written from the hosts' hooks: each Claude Code hook and what each other host runs it on.
const HOOKS_DOC = join(root, 'docs/plugins/index.md');
function hooksDoc(text = readFileSync(HOOKS_DOC, 'utf8')) {
  const [start, end] = ['<!-- generated:hooks -->', '<!-- /generated:hooks -->'];
  const [before, rest] = text.split(start);
  const after = rest?.split(end)[1];
  if (after === undefined) throw new Error(`docs/plugins/index.md: add the lines ${start} and ${end} around the hook table`);
  const cell = (on) => (on === true ? 'yes' : on.lacks ? `no: ${on.lacks}` : `yes: ${[on].flat().map((t) => `\`${t}\``).join(', ')}`);
  const row = (kind, key) => OTHERS.map((agent) => cell(HOSTS[agent].hooks[kind][key]));
  const { events, tools } = HOSTS.claude.hooks;
  const rows = [...Object.keys(events).map((key) => [key, ...row('events', key)]), ...Object.keys(tools).map((key) => [`PreToolUse ${key.replace(' ', ' on ')}`, ...row('tools', key)])];
  const table = [
    `| ${['Claude Code hook', ...OTHERS.map((agent) => HOSTS[agent].name)].join(' | ')} |`,
    `|${' --- |'.repeat(OTHERS.length + 1)}`,
    ...rows.map((cells) => `| ${cells.map((c) => c.replace(/[\\|]/g, '\\$&')).join(' | ')} |`),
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

// Copilot's hook file: each command runs the script through the adapter, which gets the event and the sources of a session start.
// The adapter answers within 25 seconds, before the timeout, after which Copilot would let the call through.
function copilotHooks() {
  const hooks = {};
  for (const { event, matcher, script, args } of handlers('copilot')) {
    const on = `${event[0].toLowerCase()}${event.slice(1)}`;
    const start = event === 'SessionStart';
    const command = ['node', '"$PLUGIN_ROOT/hooks/copilot.mts"', start ? `'${on}:${matcher}'` : on, script, ...args].join(' ');
    (hooks[on] ??= []).push({ type: 'command', ...(matcher && !start ? { matcher } : {}), bash: command, timeoutSec: 60 });
  }
  return { version: 1, hooks };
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
    if ('model' in fm || 'effort' in fm) throw new Error(`${AGENT_SOURCES}/${file}: no model or effort here; its role's in packages/config/src/models.json sets them on every host`);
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
  if (!claude?.model || !claude.effort) throw new Error(`packages/config/src/models.json: the role ${role} of the agent ${name} names no Claude Code model and effort`);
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
  const mapped = [...new Set(tools.flatMap((t) => HOSTS.antigravity.agents.tools[t] ?? []))];
  const tier = firstOn(models, role, 'antigravity')?.model ?? 'inherit';
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\ntools: [${mapped.join(', ')}]\nmodel: ${tier}\nmainAgent: false\nsubagent: true\n---\n\n${body}`;
}

// Each agent as an OpenCode subagent, limited to the actions of its tools (the last matching rule wins), on its role's first
// OpenCode candidate where the defaults name one, else the model of the session that starts it.
function opencodeAgent({ description, tools, body, role }, models) {
  const rule = (action, effect) => `  - action: ${JSON.stringify(action)}\n    resource: "*"\n    effect: ${effect}\n`;
  const allowed = [...new Set(tools.flatMap((t) => HOSTS.opencode.agents.tools[t] ?? []))];
  const rules = [rule('*', 'deny'), ...allowed.map((a) => rule(a, OPENCODE_ASKS.includes(a) ? 'ask' : 'allow'))].join('');
  const c = firstOn(models, role, 'opencode');
  const model = c ? `model: ${c.model}${c.effort ? `#${c.effort}` : ''}\n` : '';
  return `---\ndescription: ${JSON.stringify(description)}\nmode: subagent\n${model}permissions:\n${rules}---\n\n${body}`;
}

// Each agent as a Copilot custom agent, on its role's first Copilot candidate where the defaults name one.
function copilotAgent({ name, description, tools, body, role }, models) {
  const mapped = [...new Set(tools.flatMap((t) => HOSTS.copilot.agents.tools[t] ?? []))];
  const c = firstOn(models, role, 'copilot');
  const model = c ? `model: ${c.model}\n${c.effort ? `reasoningEffort: ${c.effort}\n` : ''}` : '';
  return `---\nname: cedarloom-${name}\ndescription: ${JSON.stringify(description)}\ntools: ${JSON.stringify(mapped)}\n${model}---\n\n${body}`;
}

// Write for the reader, the working rules' section in Claude Code's output style (instructions/style.md), as an Antigravity rule the plugin loads in
// every session (https://antigravity.google/docs/build-plugins); the rules hook adds it on Codex, OpenCode and Copilot CLI.
function antigravityRule() {
  const text = readFileSync(join(plugin, 'instructions/style.md'), 'utf8');
  return `---\ntrigger: always_on\ndescription: ${JSON.stringify(frontMatter(text).description ?? '')}\n---\n\n${text.replace(/^---\n[\s\S]*?\n---\n+/, '')}`;
}

// Every host file: path from the plugin folder, content.
export function files() {
  const models = readJson(join(root, 'packages/config/src/models.json'));
  const manifest = readJson(join(plugin, '.claude-plugin/plugin.json'));
  const skills = readJson(join(plugin, 'skills-version.json'));
  const list = agents();
  const written = (agent, write) => list.map((a) => [HOSTS[agent].agents.file(a.name), write(a, models)]);
  // The manifest's agents replace Claude Code's default agents/ scan, which now holds the Antigravity agents.
  const listed = list.map((a) => `./${HOSTS.claude.agents.file(a.name)}`);
  if (JSON.stringify(manifest.agents) !== JSON.stringify(listed)) throw new Error(`.claude-plugin/plugin.json: set agents to ${JSON.stringify(listed)}`);
  return [
    ...written('claude', claudeAgent),
    ['.codex-plugin/plugin.json', json({ name: manifest.name, version: manifest.version, description: described(manifest, 'codex'), author: manifest.author, license: manifest.license, skills: './skills/', hooks: './hooks/codex.json' })],
    ['hooks/codex.json', json(codexHooks())],
    ...written('codex', codexAgent),
    ['.antigravity-plugin/plugin.json', json({ name: manifest.name, displayName: manifest.displayName, version: manifest.version, description: described(manifest, 'antigravity') })],
    ['hooks.json', json(antigravityHooks())],
    ...written('antigravity', antigravityAgent),
    ['rules/writing.md', antigravityRule()],
    ['package.json', json({ name: manifest.name, version: manifest.version, description: described(manifest, 'opencode'), private: true, exports: { '.': './hooks/opencode.mts' }, dependencies: { [skills.package]: skills.version } })],
    ['opencode/plugin.json', json(opencodePlugin())],
    ...written('opencode', opencodeAgent),
    ['plugin.json', json({ name: manifest.name, description: described(manifest, 'copilot'), version: manifest.version, author: manifest.author, license: manifest.license, agents: './copilot/agents/', skills: './skills/', hooks: './copilot/hooks.json' })],
    ['copilot/hooks.json', json(copilotHooks())],
    ...written('copilot', copilotAgent),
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
  for (const dir of [...AGENTS.map((agent) => posix.dirname(HOSTS[agent].agents.file('x'))), 'rules']) {
    if (!existsSync(join(plugin, dir))) continue;
    for (const f of readdirSync(join(plugin, dir), { withFileTypes: true }).filter((e) => e.isFile())) if (!paths.has(`${dir}/${f.name}`)) rmSync(join(plugin, dir, f.name));
  }
}

// Parity errors between plugins/cedarloom/skills-version.json and every manifest/CLI pin that mirrors it.
export function skillsVersionIssues(repoRoot = root) {
  const issues = [];
  const p = (rel) => join(repoRoot, rel);
  const skills = readJson(p('plugins/cedarloom/skills-version.json'));
  for (const field of ['package', 'version', 'constraint', 'repo', 'marketplace', 'bundle']) {
    if (typeof skills[field] !== 'string' || !skills[field]) issues.push(`plugins/cedarloom/skills-version.json: missing string field ${field}`);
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
      console.log('::error::docs/plugins/index.md: its hook table differs from the hooks in packages/hosts: run node .github/scripts/agent-files.mjs');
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
