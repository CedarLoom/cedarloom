import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { clonedRepo } from '../../shared/test/git-repo.mts';
import { copilot } from '../src/agent/copilot.mts';

const folder = (...files: string[]) => {
  const root = mkdtempSync(join(tmpdir(), 'agent-copilot-'));
  for (const file of files) { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), '{}'); }
  return root;
};
// A commit as git ls-tree -z lists it: each tree by its name, its entries as [type, object, name].
const commit = (trees: Record<string, [string, string, string][]>) => ({ commit: 'root', lsTree: (tree: string) => (trees[tree] ?? []).map(([type, object, name]) => `100644 ${type} ${object}\t${name}\0`).join('') });

test('copilot worker: no start where the branch or the main checkout holds hooks or settings Copilot reads', () => {
  const clean = folder('.github/workflows/ci.yml', '.claude/skills/a/SKILL.md');
  copilot.refuseBranchHooks(clean, clean);
  copilot.refuseBranchHooks(commit({ root: [['tree', 'g', '.github'], ['tree', 'c', '.claude']], g: [['tree', 'w', 'workflows']], c: [['tree', 's', 'skills']] }), clean);
  for (const file of ['.github/hooks/a.json', '.github/copilot/settings.json', '.claude/settings.json', '.claude/settings.local.json', '.mcp.json', '.github/mcp.json', '.github/lsp.json', '.github/extensions/a/index.js', '.copilot/mcp-config.json']) {
    assert.throws(() => copilot.refuseBranchHooks(folder(file), clean), /^Error: the branch has/, file);
    assert.throws(() => copilot.refuseBranchHooks(clean, folder(file)), /^Error: the main checkout has/, file);
  }
  const linked = folder();
  symlinkSync(folder('hooks/a.json'), join(linked, '.github'));
  assert.throws(() => copilot.refuseBranchHooks(linked, clean), /the branch has/);
  // macOS checks the folder out under either case.
  assert.throws(() => copilot.refuseBranchHooks(commit({ root: [['tree', 'g', '.GitHub']], g: [['tree', 'h', 'Hooks']] }), clean), /the branch has/);
  assert.throws(() => copilot.refuseBranchHooks(commit({ root: [['blob', 'g', '.github']] }), clean), /the branch has/);
  assert.throws(() => copilot.refuseBranchHooks(commit({ root: [['blob', 'm', '.mcp.json']] }), clean), /the branch has/);
});

test('copilot worker: no start where a custom agent of the project declares MCP servers or hooks', () => {
  const agent = (file: string, text: string) => { const root = folder(file); writeFileSync(join(root, file), text); return root; };
  const plain = (description: string) => `---\nname: a\ndescription: ${description}\ntools: ["read"] # hooks: none\n---\nList each \`mcp-servers:\` entry and the hooks: all of them.\n`;
  for (const file of ['.github/agents/a.agent.md', '.claude/agents/team/a.md']) {
    // The last one is no YAML, as many agent files are.
    for (const description of ['Reviews the mcp-servers and the hooks', '"Reviews React hooks: state and effects"', '>\n  Use for git hooks: all of them', 'Use this agent when: asked', 'Reviews: commands, components, & hooks: all of them']) copilot.refuseBranchHooks(agent(file, plain(description)), folder());
    copilot.refuseBranchHooks(agent(file, '# How we use hooks: see the docs\n'), folder());
    const clean = agent(file, plain('x'));
    for (const key of ['mcp-servers:', '"mcp-servers":', '"mcp\\x2dservers":', 'mcpServers:', 'hooks:', '? mcp-servers\n:', '? mcp-servers # c\n:', '"mcp\\U0000002dservers":', 'model: &k mcp-servers\n*k :', 'description: Use when: asked\nmcp-servers:', 'description: Use when: asked\n!!str hooks:', 'description: Use when: asked\n? hooks # c\n:']) {
      const declared = agent(file, `---\nname: a\n${key}\n  x: {}\n---\nText\n`);
      assert.throws(() => copilot.refuseBranchHooks(declared, clean), /^Error: the branch has/, key);
      assert.throws(() => copilot.refuseBranchHooks(clean, declared), /^Error: the main checkout has/, key);
    }
    assert.throws(() => copilot.refuseBranchHooks(agent(file, '--- \n{ "name": "a", "mcp-servers": {} }\n---\n'), clean), /the branch has/);
  }
  const linked = folder('.github/agents/a.md');
  symlinkSync(join(folder('b.md'), 'b.md'), join(linked, '.github', 'agents', 'b.md'));
  assert.throws(() => copilot.refuseBranchHooks(linked, folder()), /the branch has/);
  // Of a commit only names are read.
  assert.throws(() => copilot.refuseBranchHooks(commit({ root: [['tree', 'g', '.github']], g: [['tree', 'a', 'agents']] }), folder()), /the branch has/);
});

