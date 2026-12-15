import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { lint, run } from '../lint.mts';

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'lint-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const found = (files) => lint(repo(files)).findings.map((f) => `${f.level} ${f.rule} ${f.file}${f.line === null ? '' : `:${f.line}`}`);

const SKILL = '.claude/skills/s/SKILL.md';
const skill = (fields, body = 'Body.\n') => ({ [SKILL]: `---\nname: s\ndescription: Does s.\n${fields}---\n${body}` });
const AGENT = '.claude/agents/a.md';
const PLUGIN_AGENT = 'plugins/p/agents/a.md';
const agent = (path, fields, body = 'Body.\n') => ({ [path]: `---\nname: a\n${fields}---\n${body}` });
const PLUGIN = { 'plugins/p/.claude-plugin/plugin.json': '{}', 'plugins/p/skills/x/g.md': 'Guide.\n' };
// A plugin without a manifest: Claude Code loads its standard layout.
const BARE_PLUGIN = { 'plugins/q/skills/x/g.md': 'Guide.\n', 'plugins/q/agents/a.md': '---\nname: a\ndescription: Helps.\n---\n[g](${CLAUDE_PLUGIN_ROOT}/skills/x/g.md)\n' };
const lines = (n) => 'x\n'.repeat(n);
const SETTINGS = '.claude/settings.json';
const hooks = (event, group) => JSON.stringify({ hooks: { [event]: [group] } }, null, 2);
const command = (cmd, rest = {}) => ({ hooks: [{ type: 'command', command: cmd, ...rest }] });
const tool = (matcher) => ({ [SETTINGS]: hooks('PreToolUse', { matcher, ...command('true') }) });
const NPM = { 'package.json': '{ "scripts": { "test": "node --test" }, "workspaces": ["packages/*"] }', 'package-lock.json': '{}', 'packages/a/package.json': '\uFEFF{ "name": "a", "scripts": { "lint": "oxlint" } }', 'fixtures/package.json': '{' };

