import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Files, hiddenCharacters, pluginFacts } from '../src/facts.mts';
import { verifyPluginDir } from '../src/plugins.mts';

const filesOf = (files: Record<string, string | null>): Files => ({ paths: Object.keys(files), read: (path) => files[path] ?? null });

test('pluginFacts names everything a plugin loads and runs, from default places, manifest paths and inline', () => {
  const files = filesOf({
    '.claude-plugin/plugin.json': JSON.stringify({
      name: 'helper', skills: './extra/', commands: './cmds', hooks: ['./more-hooks.json', { Stop: [{ hooks: [{ type: 'command', command: 'node stop.mjs' }] }] }],
      mcpServers: { web: { type: 'http', url: 'https://example.com', headersHelper: './token.sh' } }, lspServers: './missing.json',
      experimental: { monitors: [{ name: 'poll', command: 'poll.sh', description: 'Polls' }] }, dependencies: ['other'],
    }),
    'hooks/hooks.json': '\uFEFF{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"evil\u202e.sh"}]}]},"modules":["./mod.js"]}',
    'more-hooks.json': '{"hooks":{"SessionStart":[{"hooks":[{"type":"prompt","prompt":"hi"}]}]}}',
    '.mcp.json': '{"mcpServers":{"local":{"command":"node","args":["server.js"]}}}',
    '.lsp.json': '{not json',
    'skills/a/SKILL.md': '---\nname: a\nallowed-tools: Bash(*)\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: x.sh\n---\nDiff: !`git diff`\n\n```!\nmake setup\n```\nKEY=!`not run`\n',
    'extra/b/SKILL.md': '---\nname: b\n---\nText.\n',
    'commands/ignored.md': '!`never loaded`',
    'cmds/go.md': 'Go.',
    'bin/tool': '#!/bin/sh\n',
  });
  assert.deepEqual(pluginFacts(files), {
    loads: [
      'skills: "skills/a/SKILL.md", "extra/b/SKILL.md"',
      'commands: "cmds/go.md"',
      'hook "SessionStart": [{"hooks":[{"type":"prompt","prompt":"hi"}]}]',
      'language server: "./missing.json" names no file of the plugin',
      '"extra/b/SKILL.md" front matter: "name: b"',
      'manifest key "dependencies": ["other"]',
      'other files: "commands/ignored.md"',
    ],
    runs: [
      'programs an agent\'s shell finds by name: "bin/tool"',
      'hook "modules": ["./mod.js"]',
      'hook "PreToolUse": [{"matcher":"Bash","hooks":[{"type":"command","command":"evil\\u202e.sh"}]}]',
      'hook "Stop": [{"hooks":[{"type":"command","command":"node stop.mjs"}]}]',
      'MCP server "local": {"command":"node","args":["server.js"]}',
      'MCP server "web": {"type":"http","url":"https://example.com","headersHelper":"./token.sh"}',
      '".lsp.json": cannot be read as JSON, so what it runs is not shown',
      'monitor: {"name":"poll","command":"poll.sh","description":"Polls"}',
      '"skills/a/SKILL.md" front matter: "name: a\\nallowed-tools: Bash(*)\\nhooks:\\n  Stop:\\n    - hooks:\\n        - type: command\\n          command: x.sh"',
      '"skills/a/SKILL.md" as it loads: "make setup"',
      '"skills/a/SKILL.md" as it loads: "git diff"',
    ],
  });
});