test('copilot worker: no start where Copilot\'s settings turn the hooks off, or cannot be read', (t) => {
  const home = folder('copilot'), { PATH, COPILOT_HOME } = process.env;
  t.after(() => { process.env['PATH'] = PATH; if (COPILOT_HOME === undefined) delete process.env['COPILOT_HOME']; else process.env['COPILOT_HOME'] = COPILOT_HOME; });
  writeFileSync(join(home, 'copilot'), `#!/bin/sh\necho '[{"name":"cedarloom","marketplace":"cedarloom","enabled":true}]'\n`);
  chmodSync(join(home, 'copilot'), 0o755);
  Object.assign(process.env, { PATH: `${home}:${PATH}`, COPILOT_HOME: home });
  copilot.refuseHooksOff();
  const settings = (text: string) => writeFileSync(join(home, 'settings.json'), text);
  settings('{ "disableAllHooks": false }');
  copilot.refuseHooksOff();
  for (const text of ['{ "disableAllHooks": true }', '{ "disable_all_hooks": true }', '{ "disable\\u0041llHooks": true }', '{ "disableAllHooks": /* x */ true }', '[]']) {
    settings(text);
    assert.throws(() => copilot.refuseHooksOff(), /would run without the CedarLoom hooks/, text);
  }
});

test('copilot worker: only the run\'s own usage-limit error counts as its limit', () => {
  const lines = (...events: object[]) => events.map((e) => JSON.stringify(e)).join('\n');
  assert.deepEqual(copilot.limitOf(lines({ type: 'session.error', data: { errorType: 'quota', message: 'x' } })), { resetsAt: null });
  assert.equal(copilot.limitOf(lines({ type: 'session.error', data: { errorType: 'authentication' } })), null);
  assert.equal(copilot.limitOf(lines({ type: 'session.error', agentId: 'a', data: { errorType: 'quota' } })), null);
  assert.equal(copilot.limitOf(lines({ type: 'assistant.message', data: { errorType: 'quota' } })), null);
});

test('copilot worker: it does not get a GitHub token meant for another tool, which Copilot would take over its own sign-in', async () => {
  const root = folder('brief.md'), bin = join(root, 'bin'), seen = join(root, 'seen');
  mkdirSync(bin);
  // Answers what a start asks of the CLI; a worker writes its tokens down.
  writeFileSync(join(bin, 'copilot'), `#!/bin/sh
case "$*" in
  --version) echo 1.0.129 ;;
  'plugin list --json') echo '[{"name":"cedarloom","marketplace":"cedarloom","enabled":true}]' ;;
  *) echo "$COPILOT_GITHUB_TOKEN,$GH_TOKEN,$GITHUB_TOKEN" > "$SEEN.part" && mv "$SEEN.part" "$SEEN" ;;
esac
`, { mode: 0o755 });
  const clone = clonedRepo(root);
  for (const [name, ...options] of [['plain', '--sandbox', 'none'], ['terminal', '--terminal-command', '["/bin/sh"]']]) {
    const env = { ...process.env, PATH: `${bin}:${process.env['PATH']}`, COPILOT_HOME: join(root, 'home'), XDG_STATE_HOME: join(root, 'state'), SEEN: `${seen}-${name}`, COPILOT_GITHUB_TOKEN: 'own', GH_TOKEN: 'other', GITHUB_TOKEN: 'other' };
    const provider = (...args: string[]) => execFileSync(process.execPath, [fileURLToPath(new URL(`../../providers/src/session/${name}.mts`, import.meta.url)), ...args], { env, encoding: 'utf8' });
    const { job } = JSON.parse(provider('start', '--repo', clone, '--branch', `feat/${name}`, '--base', 'main', '--brief-file', join(root, 'brief.md'), '--agent', 'copilot', '--permission-mode', 'auto', ...options)) as { job: string };
    for (let i = 0; i < 100 && !existsSync(env.SEEN); i++) await sleep(100);
    provider('stop', job);
    assert.equal(readFileSync(env.SEEN, 'utf8'), 'own,,\n', name);
  }
});
