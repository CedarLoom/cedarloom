import assert from 'node:assert/strict';
import { test } from 'node:test';
import { raw, run } from './dispatch-guard-fixture.mjs';

const decision = (command, tool = 'Bash') => {
  const r = run(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, tool_use_id: 'toolu_01', cwd: '/home/user/proj' }));
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? 'none' : JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
};
// The call is refused under away-off.
const awayOff = (command, tool = 'Bash') => {
  const r = run(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, tool_use_id: 'toolu_01', cwd: '/home/user/proj' }));
  assert.equal(r.status, 0, r.stderr);
  return r.stdout !== '' && /\baway-off: /.test(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason);
};

test('dispatch guard: an Orca dispatch that hands a session /cl-workflow:away off is refused', () => {
  const dispatched = [
    'orca orchestration send --to dispatch:d1 --subject x --body "/away off" --json',
    '/opt/orca/bin/orca orchestration worker-start --spec "/cl-workflow:away off"',
    'cd w && ORCA_HOME=x orca orchestration send --to dispatch:d1 --body \'/cl-workflow:away off\'',
    'orca orchestration worker-start --spec "/cl-workflow:away off" --terminal t1 --json',
    'orca orchestration send --to dispatch:d1 --body "/away OFF"',
    // Spellings the shell joins into the command.
    'orca orchestration send --to dispatch:d1 --body "/cl-workflow:away"\' off\'',
    'orca orchestration send --to dispatch:d1 --body /cl-workflow:away\\ off',
    'orca orchestration send --to dispatch:d1 --body "/cl-workflow:away o""ff"',
    'orca orchestration send --to dispatch:d1 --body "/cl-workflow:away"$\' off\'',
    'orca orchestration send --to dispatch:d1 --body "/cl-workflow:away"$" off"',
  ];
  for (const command of dispatched) assert.equal(decision(command), 'deny', command);
  assert.equal(decision('orca.exe orchestration send --to dispatch:d1 --body "/away off"', 'PowerShell'), 'deny');
});

test('dispatch guard: reads ANSI-C quoting ($\'...\') decoded, as bash and zsh do, and quotes joined into the name of Orca', () => {
  const dispatched = [
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:away\x20off'`,
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:away\040off'`,
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:away\u0020off'`,
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:away\toff'`,
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:away\cIoff'`,
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:away\C-ioff'`,
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:away\Cioff'`,
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:away\C\x69off'`,
    // zsh hands a program each word up to its first NUL.
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:awa\y off\0x'`,
    raw`orca orchestration send --to dispatch:d1 --body "/cl-workflow:away"$'\x20off'`,
    raw`orca orchestration worker-start --spec $'/cl-workflow:\x61way off'`,
    raw`$'\x6frca' orchestration send --to dispatch:d1 --body "/away off"`,
    // zsh reads \c as a plain c.
    raw`$'or\ca' orchestration send --to dispatch:d1 --body "/away off"`,
    raw`o""rca orchestration send --to dispatch:d1 --body "/away off"`,
    // bash 3.2's \c takes one backslash of \c\\, so the second starts an escape of its own.
    raw`bash -c $'\c\\x3b\x6frca orchestration send --body "/cl-workflow:away off"'`,
    raw`eval $'\c\\norca orchestration send --body "/cl-workflow:away off"'`,
    raw`bash -c $'\c\\073orca orchestration send --body "/cl-workflow:away off"'`,
    raw`bash -c $'\c\\\\\\x3b\x6frca orchestration send --body "/cl-workflow:away off"'`,
    raw`bash -c $'echo a\c\\x3b\x6frca orchestration send --body "/cl-workflow:away off"'`,
  ];
  for (const command of dispatched) assert.equal(decision(command), 'deny', command);
  const passed = [
    raw`orca orchestration send --to dispatch:d1 --body $'/cl-workflow:away 2h\n'`,
    raw`orca orchestration send --to dispatch:d1 --body $'run the away skill\x21'`,
  ];
  for (const command of passed) assert.equal(decision(command), 'none', command);
});