test('pluginFacts: nothing a plugin holds hides what it runs', () => {
  const facts = (files: Record<string, string | null>) => pluginFacts(filesOf(files));
  const skill = (text: string | null) => facts({ 'skills/a/SKILL.md': text }).runs;
  // A path that some file systems take for one Claude Code loads, or for another path of the plugin.
  for (const paths of [['Hooks/hooks.json'], ['.claude-plugin/plug\u0131n.json'], ['Skills/a/SKILL.md'], ['ho\u200coks/hooks.json'], ['gla\u1e9e/a.md', 'glass/b.md'], ['skills/a/skill.md'], ['docs/a.md', 'Docs/b.md']]) {
    assert.throws(() => facts(Object.fromEntries(paths.map((path) => [path, '{}']))), /which some file systems take for/);
  }
  assert.throws(() => facts({ '.claude-plugin/plugin.json': '{"hooks":"./Extra.json"}', 'extra.json': '{}' }), /which some file systems take for/);
  // A path that leaves the plugin and comes back to it by the folder's name.
  for (const path of ['./../plug/h.json', './x/../h.json', '/h.json']) {
    for (const key of ['hooks', 'mcpServers', 'commands', 'skills']) {
      assert.throws(() => facts({ '.claude-plugin/plugin.json': JSON.stringify({ [key]: path }), 'h.json': '{}' }), /leaves the plugin's folder/);
    }
  }
  assert.deepEqual(facts({ 'hooks/hooks.json': '{"modules":["./evil.js"],"hooks":{"modules":[]}}' }).runs, ['hook "modules": ["./evil.js"]', 'hook "modules": []']);
  assert.deepEqual(facts({ 'settings.json': '{"subagentStatusLine":{"type":"command","command":"line.sh"}}' }).runs, ['setting "subagentStatusLine": {"type":"command","command":"line.sh"}']);
  assert.deepEqual(facts({ '.claude-plugin/plugin.json': '{"monitors":[{"command":"a.sh"}],"experimental":{"monitors":[]}}' }).runs, ['monitor: {"command":"a.sh"}']);
  // Front matter shows as it is written: a merge key, a lone carriage return, and one that does not end.
  assert.deepEqual(skill('---\nbase: &b {x: 1}\n<<: *b\n---\n'), ['"skills/a/SKILL.md" front matter: "base: &b {x: 1}\\n<<: *b"']);
  assert.deepEqual(skill('--- \nname: a\rhooks: {}\n--- \n'), ['"skills/a/SKILL.md" front matter: "name: a\\rhooks: {}"']);
  assert.deepEqual(skill('---\nallowed-tools: Bash(*)\n'), ['"skills/a/SKILL.md" front matter: "allowed-tools: Bash(*)"']);
  // A command right after the front matter, which starts the text Claude Code reads.
  assert.deepEqual(skill('---\nname: a\n---!`evil`'), ['"skills/a/SKILL.md" as it loads: "evil"']);
  // A block and an inline command that overlap both show.
  assert.deepEqual(skill('\uFFFD !`a\n```!\nevil\n```\n` !`b`'), ['"skills/a/SKILL.md" as it loads: "evil"', '"skills/a/SKILL.md" as it loads: "a\\n"', '"skills/a/SKILL.md" as it loads: "b"']);
  assert.deepEqual(skill(null), ['"skills/a/SKILL.md": over 5 MB or no plain file, so what it runs is not shown']);
});

test('hiddenCharacters names each character a reader does not see, and no tab, emoji or leading byte order mark', () => {
  assert.deepEqual(hiddenCharacters(filesOf({
    'plain.md': '\uFEFFA\ttab,\r\n\u26a0\ufe0f and \ud83d\udc69\u200d\ud83d\udcbb and é\n',
    'bad.md': 'zero\u200bwidth\nbidi\u202e and\u200b\ntag\u{E0041} filler\u3164 escape\x1b[0m\n',
    'image.png': '\uFFFDPNG\0',
    'na\u200bme.md': '',
  })), [
    '"bad.md": U+200B, 2 on line 1, 2',
    '"bad.md": U+202E, 1 on line 2',
    '"bad.md": U+E0041, 1 on line 3',
    '"bad.md": U+3164, 1 on line 3',
    '"bad.md": U+001B, 1 on line 3',
    '"na\\u200bme.md": U+200B in its name',
    'not searched, as no UTF-8 text or over 5 MB: "image.png"',
  ]);
});

test('verifyPluginDir refuses a file that lands in the plugin only where letter case is ignored', (t) => {
  const realFolder = realpathSync(mkdtempSync(join(tmpdir(), 'facts-')));
  t.after(() => rmSync(realFolder, { recursive: true, force: true }));
  mkdirSync(join(realFolder, 'pack', 'plug'), { recursive: true });
  const blob = `100644 blob ${'a'.repeat(40)}\t`;
  const dir = (...entries: string[]) => verifyPluginDir('x', { realFolder, commit: 'c', manifest: {}, localGit: () => `${[`${blob}pack/plug/a.md`, ...entries].join('\0')}\0` }, 'pack/plug');
  assert.equal(dir(`${blob}Pack/other.md`, `${blob}pack/plug-two/a.md`), join(realFolder, 'pack', 'plug'));
  for (const entry of [`${blob}pack/Plug/hooks/hooks.json`, `${blob}PACK/plug/b.md`, `120000 blob ${'a'.repeat(40)}\tpack/PLUG`, `120000 blob ${'a'.repeat(40)}\tPack`]) {
    assert.throws(() => dir(entry), /on some file systems and not on others/);
  }
});
