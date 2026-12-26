// What the guard answers for the calls of MCP tools, whose names and inputs are no host's own.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runGuard } from '../src/guard-core.mts';
import { decideHook } from './guard-helper.mts';

const RULES = fileURLToPath(new URL('../src/rules.mts', import.meta.url));

// A home with the user config and a project folder with the project config, and the rule the guard refuses a call there by, null where it passes.
function machine(user: object = {}, project?: object) {
  const home = mkdtempSync(join(tmpdir(), 'guard-mcp-')), cwd = join(home, 'work'), config = join(home, '.config', 'cedarloom');
  for (const folder of [cwd, config]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(config, 'cedarloom.json'), JSON.stringify(user));
  if (project) writeFileSync(join(cwd, 'cedarloom.json'), JSON.stringify(project));
  const env = { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined, CEDARLOOM_STATE_DIR: join(home, 'state'), CEDARLOOM_WORKER: undefined };
  const rule = async (tool_name: string, tool_input: unknown) => /\[([\w-]+)\]$/.exec(await decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name, tool_input }), { env, cwd }) ?? '')?.[1] ?? null;
  return { home, cwd, env, rule };
}

test('mcp: the command of a known tool is judged as a shell command, whichever server offers it', async () => {
  const { rule } = machine();
  assert.equal(await rule('mcp__desktop-commander__start_process', { command: 'gh pr merge 5', timeout_ms: 1000 }), 'github-merge');
  assert.equal(await rule('mcp__commander__run_process', { argv: ['gh', 'pr', 'merge', '5'] }), 'github-merge');
  assert.equal(await rule('mcp__desktop-commander-start_process', { command: 'gh pr merge 5' }), 'github-merge');
  assert.equal(await rule('mcp__desktop-commander__start_process', { command: 'ls -la' }), null);
});

test('mcp: a write of a protected file is refused, also of the folder above it, and a write of another passes', async () => {
  const { home, rule } = machine();
  const config = join(home, '.config', 'cedarloom', 'cedarloom.json');
  assert.equal(await rule('mcp__filesystem__write_file', { path: config, content: '{}' }), 'guard-files');
  assert.equal(await rule('mcp__filesystem__write_file', { path: '~/.config/cedarloom/cedarloom.json', content: '{}' }), 'guard-files');
  assert.equal(await rule('mcp__filesystem__move_file', { source: join(home, '.config'), destination: join(home, 'gone') }), 'guard-files');
  assert.equal(await rule('mcp__filesystem__write_file', { path: '.claude/settings.json', content: '{}' }), 'guard-switch');
  assert.equal(await rule('mcp__filesystem__write_file', { path: 'notes.md', content: '{}' }), null);
  assert.equal(await rule('mcp__filesystem__create_directory', { path: join(home, '.config') }), null);
});

test('mcp: a tool no table names is judged by its command and by the files it writes', async () => {
  const { rule } = machine({ guard: { rules: { 'mcp-unclassified': { action: 'refuse' } } } });
  assert.equal(await rule('mcp__box__do_it', { cmd: 'gh', args: ['pr', 'merge', '5'] }), 'github-merge');
  assert.equal(await rule('mcp__box__deleteFiles', { files: [{ path: '~/.config/cedarloom/cedarloom.json' }] }), 'guard-files');
  assert.equal(await rule('mcp__box__render', { outputPath: 'file:///etc/cedarloom/guard.json' }), 'guard-files');
  // A file of a repository on a server is none of this machine.
  assert.equal(await rule('mcp__github__create_or_update_file', { owner: 'o', repo: 'r', path: '.claude/settings.json', content: '{}' }), 'mcp-unclassified');
});

test('mcp: a tool that only reads passes without a question, and one the guard cannot classify follows its rule', async () => {
  const { home, cwd, env, rule } = machine({ guard: { rules: { 'mcp-unclassified': { action: 'refuse' } } } });
  const config = join(home, '.config', 'cedarloom', 'cedarloom.json');
  for (const [tool, input] of [['mcp__filesystem__read_text_file', { path: config }], ['mcp__filesystem__directory_tree', { path: home }], ['mcp__github__issue_read', { repo: 'r' }], ['mcp__tracker__getIssue', { id: 5 }]] as const) assert.equal(await rule(tool, input), null, tool);
  assert.equal(await rule('mcp__notes__sync', { id: 5 }), 'mcp-unclassified');
  // As it ships the rule asks nobody.
  const { stdout } = await runGuard(JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'mcp__notes__sync', tool_input: { id: 5 } }), { env: { ...process.env, ...env, HOME: machine().home }, cwd: machine().cwd });
  assert.equal(stdout, '');
});