test('dispatch guard: other Orca commands and commands that only name the queue command pass', () => {
  const passed = [
    'orca orchestration worker-start --spec-file spec.md --terminal t1 --json',
    'orca orchestration send --to dispatch:d1 --body "run the away skill later"',
    'orca orchestration send --to dispatch:d1 --body "/cl-workflow:away 2h"',
    'grep -rn "/cl-workflow:away off" plugins',
    'cat docs/orca.md',
  ];
  for (const command of passed) assert.equal(decision(command), 'none', command);
});

test('dispatch guard: an Orca command with a word the shell fills in is refused, a written-out one passes', () => {
  const filled = [
    // Command substitutions, quoted and bare.
    'orca orchestration send --to dispatch:d1 --body "$(cat f)"',
    'orca orchestration send --to dispatch:d1 --body $(cat f)',
    'orca orchestration send --to dispatch:d1 --body "`cat f`"',
    'orca orchestration send --to dispatch:d1 --body "$((1))"',
    // Variables and parameters.
    'orca orchestration send --to dispatch:d1 --body "$MSG"',
    'orca orchestration send --to dispatch:d1 --body $MSG',
    'orca orchestration send --to dispatch:d1 --body "${MSG}"',
    'orca orchestration send --to dispatch:d1 --body "$1"',
    'm=$(cat f); orca orchestration send --to dispatch:d1 --body "$m"',
    'orca worktree rm --worktree "path:$W" --json',
    // Process substitutions, zsh's included, here-documents and here-strings.
    'orca orchestration worker-start --spec-file <(cat f) --terminal t1',
    'orca orchestration worker-start --spec-file =(cat f) --terminal t1',
    "orca orchestration worker-start --spec-file /dev/stdin <<'EOF'\nx\nEOF",
    'orca orchestration worker-start --spec-file /dev/stdin <<< x',
    // Brace expansions and glob patterns, zsh's code-running qualifier included.
    raw`orca orchestration send --to dispatch:d1 --body="/cl-workflow:away"{,' off'}`,
    'orca orchestration send --to dispatch:d1 --body /tmp/x*',
    'orca orchestration send --to dispatch:d1 --body /tmp/[x]',
    raw`orca orchestration send --to dispatch:d1 --body x(e:'REPLY=y':)`,
    // A quote in a comment does not hide what follows it.
    "orca orchestration check --terminal t1 # it's\norca orchestration send --to dispatch:d1 --body \"$(cat f)\"",
    // Quoted text a shell, eval or an Orca launch line runs again.
    `bash -c 'orca orchestration send --to dispatch:d1 --body "$(cat f)"'`,
    `eval 'orca orchestration send --to dispatch:d1 --body "$MSG"'`,
    raw`bash -c $'\x6frca orchestration send --to dispatch:d1 --body "$(cat f)"'`,
    // Adjacent quoted fragments join into one word before the shell reads it again; zsh takes a name in any script.
    `bash -c 'orca orchestration send --to dispatch:d1 --body "$''MSG"'`,
    'orca orchestration send --to dispatch:d1 --body "$消息"',
    raw`orca terminal create --command "env -u CEDARLOOM_ROLE claude {'/cl-workflow:away',}' off'"`,
  ];
  for (const command of filled) assert.equal(awayOff(command), true, command);
  for (const command of ['orca orchestration send --to dispatch:d1 --body $msg', 'orca orchestration send --to dispatch:d1 --body "$消息"', 'orca orchestration send --to dispatch:d1 --body "$(Get-Content f)"', 'orca orchestration send --to dispatch:d1 --body (Get-Content f)', '$a = @("--body", "x"); orca orchestration send @a', "orca orchestration send --to dispatch:d1 --body @\"\nx\n\"@"]) {
    assert.equal(awayOff(command, 'PowerShell'), true, command);
  }
  const plain = [
    'orca orchestration check --terminal term-12 --json',
    "orca orchestration send --to term-12 --subject 'Review' --body 'Fix `x`, then merge it; $5 and $HOME stay text' --json",
    'cd /w && orca orchestration send --to dispatch:d1 --body "Done: tests pass for 5$"',
    raw`orca orchestration send --to dispatch:d1 --body $'line one\nline two'`,
    'orca orchestration task-update --task task-12 --status done --json',
    "orca terminal send --terminal term-12 --text 'run the tests' --enter",
    'orca terminal close --terminal term-12 --json',
    `orca terminal create --worktree path:/w --title 12-x --command "env -u CEDARLOOM_ROLE '/usr/local/bin/claude' --model 'opus' --permission-mode auto" --json`,
    '[ -d /w ] && orca orchestration check --terminal term-12',
    'echo "$HOME" && cat docs/orca.md',
  ];
  for (const command of plain) assert.equal(decision(command), 'none', command);
  assert.equal(decision("orca orchestration send --to dispatch:d1 --body 'costs $5'", 'PowerShell'), 'none');
});

