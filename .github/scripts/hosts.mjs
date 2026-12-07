// Writes the files of the other hosts from the Claude Code files of plugins/cedarloom: the Codex hooks file, committed, and the
// Gemini CLI extension, a build folder (https://geminicli.com/docs/extensions/reference/).
// Usage: node .github/scripts/hosts.mjs [--check] [--gemini <folder>]   (without either: writes hooks/codex.json; --check: exit 1 when it differs;
// --gemini: builds the extension in a new folder or over an earlier build)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './main.mjs';
import { flag, frontMatter } from './skill-lint.mjs';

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
  // https://geminicli.com/docs/hooks/reference/: a lifecycle matcher is one exact source, the shell tool is run_shell_command.
  gemini: {
    events: { SessionStart: 'SessionStart', PreToolUse: 'BeforeTool' },
    tools: { Bash: 'run_shell_command' },
    sources: ['startup', 'resume', 'clear'],
    groupBySource: true,
    hook: (script, args) => ({ type: 'command', command: line('${extensionPath}', script, args) }),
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

// Gemini CLI's tool for each Claude Code tool an agent names (https://geminicli.com/docs/reference/tools/); Agent has none, as a
// subagent starts no subagent there.
const GEMINI_TOOLS = { Read: 'read_file', Grep: 'grep_search', Glob: 'glob', Bash: 'run_shell_command', WebFetch: 'web_fetch', WebSearch: 'google_web_search', Write: 'write_file', Edit: 'replace', Skill: 'activate_skill', Agent: null };
// A Claude Code agent file as a Gemini CLI subagent (https://geminicli.com/docs/core/subagents/): no model, so the session's runs it.
// Its links name plugin files under home, the absolute folder Gemini CLI loads the extension from.
export function geminiAgent(text, home) {
  const fm = frontMatter(text);
  const tools = (fm.tools ?? '').split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
    if (!(t in GEMINI_TOOLS)) throw new Error(`agent ${fm.name}: no Gemini CLI tool for ${t}`);
    return GEMINI_TOOLS[t];
  }).filter(Boolean);
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, '').replaceAll(CLAUDE_ROOT, `${home}/`);
  return ['---', `name: ${fm.name}`, `description: ${fm.description}`, 'kind: local', ...(tools.length ? ['tools:', ...tools.map((t) => `  - ${t}`)] : []), '---', body].join('\n');
}

// A user skill's command: /cedarloom:<name> loads the skill and hands it the arguments.
const toml = (s) => JSON.stringify(s);
export const geminiCommand = (name, description) =>
  `description = ${toml(description)}\nprompt = ${toml(`Activate the skill ${name} with the activate_skill tool and follow it. Arguments: {{args}}`)}\n`;

const read = (path) => readFileSync(join(plugin, path), 'utf8');
const unquote = (v) => (v ?? '').replace(/^"(.*)"$/, '$1');

// The Gemini CLI extension in folder: the plugin's files without its tests, the manifest, the hooks, the agents and the commands.
export function buildGemini(folder) {
  // The folder is replaced whole: only an earlier build of it, never a folder of other files.
  if (existsSync(folder) && !existsSync(join(folder, 'gemini-extension.json'))) throw new Error(`${folder} exists and holds no gemini-extension.json: name a new folder or an earlier build`);
  rmSync(folder, { recursive: true, force: true });
  cpSync(plugin, folder, { recursive: true, filter: (src) => !['test', 'evals'].includes(src.slice(plugin.length + 1).split('/')[0]) });
  const { version, description } = JSON.parse(read('.claude-plugin/plugin.json'));
  writeFileSync(join(folder, 'gemini-extension.json'), `${JSON.stringify({ name: 'cedarloom', version, description }, null, 2)}\n`);
  writeFileSync(join(folder, 'hooks/hooks.json'), `${JSON.stringify(hostHooks(JSON.parse(read('hooks/claude-code.json')), 'gemini'), null, 2)}\n`);
  for (const file of readdirSync(join(plugin, 'agents'))) writeFileSync(join(folder, 'agents', file), geminiAgent(read(`agents/${file}`), folder));
  mkdirSync(join(folder, 'commands/cedarloom'), { recursive: true });
  for (const name of readdirSync(join(plugin, 'skills'))) {
    const fm = frontMatter(read(`skills/${name}/SKILL.md`));
    // A Claude Code skill would load and then fail: its SKILL.md, which Gemini CLI discovers, is left out; the watcher imports its modules.
    if (unquote(fm.metadata?.['claude-only']) === 'true') rmSync(join(folder, 'skills', name, 'SKILL.md'));
    else if (flag(fm, 'disable-model-invocation') === true) writeFileSync(join(folder, `commands/cedarloom/${name}.toml`), geminiCommand(name, unquote(fm.description)));
  }
}

const codexHooks = () => `${JSON.stringify(hostHooks(JSON.parse(read('hooks/claude-code.json')), 'codex'), null, 2)}\n`;

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { check: { type: 'boolean' }, gemini: { type: 'string' } } });
  const file = join(plugin, 'hooks/codex.json');
  if (values.check) {
    if (readFileSync(file, 'utf8') !== codexHooks()) {
      console.log('::error::plugins/cedarloom/hooks/codex.json differs from hooks/claude-code.json: run node .github/scripts/hosts.mjs');
      process.exitCode = 1;
    }
  } else if (!values.gemini) writeFileSync(file, codexHooks());
  if (values.gemini) buildGemini(resolve(values.gemini));
}
