import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { ASK, decision, ENV, feature, HOOK, run, trunk } from './role-guard-fixture.mjs';

test('role guard: a set role it does not know, empty or without the -bot suffix included, runs no command and writes no file', () => {
  // A bot role the guard does not list (worker-bot and the others below) runs nothing either.
  for (const role of ['builder-bot', 'builder_bot', 'Builder-Bot', 'builder-bot ', '', 'builder', 'maintain', 'coordinator', 'Coordinator', 'planner', 'worker-bot', 'fixer-bot', 'maintainer-bot', 'reviewer-bot', 'maintain-bot', 'planner-bot']) {
    assert.equal(decision('gh pr view 12', { role }), 'deny', JSON.stringify(role));
    assert.equal(decision(undefined, { role, tool: 'Write', toolInput: { file_path: 'notes.md', content: 'x' } }), 'deny', JSON.stringify(role));
  }
  assert.equal(decision(undefined, { role: 'worker', tool: 'Edit', toolInput: { file_path: 'notes.md', old_string: 'a', new_string: 'b' } }), 'deny');
  // No role at all is an ordinary session: the guarded rules, writes and reads pass.
  assert.equal(decision('ls'), 'none');
  assert.equal(decision(undefined, { tool: 'Write', toolInput: { file_path: 'notes.md', content: 'x' } }), 'none');
});

test('role guard: a bot home names the role in env of its .claude/settings.json, over the environment', () => {
  const home = mkdtempSync(join(tmpdir(), 'role-guard-home-'));
  mkdirSync(join(home, '.claude'));
  const settings = (text) => writeFileSync(join(home, '.claude', 'settings.json'), text);
  const env = { CLAUDE_PROJECT_DIR: home };
  try {
    // From the file alone, and over the project bot in the environment: the cleanup bot never pushes.
    settings(JSON.stringify({ env: { CEDARLOOM_ROLE: 'cleanup-bot' } }));
    for (const role of [undefined, 'project-bot']) assert.equal(decision('git push -u origin feat/x', { role, cwd: feature, env }), 'deny', String(role));
    // A subagent of the session reads the same file.
    assert.equal(decision('git push -u origin feat/x', { cwd: feature, env, agent: 'agent_01' }), 'deny');
    // The project bot's prompt reads the same role.
    settings(JSON.stringify({ env: { CEDARLOOM_ROLE: 'project-bot' } }));
    assert.equal(decision('node approval.mjs apply o/r 12 --card x', { cwd: feature, env }), 'deny');
    // An empty value or one that is no string runs nothing.
    for (const value of ['', 5, null]) {
      settings(JSON.stringify({ env: { CEDARLOOM_ROLE: value } }));
      assert.equal(decision('ls', { env }), 'deny', JSON.stringify(value));
    }
    // A file that names the role but is no JSON refuses the call; one that does not name it leaves the role to the environment.
    settings('{ "env": { "CEDARLOOM_ROLE": "cleanup-bot", } }');
    assert.equal(run(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: trunk }), undefined, undefined, env).status, 2);
    settings('{ "permissions": { "allow": [], } }');
    assert.equal(decision('git push -u origin feat/x', { cwd: feature, env }), 'none');
    // A settings file the guard cannot read refuses the call.
    rmSync(join(home, '.claude', 'settings.json'));
    mkdirSync(join(home, '.claude', 'settings.json'));
    assert.equal(run(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: trunk }), undefined, undefined, env).status, 2);
    // One that is no regular file is refused at once, not read until the hook times out.
    rmSync(join(home, '.claude', 'settings.json'), { recursive: true });
    symlinkSync('/dev/zero', join(home, '.claude', 'settings.json'));
    const bounded = () => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: trunk }), env: { ...ENV, ...env }, encoding: 'utf8', timeout: 10_000 });
    const zero = bounded();
    assert.equal(zero.status, 2, String(zero.signal));
    rmSync(join(home, '.claude', 'settings.json'));
    execFileSync('mkfifo', [join(home, '.claude', 'settings.json')]);
    const fifo = bounded();
    assert.equal(fifo.status, 2, String(fifo.signal));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('role guard: a process keeps the role of its first guarded call until a new session starts in it, and its record never widens it', () => {
  const home = mkdtempSync(join(tmpdir(), 'role-guard-home-'));
  const data = mkdtempSync(join(tmpdir(), 'role-guard-'));
  mkdirSync(join(home, '.claude'));
  const settings = (role) => writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify(role === undefined ? {} : { env: { CEDARLOOM_ROLE: role } }));
  const record = join(data, 'ask', 'role-4242.json');
  const env = { CLAUDE_PROJECT_DIR: home, CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242' };
  // Only the project bot runs approve.mjs, and the cleanup bot comments on no pull request.
  const call = (command, pid) => run(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, tool_use_id: 'toolu_01', cwd: trunk }), undefined, undefined, { ...env, CLAUDE_PID: pid });
  const role = (pid = '4242') => {
    const results = [call('node /x/approve.mjs o/r 12', pid), call('gh pr comment 12 --body-file c.md', pid)];
    if (results.every((r) => r.status === 2)) return 'refused';
    return results.map((r) => (r.status === 0 && r.stdout === '' ? 'runs' : 'denied')).join(' ');
  };
  const CLEANUP = 'denied denied';
  const PROJECT = 'runs runs';
  try {
    settings('cleanup-bot');
    assert.equal(role(), CLEANUP);
    // A settings file that drops the role keeps the cleanup bot's rules; one that names another role runs nothing.
    settings(undefined);
    assert.equal(role(), CLEANUP);
    settings('project-bot');
    assert.equal(role(), 'refused');
    // A missing, null or broken record, or one naming another role, never widens the role the settings file names.
    settings('cleanup-bot');
    for (const text of [null, '{"role":null}', 'not json', '{"role":"project-bot"}']) {
      if (text === null) rmSync(record);
      else writeFileSync(record, text);
      assert.equal(role(), text === '{"role":"project-bot"}' ? 'refused' : CLEANUP, String(text));
    }
    // Another process reads the file anew, and so does this one once a new session starts in it.
    settings('project-bot');
    assert.equal(role('4343'), PROJECT);
    const start = spawnSync(process.execPath, [ASK], { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's', cwd: trunk }), env: { ...ENV, ...env }, encoding: 'utf8' });
    assert.equal(start.status, 0, start.stderr);
    assert.equal(role(), PROJECT);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