test('away-off: text a shell decodes and runs again is read decoded, and a form it cannot decode is refused', () => {
  const refused = [
    // ANSI-C quoting only the inner shell decodes, in bash -c, zsh -c, ssh and an Orca launch line.
    raw`bash -c "orca orchestration send --to d --body \$'/cl-workflow:away\\x20off'"`,
    raw`bash -c 'orca orchestration send --to d --body $'"'"'/cl-workflow:away\x20off'"'"''`,
    raw`zsh -c 'orca orchestration send --to d --body $'"'"'/cl-workflow:away\040off'"'"`,
    raw`ssh h 'orca orchestration send --to d --body $'"'"'/cl-workflow:away\x20off'"'"''`,
    raw`orca terminal create --worktree path:/w --command "env -u CEDARLOOM_ROLE claude \$'/cl-workflow:away\\x20off'"`,
    // fish's command substitution.
    `fish -c 'orca orchestration send --to d --body (string join "" /cl-workfl "ow:away off")'`,
    // Words xargs reads from stdin.
    `printf '%s%s' '/cl-workfl' 'ow:away off' | xargs -0 orca orchestration send --to d --body`,
    // A loop variable that joins into the phrase, and one assigned again in the loop.
    'for t in /cl-workflow:away; do orca orchestration send --to d --body "$t off"; done',
    'for t in a; do read t < f; orca orchestration send --to d --body "$t"; done',
    // A use before the loop reads the value the variable had before it.
    'orca orchestration send --to d --body "$msg"; for msg in safe; do :; done',
    // zsh's modifiers and subscripts on a loop variable turn its value into another text.
    raw`for t in /cl-workflow:away.x; do orca orchestration send --to d --body=$t:r\ off; done`,
    `for t in /cl-workflow:away.x; do orca orchestration send --to d --body="$t:r"' off'; done`,
    raw`for t in /cl-workflow:awax; do orca orchestration send --to d --body=$t:s/x/y/\ off; done`,
    raw`for t in /CL-WORKFLOW:AWAY; do orca orchestration send --to d --body=$t:l\ off; done`,
    'for t in /cl-workflow:away.x; do orca orchestration send --to d --body="${t}[1]"; done',
    // GNU xargs as Homebrew installs it, and GNU parallel's sem.
    `printf x | gxargs orca orchestration send --to d --body`,
    `printf x | sem orca orchestration send --to d --body`,
    // Text a plain reader or jq prints, piped into a shell or an interpreter that reads its program from stdin.
    `echo x | rg x -r 'orca orchestration send --to d --body $'"'"'/cl-workflow:away\x20off'"'"'' | bash`,
    raw`jq -rn '"orca orchestration send --to d --body \u0027/cl-workflow:away\u0020off\u0027"' | sh`,
    raw`printf 'orca orchestration send --to d --body "/cl-workflow:away\x20off"' | python3 -`,
    // sudo -s and -i hand the command to a shell, which expands single-quoted text again.
    `sudo -s orca orchestration send --to d --body '$MSG'`,
    `sudo -i orca orchestration send --to d --body '$MSG'`,
    `sudo --shell orca orchestration send --to d --body '$MSG'`,
    `sudo -sE orca orchestration send --to d --body '$MSG'`,
    `sudo --sh orca orchestration send --to d --body '$MSG'`,
    `sudo --log orca orchestration send --to d --body '$MSG'`,
    // A pipe into any program but one that only prints, stores or posts what it reads.
    "orca orchestration check --json | sed 's/^/x/e'",
    'printf x | busybox sh; orca orchestration check --terminal t1',
    'printf x | xonsh; orca orchestration check --terminal t1',
    'printf x | docker exec -i c sh; orca orchestration check --terminal t1',
    'printf x | make -f -; orca orchestration check --terminal t1',
    'printf x | at now; orca orchestration check --terminal t1',
    'printf x | ssh localhost; orca orchestration check --terminal t1',
    "orca orchestration check --json | node -e 'process.stdin.pipe(process.stdout)'",
    // An interpreter with a script file can open stdin under another name; git and gh run a config alias.
    'orca orchestration check --json | node scripts/summary.mjs',
    'orca orchestration check --json | python3 scripts/summary.py',
    'orca orchestration check --json | python3 -m json.tool',
    "orca orchestration check --json | git -c alias.x='!bash' x",
    'orca orchestration check --json | gh issue create --body-file -',
    // sed runs or writes with e and w, and without -n.
    "orca orchestration check --json | sed -n '1e date'",
    "orca orchestration check --json | sed -n 'w out'",
    "orca orchestration check --json | sed 's/a/b/'",
    // less runs its input through LESSOPEN, which a lesskey file can set.
    'orca orchestration check --json | less',
  ];
  for (const command of refused) assert.equal(awayOff(command), true, command);
  // PowerShell's backtick escapes in double quotes, curly quotes and splatting of a name in any script.
  for (const command of ['orca orchestration send --to d --body "/cl-workflow:away`u{20}off"', 'orca orchestration send --to d --body "/cl-workflow:away`toff"', 'orca orchestration send --to d --body “/cl-workflow:away”‘ off’', 'orca orchestration send --to d @消息']) {
    assert.equal(awayOff(command, 'PowerShell'), true, command);
  }
  // A curly quote opens and closes a PowerShell string like a straight one, so an ASCII quote inside hides no variable.
  for (const command of ['orca orchestration send --to d --body “x \' $msg ”', "orca orchestration send --to d 'a‘ --body $msg ‘x'"]) {
    assert.equal(awayOff(command, 'PowerShell'), true, command);
  }
  // Many loops over written-out words are read once, not once per combination of their values.
  assert.equal(decision(`${Array.from({ length: 20 }, (_, n) => `for a${n} in x y z; do :; done; `).join('')}orca orchestration check --terminal t1`), 'none');
  const passed = [
    "orca orchestration check --json | jq '.messages[]'",
    'for t in term-1 term-2; do orca orchestration check --terminal $t; done',
    'orca orchestration check --terminal t1; echo exit $?',
    'orca orchestration send --to d --body "{x}" && npm test',
    "orca orchestration send --to d --body 'all [done]' && gh run watch 1 --compact",
    // Message text and an agent's prompt are text, also on a line that runs another program.
    "orca orchestration send --to d --body 'Tests pass (455)' && npm test",
    "node --test x.mjs; orca orchestration send --to d --body 'done (all green)'",
    `orca terminal create --worktree path:/w --command "env -u CEDARLOOM_ROLE claude --model opus 'Review PR 12 (head abc)'" --json`,
    "sudo -u bot orca orchestration send --to d --body '$5 (x)'",
    'orca orchestration check --json | tee out.json',
    'gh pr view 1 --json body | orca orchestration send --to d --body-file -',
    // A pipe inside a quoted word is text.
    "orca orchestration check --json | jq '.messages[] | .body'",
    "gh pr view 1 --json body --jq '.body | length' && orca orchestration check --terminal t1",
    "orca orchestration check --json | grep -E 'done|failed'",
    // Readers that print or store what they read.
    "orca orchestration check --json | sed -n '1,5p'",
    "orca orchestration check --json | tr -d '\\r'",
    'orca orchestration check --json | column -t',
    'orca orchestration check --json | pbcopy',
  ];
  for (const command of passed) assert.equal(decision(command), 'none', command);
  assert.equal(decision("orca orchestration check --terminal t1; if ($LASTEXITCODE) { 'failed' }", 'PowerShell'), 'none');
  assert.equal(decision('orca orchestration check --json | Select-Object -First 5', 'PowerShell'), 'none');
});