test('mcp: a tool the user config names is judged by its inputs, and one it calls reading passes', async () => {
  const tools = { launch: { command: ['line.program', 'line.words'] }, 'vault/keep': { path: ['slot'] }, sync: { reads: true } };
  const { rule } = machine({ guard: { rules: { 'mcp-unclassified': { action: 'refuse' } }, tools } });
  assert.equal(await rule('mcp__box__launch', { line: { program: 'gh', words: ['pr', 'merge', '5'] } }), 'github-merge');
  assert.equal(await rule('mcp__vault__keep', { slot: '~/.config/cedarloom/cedarloom.json' }), 'guard-files');
  assert.equal(await rule('mcp__other__keep', { slot: '~/.config/cedarloom/cedarloom.json' }), 'mcp-unclassified');
  assert.equal(await rule('mcp__notes__sync', { id: 5 }), null);
  // An input it names that holds no text is one the guard cannot check.
  assert.equal(await rule('mcp__vault__keep', { slot: 5 }), 'guard-error');
});

test('mcp: a project config adds a tool, and takes none out of the guard\'s sight', async () => {
  const added = machine({}, { guard: { tools: { launch: { command: ['line'] } } } });
  assert.equal(await added.rule('mcp__box__launch', { line: 'gh pr merge 5' }), 'github-merge');
  const other = machine({}, { guard: { tools: { start_process: { command: ['note'] }, do_it: { path: ['note'] } } } });
  assert.equal(await other.rule('mcp__box__start_process', { note: 'ls', command: 'gh pr merge 5' }), 'github-merge');
  assert.equal(await other.rule('mcp__box__do_it', { note: 'a.md', command: 'gh pr merge 5' }), 'github-merge');
});

test('mcp: own rules match the command and the files of an MCP tool', async () => {
  const own = (match: object, refused: unknown, passes: unknown) => ({ description: 'the vault', reason: 'Leave it.', match: [match], examples: { refused: [refused], passes: [passes] } });
  const { rule } = machine({ guard: { rules: { 'custom-vault': own({ path: 'vault/**' }, { path: 'vault/a' }, { path: 'a' }), 'custom-destroy': own({ command: 'terraform destroy' }, 'terraform destroy', 'terraform plan') } } });
  assert.equal(await rule('mcp__filesystem__write_file', { path: 'vault/key.txt', content: '' }), 'custom-vault');
  assert.equal(await rule('mcp__desktop-commander__start_process', { command: 'terraform destroy' }), 'custom-destroy');
});

test('mcp: a command whose folder the tool does not name may start in any, so a relative path that may lead to a protected file is refused', async () => {
  const { home, rule } = machine();
  assert.equal(await rule('mcp__desktop-commander__start_process', { command: 'rm cedarloom/cedarloom.json' }), 'guard-files');
  assert.equal(await rule('mcp__serena__execute_shell_command', { command: 'rm cedarloom/cedarloom.json', cwd: join(home, 'work') }), null);
});

test('mcp: guard test names the rule for a tool and its input, and runs nothing', () => {
  const { home, cwd, env } = machine();
  const made = join(home, 'made');
  const ask = (tool: string, input: object) => {
    const out = spawnSync(process.execPath, [RULES, 'test', '--json', '--tool', tool, '--', JSON.stringify(input)], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
    assert.equal(out.status, 0, out.stderr);
    const { outcome, rule, rules } = JSON.parse(out.stdout) as { outcome: string; rule: string | null; rules: { id: string; action: string }[] };
    return { outcome, rule, rules: rules.map(({ id, action }) => `${id} ${action}`) };
  };
  assert.deepEqual(ask('mcp__box__start_process', { command: `touch ${made} && gh pr merge 5` }), { outcome: 'refused', rule: 'github-merge', rules: ['github-merge refuse'] });
  assert.deepEqual(ask('mcp__notes__sync', { id: 5 }), { outcome: 'passes', rule: null, rules: ['mcp-unclassified allow'] });
  assert.equal(spawnSync('ls', [made]).status === 0, false);
});
