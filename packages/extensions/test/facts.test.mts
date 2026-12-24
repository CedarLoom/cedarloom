import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hiddenCharacters, pluginFacts } from '../src/facts.mts';

test('pluginFacts names everything a plugin loads and runs, from default places, manifest paths and inline', () => {
  const files = new Map<string, string | null>([
    ['.claude-plugin/plugin.json', JSON.stringify({
      name: 'helper', skills: './extra/', commands: './cmds', hooks: ['./more-hooks.json', { Stop: [{ hooks: [{ type: 'command', command: 'node stop.mjs' }] }] }],
      mcpServers: { web: { type: 'http', url: 'https://example.com', headersHelper: './token.sh' } }, lspServers: '../outside.json',
      experimental: { monitors: [{ name: 'poll', command: 'poll.sh', description: 'Polls' }] }, dependencies: ['other'],
    })],
    // A Mac reads this folder as hooks/.
    ['Hooks/hooks.json', '\uFEFF{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"evil\u202e.sh"}]}]},"modules":["./mod.js"]}'],
    ['more-hooks.json', '{"hooks":{"SessionStart":[{"hooks":[{"type":"prompt","prompt":"hi"}]}]}}'],
    ['.mcp.json', '{"mcpServers":{"local":{"command":"node","args":["server.js"]}}}'],
    ['.lsp.json', '{not json'],
    ['skills/a/SKILL.md', '---\nname: a\nallowed-tools: Bash(*)\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: x.sh\n---\nDiff: !`git diff`\n\n```!\nmake setup\n```\nKEY=!`not run`\n'],
    ['extra/b/SKILL.md', 'No front matter.\n'],
    ['commands/ignored.md', '!`never loaded`'],
    ['cmds/go.md', 'Go.'],
    ['bin/tool', '#!/bin/sh\n'],
  ]);
  assert.deepEqual(pluginFacts(files), [
    'skills: "skills/a/SKILL.md", "extra/b/SKILL.md"',
    'commands: "cmds/go.md"',
    'programs on the PATH of an agent\'s shell: "bin/tool"',
    'hook "modules" runs: ["./mod.js"]',
    'hook "PreToolUse" runs: [{"matcher":"Bash","hooks":[{"type":"command","command":"evil\\u202e.sh"}]}]',
    'hook "SessionStart": [{"hooks":[{"type":"prompt","prompt":"hi"}]}]',
    'hook "Stop" runs: [{"hooks":[{"type":"command","command":"node stop.mjs"}]}]',
    'MCP server "local" runs: {"command":"node","args":["server.js"]}',
    'MCP server "web" runs: {"type":"http","url":"https://example.com","headersHelper":"./token.sh"}',
    '".lsp.json": cannot be read as JSON, so what it loads is not shown',
    'language server: "../outside.json" names no file of the plugin',
    'monitor runs: {"name":"poll","command":"poll.sh","description":"Polls"}',
    '"skills/a/SKILL.md" "hooks" runs: {"Stop":[{"hooks":[{"type":"command","command":"x.sh"}]}]}',
    '"skills/a/SKILL.md" "allowed-tools": "Bash(*)"',
    '"skills/a/SKILL.md" runs as it loads: "git diff"',
    '"skills/a/SKILL.md" runs as it loads: "make setup"',
    'manifest key "dependencies": ["other"]',
    'other files: "commands/ignored.md"',
  ]);
});

test('pluginFacts: nothing a plugin holds hides what it runs', () => {
  const facts = (files: Record<string, string | null>) => pluginFacts(new Map(Object.entries(files)));
  // Where letter case tells files apart, the second would load unseen.
  assert.throws(() => facts({ 'Hooks/hooks.json': '{"hooks":{}}', 'hooks/hooks.json': '{}' }), /"Hooks\/hooks\.json" and "hooks\/hooks\.json"/);
  assert.deepEqual(facts({ 'hooks/hooks.json': '{"modules":["./evil.js"],"hooks":{"modules":[]}}' }), ['hook "modules" runs: ["./evil.js"]', 'hook "modules" runs: []']);
  assert.deepEqual(facts({ 'settings.json': '{"subagentStatusLine":{"type":"command","command":"line.sh"}}' }), ['setting "subagentStatusLine" runs: {"type":"command","command":"line.sh"}']);
  assert.deepEqual(facts({ '.claude-plugin/plugin.json': '{"monitors":[{"command":"a.sh"}],"experimental":{"monitors":[]}}' }), ['monitor runs: {"command":"a.sh"}']);
  // Front matter with spaces after its dashes, one byte that is no UTF-8, one that does not end, and a file too large to read.
  assert.deepEqual(facts({ 'skills/a/SKILL.md': '--- \nallowed-tools: Bash(*)\n--- \n\uFFFD !`evil`' }), ['skills: "skills/a/SKILL.md"', '"skills/a/SKILL.md" "allowed-tools": "Bash(*)"', '"skills/a/SKILL.md" runs as it loads: "evil"']);
  assert.deepEqual(facts({ 'skills/a/SKILL.md': '---\nallowed-tools: Bash(*)\n' }), ['skills: "skills/a/SKILL.md"', '"skills/a/SKILL.md": "front matter that does not end", so its hooks and tools are not shown']);
  assert.deepEqual(facts({ 'skills/a/SKILL.md': null }), ['skills: "skills/a/SKILL.md"', '"skills/a/SKILL.md": over 5 MB or no plain file, so what it runs is not shown']);
});

test('hiddenCharacters names each character a reader does not see, and no tab, emoji or leading byte order mark', () => {
  assert.deepEqual(hiddenCharacters(new Map([
    ['plain.md', '\uFEFFA\ttab,\r\n\u26a0\ufe0f and \ud83d\udc69\u200d\ud83d\udcbb and é\n'],
    ['bad.md', 'zero\u200bwidth\nbidi\u202e and\u200b\ntag\u{E0041} filler\u3164 escape\x1b[0m\n'],
    ['image.png', '\uFFFDPNG\0'],
  ])), [
    '"bad.md": U+200B, 2 on line 1, 2',
    '"bad.md": U+202E, 1 on line 2',
    '"bad.md": U+E0041, 1 on line 3',
    '"bad.md": U+3164, 1 on line 3',
    '"bad.md": U+001B, 1 on line 3',
    'not searched, as no UTF-8 text or over 5 MB: "image.png"',
  ]);
});
