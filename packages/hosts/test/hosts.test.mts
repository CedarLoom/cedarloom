import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AGY_INSTALL, PLUGIN_AGENTS } from '../../../cli/src/plugin.mts';
import { COPILOT_READS } from '../src/copilot.mts';
import { AGENTS, HOSTS } from '../src/registry.mts';

type Group = { matcher?: string; hooks: { args: string[] }[] };
const { hooks } = JSON.parse(readFileSync(new URL('../../../plugins/cedarloom/hooks/claude-code.json', import.meta.url), 'utf8')) as { hooks: Record<string, Group[]> };

test('each host names what it runs each Claude Code hook on, or why it lacks it, and names no hook Claude Code does not have', () => {
  const events = Object.keys(hooks).filter((event) => event !== 'PreToolUse').sort();
  const tools = (hooks['PreToolUse'] ?? []).flatMap((g) => g.hooks.map((h) => `${h.args[0]?.replace('${CLAUDE_PLUGIN_ROOT}/', '')} ${g.matcher}`)).sort();
  for (const agent of AGENTS) {
    const host = HOSTS[agent].hooks;
    assert.deepEqual(Object.keys(host.events).sort(), events, agent);
    assert.deepEqual(Object.keys(host.tools).sort(), tools, agent);
    for (const on of [...Object.values(host.events), ...Object.values(host.tools)]) {
      if (typeof on === 'object' && !Array.isArray(on)) assert.match(on.lacks, /^\S.* \S/, agent);
    }
  }
});

test('the guard runs on each host\'s shell, file and MCP tools, and away on Codex\'s prompt submit', () => {
  const guard = (matcher: 'Bash|Monitor|PowerShell' | 'Write|Edit|MultiEdit|NotebookEdit' | 'mcp__.*') => AGENTS.map((agent) => HOSTS[agent].hooks.tools[`hooks/guard/guard.mts ${matcher}`]);
  assert.deepEqual(guard('Bash|Monitor|PowerShell'), [true, 'Bash', ['run_command', 'manage_task', 'run_workflow'], 'shell', ['bash', 'powershell', 'write_bash', 'write_powershell', 'stop_bash', 'stop_powershell', 'task', 'write_agent', 'run_dynamic_workflow', 'dynamic_workflows_manage']]);
  assert.deepEqual(guard('Write|Edit|MultiEdit|NotebookEdit'), [true, 'apply_patch', ['write_file', 'edit_file'], ['write', 'edit', 'patch'], ['create', 'edit', 'str_replace_editor', 'apply_patch']]);
  assert.deepEqual(guard('mcp__.*'), [true, 'mcp__.*', ['call_mcp_tool', 'mcp_.*'], '<server>_<tool>', '.+-.+']);
  assert.equal(HOSTS.codex.hooks.events.UserPromptSubmit, true);
});

// The shell, file and agent tools of https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference#tool-availability-values,
// read on 2026-12-29. Bring it up to date with the reference: a tool added here fails until the host file names it.
const COPILOT_REFERENCE = [
  'bash', 'powershell', 'list_bash', 'list_powershell', 'read_bash', 'read_powershell', 'stop_bash', 'stop_powershell', 'write_bash', 'write_powershell',
  'apply_patch', 'create', 'edit', 'view',
  'list_agents', 'read_agent', 'task', 'write_agent',
];

test('each shell, file and agent tool of Copilot\'s reference reaches the guard or is named as one that only reads', () => {
  const { tools } = HOSTS.copilot.hooks;
  const judged = [tools['hooks/guard/guard.mts Bash|Monitor|PowerShell'], tools['hooks/guard/guard.mts Write|Edit|MultiEdit|NotebookEdit']].flat();
  assert.deepEqual(COPILOT_REFERENCE.filter((tool) => judged.includes(tool) === COPILOT_READS.includes(tool)), [], 'judged and reading, or neither');
});

test('a change to the package counts as sensitive, and only the owner merges one to the host facts', () => {
  const { sensitivePaths, ownerPaths } = JSON.parse(readFileSync(new URL('../../../cedarloom.json', import.meta.url), 'utf8')) as { sensitivePaths: string[]; ownerPaths: { gatePaths: { block: string[] } } };
  assert.ok(sensitivePaths.includes('packages/hosts'));
  for (const file of readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.mts'))) assert.ok(ownerPaths.gatePaths.block.includes(`packages/hosts/src/${file}`), file);
});

// The command cannot import a package yet, so its own install commands are held to these.
test('the cedarloom command installs the plugin with each host\'s commands', () => {
  for (const agent of ['claude', 'codex', 'antigravity'] as const) for (const command of HOSTS[agent].install('stable')) assert.ok(PLUGIN_AGENTS[agent].install.split(' && ').includes(command), command);
  assert.deepEqual(HOSTS.antigravity.install('stable'), [AGY_INSTALL]);
});