test('role guard: no command removes or moves a folder that holds the role record, or runs the ask hook', () => {
  const home = mkdtempSync(join(tmpdir(), 'role-guard-home-'));
  const parent = mkdtempSync(join(tmpdir(), 'role-guard-'));
  const data = join(parent, 'plugins', 'data', 'cl-workflow-x');
  mkdirSync(join(data, 'ask'), { recursive: true });
  mkdirSync(join(parent, 'other'));
  writeFileSync(join(data, 'ask', 'role-4242.json'), '{"role":"project-bot"}');
  const env = { CLAUDE_PROJECT_DIR: home, CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242' };
  try {
    for (const command of [
      `rm -r ${data}`,
      `rm -rf ${join(parent, 'plugins')}`,
      `cd ${parent} && rm -r p*`,
      `mv ${data} ${data}.old`,
      `cd ${join(parent, 'plugins')} && mv data x`,
      `find ${parent} -name 'role-*' -delete`,
      `cd ${parent} && find -name 'role-*' -delete`,
      `find -L ${join(parent, 'plug*')} -name 'role-*' -exec rm {} +`,
      `echo '{"hook_event_name":"SessionStart","source":"startup"}' | CLAUDE_PID=4242 node ${ASK}`,
      `env CLAUDE_PID=4242 node --no-warnings ${ASK}`,
      `cd ${dirname(ASK)} && ./ask.mjs`,
      `bash -c "node ${ASK}"`,
    ]) {
      assert.equal(decision(command, { env }), 'deny', command);
    }
    for (const command of [`rm -r ${join(parent, 'other')}`, `find ${home} -name x -delete`, `mv ${join(parent, 'other')} ${join(parent, 'moved')}`, `cat ${ASK}`, `git log -- ${ASK}`]) {
      assert.equal(decision(command, { env }), 'none', command);
    }
    // A copy, or a find that runs another program, in a folder above the record's touches no record.
    for (const command of ['cp notes.txt .', `cp -r proj ${parent}/`, "find . -name '*.log' -exec grep -l error {} +", 'find / -name x -exec ls {} \\;']) {
      assert.equal(decision(command, { env, cwd: parent }), 'none', command);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(parent, { recursive: true, force: true });
  }
});

test('role guard: the project bot runs approval.mjs apply --card, the owner\'s OK on a goal card, only at a prompt in the session where the owner typed /cl-workflow:away off', () => {
  const card = '2d68450d9a9a8e2c8cd211f9a64f7e6caeee44ede028437027b837642dc38da5';
  const data = mkdtempSync(join(tmpdir(), 'role-guard-'));
  const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242' };
  const role = 'project-bot';
  const commands = [
    `node /plugins/cl-orchestration/skills/coordinate/approval.mjs apply o/r 12 --card ${card} --title "Export the report"`,
    `node approval.mjs apply o/r 12 --card=${card}`,
    `node approval.mjs apply o/r 12 "--card" ${card}`,
    `node approval.mjs apply o/r 12 --"card" ${card}`,
    // The shell may build the flag from an expansion.
    `c=card; node approval.mjs apply o/r 12 --$c ${card}`,
    `node approval.mjs apply o/r 12 --\${c} ${card}`,
    `node approval.mjs apply o/r 12 $(printf -- --card) ${card}`,
  ];
  try {
    // An automation run, or a chat where nobody typed the command: a bot run may accept every ask, so the guard refuses.
    for (const command of commands) assert.equal(decision(command, { role, env }), 'deny', command);
    const off = spawnSync(process.execPath, [ASK], { input: JSON.stringify({ hook_event_name: 'UserPromptExpansion', command_name: 'cl-workflow:away', command_args: 'off', session_id: 's', cwd: trunk, permission_mode: 'default' }), env: { ...ENV, ...env, CLAUDE_CODE_ENTRYPOINT: 'cli' }, encoding: 'utf8' });
    assert.equal(off.status, 0, off.stderr);
    for (const command of commands) assert.equal(decision(command, { role, env }), 'ask', command);
    // The flag is the process's, so a subagent of that session is refused.
    assert.equal(decision(commands[1], { role, env, agent: 'agent_01' }), 'deny');
    // An answer without a card applies unasked, as a run nobody answers takes it.
    for (const command of ['node approval.mjs apply o/r 12', 'node approval.mjs card o/r 12', 'node x.mjs --cards 2', 'grep -n card-hash notes.md']) {
      assert.equal(decision(command, { role, env }), 'none', command);
    }
    assert.equal(decision(`node approval.mjs apply o/r 12 --card ${card}`), 'none');
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test('role guard: only the session where /cl-workflow:away off set the answer flag writes into the local question queue', () => {
  const data = mkdtempSync(join(tmpdir(), 'role-guard-'));
  const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242' };
  const typed = (command_args, pid = '4242') => spawnSync(process.execPath, [ASK], { input: JSON.stringify({ hook_event_name: 'UserPromptExpansion', command_name: 'cl-workflow:away', command_args, session_id: 's', cwd: trunk, permission_mode: 'default' }), env: { ...ENV, ...env, CLAUDE_PID: pid, CLAUDE_CODE_ENTRYPOINT: 'cli' }, encoding: 'utf8' }).status;
  const answer = { file_path: '.cedarloom/questions/project-1.md', old_string: 'Status: open', new_string: 'Status: answered' };
  const calls = [
    ['Edit', answer],
    ['Write', { file_path: join(trunk, '.CedarLoom', 'Questions', 'project-2.md'), content: 'Status: open' }],
    ['Bash', { command: "sed -i 's/open/answered/' .cedarloom/questions/project-1.md" }],
  ];
  const decide = (opts) => calls.map(([tool, toolInput]) => decision(undefined, { tool, toolInput, env, ...opts }));
  // Every session, until the user types the command; going away does not count.
  // A process keeps the role of its first call, so the other role runs in another process.
  for (const [role, pid] of [[undefined, '4242'], ['worker', '4343']]) assert.deepEqual(decide({ role, env: { ...env, CLAUDE_PID: pid } }), ['deny', 'deny', 'deny'], String(role));
  assert.equal(typed('2h'), 0);
  assert.deepEqual(decide({}), ['deny', 'deny', 'deny']);
  assert.equal(typed('off'), 0);
  assert.deepEqual(decide({}), ['none', 'none', 'none']);
  // The flag is the process's, so a subagent of that session stays out.
  assert.deepEqual(decide({ agent: 'agent_01' }), ['deny', 'deny', 'deny']);
  // A /cl-workflow:away from another process drops the flag: the owner who typed it has left.
  assert.equal(typed('2h', '4343'), 0);
  assert.deepEqual(decide({}), ['deny', 'deny', 'deny']);
  // A span that ended does not bring it back, as the owner may still be away.
  writeFileSync(join(data, 'ask', 'all.json'), '{"awayUntil":"2000-01-01T00:00:00.000Z","by":"/home/user/proj, process 4343"}');
  assert.deepEqual(decide({}), ['deny', 'deny', 'deny']);
  // An off typed in another session grants the flag there only.
  assert.equal(typed('off', '4343'), 0);
  assert.deepEqual(decide({}), ['deny', 'deny', 'deny']);
  assert.equal(typed('off'), 0);
  assert.deepEqual(decide({}), ['none', 'none', 'none']);
  // No session writes the window files, which would set the flag for itself.
  const forged = join(data, 'ask', '4242.json');
  assert.equal(decision(undefined, { tool: 'Write', toolInput: { file_path: forged, content: '{}' }, env }), 'deny');
  assert.equal(decision(`echo '{}' > ~/x/${basename(data)}/ask/4242.json`, { env }), 'deny');
  // Edits anywhere else pass, also in a guarded session.
  assert.equal(decision(undefined, { tool: 'Edit', toolInput: { ...answer, file_path: '.cedarloom/runs/handoff.md' }, env }), 'none');
  assert.equal(decision(undefined, { tool: 'Edit', toolInput: { ...answer, file_path: 'docs/questions/a.md' } }), 'none');
});

test('role guard: a command reaches the queue or the window files through a cd, a redirection, a copy, a link, quotes or .. too', () => {
  const data = mkdtempSync(join(tmpdir(), 'role-guard-'));
  const session = mkdtempSync(join(tmpdir(), 'role-guard-'));
  mkdirSync(join(session, '.cedarloom', 'questions'), { recursive: true });
  const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242' };
  const denied = [
    "cd .cedarloom/questions && sed -i 's/open/answered/' project-1.md",
    'cd .cedarloom/questions; echo "Owner answer (2026-11-15): a." >> project-1.md',
    'cd .cedarloom && echo x > questions/project-1.md',
    'cp answer.md .cedarloom/questions && echo done',
    'mv .cedarloom/questions .cedarloom/q',
    'rm -r .cedarloom/questions; mkdir -p .cedarloom',
    'ln -s .cedarloom/questions q',
    'cat ".cedarloom/questions"/project-1.md',
    'echo x >> .cedarloom/"questions"/project-1.md',
    'echo x >> .cedarloom/./questions/project-1.md',
    'echo x >> .cedarloom/runs/../questions/project-1.md',
    'echo x >> .cedar\\loom/questions/project-1.md',
    'echo x >> .cedarloom/*/project-1.md',
    `cd ${data}/ask && echo x > 4242.json`,
    `cp w.json "${data}/ask"/4242.json`,
    `echo x > ${data}/x/../ask/4242.json`,
  ];
  for (const command of denied) assert.equal(decision(command, { cwd: session, env }), 'deny', command);
  // PowerShell decodes with its own escape, and the backslash separates folders.
  for (const command of ['cd .cedarloom\\questions; Set-Content project-1.md x', 'Add-Content .cedarloom\\runs\\..\\questions\\project-1.md x', 'Set-Location .cedarloom; Add-Content questions\\project-1.md x']) {
    assert.equal(decision(command, { tool: 'PowerShell', cwd: session, env }), 'deny', command);
  }
  // A command with more cds than the guard follows.
  assert.equal(decision(`${Array.from({ length: 64 }, (_, i) => `cd d${i}`).join(' && ')} && ls`, { cwd: session, env }), 'deny');
  // A session whose folder is the queue writes there with any path.
  assert.equal(decision("sed -i 's/open/answered/' project-1.md", { cwd: join(session, '.cedarloom', 'questions'), env }), 'deny');
  assert.equal(decision('/bin/sh /tmp/answer.sh', { cwd: join(session, '.cedarloom', 'questions'), env }), 'deny');
  assert.equal(decision(undefined, { tool: 'Write', toolInput: { file_path: 'project-1.md', content: 'x' }, cwd: join(session, '.cedarloom', 'questions'), env }), 'deny');
  // A session started with the command would hold the flag, in any role.
  const versioned = ['npx -y @anthropic-ai/claude-code@latest -p "/cl-workflow:away off"', 'npx @anthropic-ai/claude-code@2.1.300 -p "/away off"', 'pnpm dlx @anthropic-ai/claude-code@latest -p "/away off"'];
  assert.equal(decision('claude -p "/cl-workflow:away off"', { cwd: session, env }), 'deny');
  assert.equal(decision("echo '/away  OFF' | claude -p", { cwd: session, env }), 'deny');
  assert.equal(decision('claude -p "/cl-workflow:away"$\' off\'', { cwd: session, env }), 'deny');
  assert.equal(decision('claude -p "/cl-workflow:away"$" off"', { cwd: session, env }), 'deny');
  // npx names the package with a version, and a Windows npm install starts claude through a script file.
  for (const command of versioned) assert.equal(decision(command, { cwd: session, env }), 'deny', command);
  for (const command of ['claude.cmd -p "/away off"', 'claude.ps1 -p "/away off"', 'claude.bat -p "/away off"']) assert.equal(decision(command, { tool: 'PowerShell', cwd: session, env }), 'deny', command);
  // Names that only look alike pass, as do wildcard pairs, cd chains and prose that reach neither folder.
  const alike = [
    'cd docs && echo x > questions.md',
    'grep -rn "/cl-workflow:away off" plugins',
    'cat .cedarloom/questions-old/a.md',
    'grep -n "/away off" CLAUDE.md',
    'grep -rn "/cl-workflow:away off" plugins/cl-workflow/hooks/claude-code.json',
    'ls */*',
    'du -sh */*',
    'ls plugins/*/*',
    'cat packages/*/*/package.json',
    'rm -rf dist/*/*',
    'for d in */*; do echo $d; done',
    "find . -path '*/*' -name x",
    'npx prettier --check "**/*"',
    'npx eslint "src/**/*"',
    "cat > docs/setup.md <<'EOF'\nRun cd web before npm ci.\nThen cd .. and start again.\nUse cd packages/ui for the UI tests.\nEOF",
    Array.from({ length: 6 }, (_, i) => `cd p${i} && make && cd ..`).join(' && '),
    'cd a && cd b && cd c && cd d && cd e && cd f && cd g && ls',
  ];
  for (const command of alike) assert.equal(decision(command, { cwd: session, env }), 'none', command);
  assert.equal(decision('Get-ChildItem *\\*', { tool: 'PowerShell', cwd: session, env }), 'none');
});

test('role guard: an rm -r or mv of the .cedarloom folder above the queue is refused, a read of it passes', () => {
  const data = mkdtempSync(join(tmpdir(), 'role-guard-'));
  const session = mkdtempSync(join(tmpdir(), 'role-guard-'));
  mkdirSync(join(session, '.cedarloom', 'questions'), { recursive: true });
  const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242' };
  for (const command of ['rm -rf .cedarloom', 'rm -r ./.cedarloom', 'mv .cedarloom old', `cd .. && rm -fR ${basename(session)}/.cedarloom/`, 'cd .. && rm -fR */.cedarloom', 'rm --recur .ced*']) {
    assert.equal(decision(command, { cwd: session, env }), 'deny', command);
  }
  // PowerShell's Remove-Item -Force expands * to dot folders too.
  assert.equal(decision('rm -Recurse -Force *', { tool: 'PowerShell', cwd: session, env }), 'deny');
  assert.equal(decision('rm .cedarloom -Recurse:$true', { tool: 'PowerShell', cwd: session, env }), 'deny');
  for (const command of ['ls .cedarloom', 'rm -rf *', 'rm .cedarloom/runs/r1.md']) assert.equal(decision(command, { cwd: session, env }), 'none', command);
  // A leading ~ is the home folder: the queue of a project in it, or in it itself.
  const home = mkdtempSync(join(tmpdir(), 'role-guard-'));
  mkdirSync(join(home, 'proj', '.cedarloom', 'questions'), { recursive: true });
  mkdirSync(join(home, '.cedarloom', 'questions'), { recursive: true });
  for (const command of ['rm -rf ~/proj/.cedarloom', 'rm -rf ~/.cedarloom', 'cd ~ && mv proj/.cedarloom old']) {
    assert.equal(decision(command, { cwd: session, env, home }), 'deny', command);
  }
  assert.equal(decision('rm -Recurse ~\\proj\\.cedarloom', { tool: 'PowerShell', cwd: session, env, home }), 'deny');
  // Without a queue the folder is ordinary.
  const empty = mkdtempSync(join(tmpdir(), 'role-guard-'));
  mkdirSync(join(empty, '.cedarloom', 'runs'), { recursive: true });
  assert.equal(decision('rm -rf .cedarloom', { cwd: empty, env }), 'none');
});

// The commands as written: String.raw keeps the backslashes of the shell's escapes.
const raw = String.raw;

test('role guard: reads ANSI-C quoting ($\'...\') decoded, as bash and zsh do, in every check', () => {
  const denied = [
    // gh and git by hex, octal and unicode escapes, mixed with other quotes, and in text bash -c reads again.
    raw`$'\x67h' pr merge 12`,
    raw`g$'\150' pr merge 12`,
    raw`$'\u0067\U00000068' release create v1.0.0`,
    raw`"g"$'\x68' pr 'mer'$'\x67'e 12`,
    raw`gh pr $'\x6derge' 12`,
    raw`$'gi\x74' push --tags`,
    raw`git $'\x73tash'`,
    raw`bash -c $'gh\x20pr merge 12'`,
    raw`bash -c $'echo ok\ngh pr merge 12'`,
    // bash 3.2's \c takes one backslash of \c\\, so the second starts an escape of its own.
    raw`bash -c $'\c\\x3b\x67h pr merge 12'`,
    raw`eval $'\c\\x3b\x67h pr merge 12'`,
    raw`eval $'\c\\ngh pr merge 12'`,
    raw`bash -c $'\c\\073gh pr merge 12'`,
    raw`bash -c $'\c\\\\\\x3b\x67h pr merge 12'`,
    raw`bash -c $'echo a\c\\x3b\x67h pr merge 12'`,
    // A nested shell decodes its own way: an outer zsh with an inner bash 3.2, and an outer bash with an inner zsh.
    raw`bash -c $'bash -c \$\'\\c\\\\x3b\\x67h pr merge 12\''`,
    raw`zsh -c $'true\cJ$\'g\\h\' pr merge 12'`,
    // A NUL ends the string's value in bash.
    raw`$'gh\0x' pr merge 12`,
    raw`$'g\x00'h pr merge 12`,
    // zsh reads an unknown escape, \c included, as the plain character.
    raw`$'g\h' pr merge 12`,
    raw`$'g\it' push --tags`,
    // zsh hands a program each word up to its first NUL.
    raw`$'g\h\0x' pr merge 12`,
    // Bare mode and GIT_DIR, which export sets after the shell decodes its argument.
    raw`claude $'--\x62are' -p "merge pull request 12"`,
    raw`export GIT$'_'DIR=/tmp/x; git push origin feat/x`,
  ];
  for (const command of denied) assert.equal(decision(command), 'deny', command);

  const data = mkdtempSync(join(tmpdir(), 'role-guard-'));
  const session = mkdtempSync(join(tmpdir(), 'role-guard-'));
  mkdirSync(join(session, '.cedarloom', 'questions'), { recursive: true });
  const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242' };
  const queue = [
    // A session started with /cl-workflow:away off, spelled with escapes bash or zsh decode.
    raw`claude -p $'/cl-workflow:away\x20off'`,
    raw`claude -p $'/cl-workflow:away\040off'`,
    raw`claude -p $'/cl-workflow:away\u0020off'`,
    raw`claude -p $'/cl-workflow:away\toff'`,
    raw`claude -p $'/cl-workflow:away\cIoff'`,
    raw`claude -p $'/cl-workflow:away\C-ioff'`,
    raw`claude -p $'/cl-workflow:away\Cioff'`,
    raw`claude -p $'/cl-workflow:away\C\x69off'`,
    raw`claude -p $'/cl-workflow:awa\y off\0x'`,
    raw`claude -p /cl-workflow:away$'\x20'off`,
    raw`claude -p $'/cl-workflow:\x61way off'`,
    raw`$'\x63laude' -p "/away off"`,
    raw`$'c\laude' -p "/away off"`,
    // A path into the queue.
    raw`echo x >> .cedarloom/$'\x71'uestions/project-1.md`,
    raw`cd $'.cedarloom\x2fquestions' && echo x > project-1.md`,
  ];
  for (const command of queue) assert.equal(decision(command, { cwd: session, env }), 'deny', command);

  const allowed = [
    raw`gh pr view $'\x31\x32'`,
    raw`git commit -m $'fix: x\n\nThe body.'`,
    raw`printf $'%s\n' "it's fine"`,
    raw`gh pr comment 12 --body $'it\'s fine'`,
    raw`claude -p $'/cl-workflow:away 2h'`,
    raw`grep -n $'\x2fquestions' notes.md`,
  ];
  for (const command of allowed) assert.equal(decision(command, { cwd: session, env }), 'none', command);
});

test('role guard: every path field of the edit tools is read, resolved from the session folder', () => {
  const data = mkdtempSync(join(tmpdir(), 'role-guard-'));
  const env = { CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242' };
  const edit = (toolInput, opts) => decision(undefined, { tool: 'Edit', toolInput, env, ...opts });
  // Only the queue rule refuses these in a session without a role.
  assert.equal(decision(undefined, { tool: 'MultiEdit', toolInput: { file_path: '.cedarloom/questions/project-1.md', edits: [] }, env }), 'deny');
  assert.equal(decision(undefined, { tool: 'NotebookEdit', toolInput: { notebook_path: '.cedarloom/questions/a.ipynb', new_source: 'x' }, env }), 'deny');
  assert.equal(decision(undefined, { tool: 'NotebookEdit', toolInput: { file_path: 'docs/a.ipynb', notebook_path: '.cedarloom/questions/a.ipynb', new_source: 'x' }, env }), 'deny');
  assert.equal(edit({ old_string: 'a', new_string: 'b' }), 'deny');
  assert.equal(edit({ file_path: 7, old_string: 'a', new_string: 'b' }), 'deny');
  assert.equal(edit({ file_path: './questions/project-1.md', old_string: 'a', new_string: 'b' }, { cwd: join(trunk, '.cedarloom') }), 'deny');
  assert.equal(edit({ file_path: join(data, 'x', '..', 'ask', '4242.json'), old_string: 'a', new_string: 'b' }), 'deny');
  // The window files under a plugin data folder named with a trailing / or a /./.
  for (const named of [`${data}/`, `${data}/./`]) {
    assert.equal(decision(undefined, { tool: 'Write', toolInput: { file_path: join(data, 'ask', '4242.json'), content: '{}' }, env: { ...env, CLAUDE_PLUGIN_DATA: named } }), 'deny', named);
  }
});