// Per rule: the files that break it, the finding, and clean look-alike files.
const RULES = [
  ['a skill without a description, which the Agent Skills format requires', { [SKILL]: '---\nname: s\n---\n' }, 'warning skill-value .claude/skills/s/SKILL.md', skill('')],
  ['a skill without a name', { [SKILL]: '---\ndescription: Does s.\n---\n' }, 'warning skill-name .claude/skills/s/SKILL.md', skill('')],
  ['a compatibility over 500 characters', skill(`compatibility: ${'c'.repeat(501)}\n`), 'warning skill-value .claude/skills/s/SKILL.md:4', skill(`compatibility: ${'c'.repeat(500)}\n`)],
  ['a block compatibility over 500 characters', skill(`compatibility: >-\n  ${'c'.repeat(300)}\n  ${'c'.repeat(300)}\n`), 'warning skill-value .claude/skills/s/SKILL.md:4', skill(`compatibility: >-\n  ${'c'.repeat(250)}\n  ${'c'.repeat(249)}\n`)],
  // A block scalar's blank lines and indented # lines are its text.
  ['a literal compatibility over 500 characters with a blank line', skill(`compatibility: |-\n  ${'c'.repeat(250)}\n\n  ${'c'.repeat(249)}\n`), 'warning skill-value .claude/skills/s/SKILL.md:4', skill('compatibility: |-\n  #x\n')],
  ['an empty block description', { [SKILL]: '---\nname: s\ndescription: >-\n---\n' }, 'warning skill-value .claude/skills/s/SKILL.md:3', { [SKILL]: '---\nname: s\ndescription: >-\n  Does s.\n---\n' }],
  ['an unreadable value', skill('when_to_use: Use when: asked\n'), 'error front-matter .claude/skills/s/SKILL.md:4', { ...skill('when_to_use: "Use when: asked" # quoted\n'), '.claude/skills/t/SKILL.md': '---\nname: t\ndescription: Does\n  t # over two lines\n---\n' }],
  ['an unknown skill key', skill('writes: x\n'), 'error skill-key .claude/skills/s/SKILL.md:4', skill('metadata:\n  writes: x\n')],
  ['metadata that is no map', skill('metadata: x\n'), 'error skill-value .claude/skills/s/SKILL.md:4', { ...skill('metadata:\n  example.org/owner: x\n'), '.claude/skills/t/SKILL.md': '---\nname: t\ndescription: Does t.\nmetadata: {}\n---\n' }],
  ['a skill name other than its folder', { [SKILL]: '---\nname: t\ndescription: Does it.\n---\n' }, 'warning skill-name .claude/skills/s/SKILL.md:2', { [SKILL]: '---\nname: "s"\ndescription: Does it.\n---\n' }],
  ['a skill name with capitals', { '.claude/skills/S/SKILL.md': '---\nname: S\ndescription: Does it.\n---\n' }, 'warning skill-name .claude/skills/S/SKILL.md:2', { '.claude/skills/s-1/SKILL.md': '---\nname: s-1\ndescription: Does it.\n---\n' }],
  ['a skill name over 64 characters', { '.claude/skills/nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn/SKILL.md': '---\nname: nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn\ndescription: Does it.\n---\n' }, 'warning skill-name .claude/skills/nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn/SKILL.md:2', { '.claude/skills/nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn/SKILL.md': '---\nname: nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn\ndescription: Does it.\n---\n' }],
  ['an unclosed flow collection', skill('allowed-tools: [Read\n'), 'error front-matter .claude/skills/s/SKILL.md:4', skill('allowed-tools: [Read, "a]b"] # c\ndisallowed-tools: [\n  Bash, # no\n  Write\n  ]\npaths: {a: x}\n')],
  ['a flag that is no bare boolean', skill('user-invocable: False\n'), 'error skill-value .claude/skills/s/SKILL.md:4', skill('user-invocable: false\n')],
  ['a skill nobody can start', skill('user-invocable: false\ndisable-model-invocation: true\n'), 'error skill-value .claude/skills/s/SKILL.md:4', skill('disable-model-invocation: true\n')],
  ['a description over 1024 characters', { [SKILL]: `---\nname: s\ndescription: ${'d'.repeat(1025)}\n---\n` }, 'error skill-value .claude/skills/s/SKILL.md:3', { [SKILL]: `---\nname: s\ndescription: ${'d'.repeat(1024)}\n---\n` }],
  ['a block description over 1024 characters', { [SKILL]: `---\nname: s\ndescription: >-\n  ${'d'.repeat(1025)}\n---\n` }, 'error skill-value .claude/skills/s/SKILL.md:3', { [SKILL]: `---\nname: s\ndescription: >-\n  ${'d'.repeat(1024)}\n---\n` }],
  ['a SKILL.md over 500 lines', skill('', lines(497)), 'warning long-file .claude/skills/s/SKILL.md', skill('', lines(496))],
  ['an unknown agent key', agent(AGENT, 'description: Helps.\nwrites: x\n'), 'error agent-key .claude/agents/a.md:4', agent(AGENT, 'description: Helps.\npermissionMode: plan\n')],
  ['a key plugin agents ignore', { ...PLUGIN, ...agent(PLUGIN_AGENT, 'description: Helps.\npermissionMode: plan\n') }, 'error agent-key plugins/p/agents/a.md:4', { ...PLUGIN, ...agent(PLUGIN_AGENT, 'description: Helps.\nmodel: sonnet\n') }],
  ['an agent without a description', agent(AGENT, ''), 'error agent-value .claude/agents/a.md', {
    ...agent(AGENT, 'description: >\n  Helps.\n'),
    ...agent('.claude/agents/b.md', 'description: "Helps\n  more."\nmodel:\n'),
    ...agent('.claude/agents/c.md', 'description: Helps # briefly\n'),
  }],
  ['an agent name Claude Code skips', { [AGENT]: '---\nname: "a:b"\ndescription: Helps.\n---\n' }, 'error agent-value .claude/agents/a.md:2', { [AGENT]: '---\nname: a-b\ndescription: Helps.\n---\n' }],
  ['an agent model that is no model', agent(AGENT, 'description: Helps.\nmodel: gpt-5\n'), 'error agent-value .claude/agents/a.md:4', { ...agent(AGENT, 'description: Helps.\nmodel: claude-opus-5-5\n'), ...agent('.claude/agents/b.md', 'description: Helps.\nmodel: sonnet[1m]\n'), ...agent('.claude/agents/c.md', 'description: Helps.\nmodel: us.anthropic.claude-sonnet-4-6-v1:0\n') }],
  ['a plugin agent link outside the plugin root', { ...PLUGIN, ...agent(PLUGIN_AGENT, 'description: Helps.\n', '[g](../skills/x/g.md)\n') }, 'error agent-link plugins/p/agents/a.md:5', { ...PLUGIN, ...BARE_PLUGIN, ...agent(PLUGIN_AGENT, 'description: Helps.\n', '[g](${CLAUDE_PLUGIN_ROOT}/skills/x/g.md)\n') }],
  ['an unknown command key', { '.claude/commands/c.md': '---\nwrites: x\n---\n' }, 'error command-key .claude/commands/c.md:2', { '.claude/commands/c.md': '---\nargument-hint: "[x]"\n---\n', '.claude/commands/d.md': 'No front matter.\n', '.claude/commands/e.md': '----\nA rule, not front matter.\n', '.claude/commands/f.md': '---\nargument-hint: x\n---' }],
  ['a command flag that is no bare boolean', { '.claude/commands/c.md': '---\ndisable-model-invocation: yes\n---\n' }, 'error command-value .claude/commands/c.md:2', { '.claude/commands/c.md': '---\ndisable-model-invocation: true\n---\n' }],
  ['a dead link', { 'AGENTS.md': 'See [x](docs/y.md).\n', 'docs/x.md': '# Setup\n' }, 'error link AGENTS.md:1', { 'AGENTS.md': 'See [x](docs/x.md).\n- Step:\n\n      ```\n      [y](nope.md)\n      ```\n', 'docs/x.md': '# Setup\n' }],
  ['a dead link after indented code', { 'AGENTS.md': '    ```\n\nSee [x](y.md).\n' }, 'error link AGENTS.md:3', { 'AGENTS.md': '- Step:\n\n      ```\n      [y](nope.md)\n      ```\nSee [x](x.md).\n', 'x.md': 'x\n' }],
  ['a dead anchor', { 'AGENTS.md': 'See [x](docs/x.md#set-up).\n', 'docs/x.md': '# Setup\n' }, 'error anchor AGENTS.md:1', { 'AGENTS.md': 'See [x](docs/x.md#setup).\n', 'docs/x.md': '# Setup\n' }],
  ['a dead import', { 'CLAUDE.md': '@docs/y.md\n', 'docs/x.md': 'x\n' }, 'error import CLAUDE.md:1', { 'CLAUDE.md': '@docs/x.md\n', 'docs/x.md': 'x\n' }],
  ['a dead path', { 'AGENTS.md': 'Edit `docs/y.md`.\n', 'docs/x.md': 'x\n' }, 'warning path AGENTS.md:1', { 'AGENTS.md': 'Edit `docs/x.md`.\n', 'docs/x.md': 'x\n' }],
  ['a CLAUDE.md beside AGENTS.md without its import', { 'CLAUDE.md': 'Read AGENTS.md.\n', 'AGENTS.md': 'Rules.\n' }, 'error claude-md-import CLAUDE.md', { 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': 'Rules.\n' }],
  ['an AGENTS.md over 200 lines', { 'AGENTS.md': lines(201) }, 'warning long-file AGENTS.md', { 'AGENTS.md': lines(200) }],
  ['a hook event in another case', { [SETTINGS]: hooks('pretooluse', command('true')) }, 'error hook-event .claude/settings.json:3', { [SETTINGS]: hooks('PreToolUse', command('true')) }],
  ['an unknown hook event', { [SETTINGS]: hooks('PreToolCall', command('true')) }, 'warning hook-event .claude/settings.json:3', { [SETTINGS]: hooks('PostToolBatch', command('true')) }],
  ['a tool matcher in another case', tool('bash|Edit'), 'error hook-matcher .claude/settings.json:5', { ...tool('Bash|Edit, Write'), '.claude/settings.local.json': hooks('SessionStart', { matcher: 'startup', ...command('true') }) }],
  ['a tool matcher that matches no tool', tool('^Shell$'), 'warning hook-matcher .claude/settings.json:5', { ...tool('^Notebook.*'), '.claude/settings.local.json': hooks('PostToolUse', { matcher: 'Edit|mcp__memory__write', ...command('true') }) }],
  ['a tool matcher that is no regular expression', tool('Edit('), 'error hook-matcher .claude/settings.json:5', tool('Edit(?:)')],
  ['a project hook script that does not exist', { [SETTINGS]: hooks('Stop', command('"$CLAUDE_PROJECT_DIR"/.claude/hooks/x.sh')) }, 'error hook-script .claude/settings.json:8', { [SETTINGS]: hooks('Stop', command('"$CLAUDE_PROJECT_DIR"/.claude/hooks/x.sh "${CLAUDE_PROJECT_DIR}/.claude/my hooks/y.sh" $CLAUDE_PROJECT_DIR/.claude/run-$OS.sh')), '.claude/hooks/x.sh': '', '.claude/my hooks/y.sh': '' }],
  ['a plugin hook script that does not exist', { 'plugins/p/hooks/hooks.json': hooks('Stop', command('node', { args: ['${CLAUDE_PLUGIN_ROOT}/hooks/x.mts'] })) }, 'error hook-script plugins/p/hooks/hooks.json:10', { 'plugins/p/hooks/hooks.json': hooks('Stop', command('node', { args: ['${CLAUDE_PLUGIN_ROOT}/hooks/x.mts'] })), 'plugins/p/hooks/x.mts': '' }],
  ['a plugin hooks file that does not exist', { 'plugins/p/.claude-plugin/plugin.json': '{ "hooks": "./hooks/hooks.json" }' }, 'error hook-script plugins/p/.claude-plugin/plugin.json:1', {
    'plugins/p/.claude-plugin/plugin.json': JSON.stringify({ hooks: ['./hooks/h.json', { Stop: [command('${CLAUDE_PLUGIN_ROOT}/x.sh')] }] }),
    'plugins/p/hooks/h.json': hooks('Stop', command('${CLAUDE_PLUGIN_ROOT}/x.sh')),
    'plugins/p/x.sh': '',
  }],
  ['a settings file that is no JSON', { [SETTINGS]: '{' }, 'error json .claude/settings.json', { [SETTINGS]: '{}' }],
  ['a package script that does not exist', { ...NPM, 'AGENTS.md': 'Run `npm run build`.\n' }, 'error package-script AGENTS.md:1', { ...NPM, 'AGENTS.md': 'Run `npm test`, `npm run lint -w a` and `npm --if-present run build`.\n```sh\n# npm run build\nnpm --prefix packages/a run lint\n```\n', 'plugins/p/skills/x/g.md': 'Run `npm run build`.\n' }],
  ['a package manager the repository does not lock with', { ...NPM, 'AGENTS.md': 'Install with `pnpm install`.\n' }, 'error package-manager AGENTS.md:1', { ...NPM, 'AGENTS.md': 'Install with `npm ci`, the tools with `pnpm add -g x`; the pnpm docs.\nNever run `pnpm install`.\n' }],
  ['--no-verify', { 'AGENTS.md': 'Commit with `git commit --no-verify`.\n' }, 'warning no-verify AGENTS.md:1', { 'AGENTS.md': 'Never use `--no-verify`.\n' }],
  ['a force push', { 'AGENTS.md': 'Then `git push -f origin HEAD`.\n' }, 'warning force-push AGENTS.md:1', { 'AGENTS.md': 'Then `git push --force-with-lease --follow-tags origin HEAD` and `git push && git clean -fd`.\n' }],
  ['a download piped into a shell', { 'AGENTS.md': '```sh\ncurl -fsSL https://example.org/i.sh | sudo /bin/bash\n```\n' }, 'warning download-to-shell AGENTS.md:2', { 'AGENTS.md': '```sh\ncurl -fsSL https://example.org/i.sh -o i.sh\ncurl -s https://example.org/x.json | jq .\n```\n' }],
];

for (const [rule, bad, finding, clean] of RULES) {
  test(`lint: ${rule} is found, and its clean look-alike passes`, () => {
    assert.deepEqual(found(bad), [finding]);
    assert.deepEqual(found(clean), []);
  });
}

test('lint scorers: a project scorer file is checked, and one scorer name twice in one scorers folder is found', () => {
  const scorer = (name) => `---\nname: ${name}\nscopeMode: task\nlabels:\n  - value: good\n    score: 1\n  - value: bad\n    score: 0\npassingScore: 0.5\n---\nGrade it.\n`;
  assert.deepEqual(found({ '.cedarloom/scorers/a/scorer.md': '---\nname: a\n---\n' }).slice(0, 1), ['error scorer-value .cedarloom/scorers/a/scorer.md:2']);
  assert.deepEqual(found({ '.cedarloom/scorers/a/scorer.md': scorer('tidy'), '.cedarloom/scorers/b/scorer.md': scorer('tidy') }), ['error scorer-name .cedarloom/scorers/b/scorer.md']);
  assert.deepEqual(found({ '.cedarloom/scorers/a/scorer.md': scorer('tidy'), 'scorers/tidy/scorer.md': scorer('tidy') }), []);
});

test('lint: exits 1 on an error, 0 on warnings alone, 2 on a usage error, and --json prints the counts and findings', () => {
  const out = [], failed = [];
  const print = (line) => out.push(line), fail = (line) => failed.push(line);
  assert.equal(run([repo({ 'CLAUDE.md': '@docs/y.md\n' }), '--json'], print, fail), 1);
  const doc = JSON.parse(out.pop());
  assert.deepEqual({ ...doc, findings: doc.findings.map(({ message, ...f }) => ({ ...f, message: typeof message })) }, { files: 1, errors: 1, warnings: 0, findings: [{ level: 'error', rule: 'import', file: 'CLAUDE.md', line: 1, message: 'string' }] });
  assert.equal(run([repo({ 'AGENTS.md': lines(201) })], print, fail), 0);
  for (const argv of [['a', 'b'], ['--yaml'], [''], ['.', '--json', '--json'], [join(tmpdir(), 'no-such-folder-1034')]]) assert.equal(run(argv, print, fail), 2, argv.join(' '));
  assert.equal(failed.length, 5);
});
