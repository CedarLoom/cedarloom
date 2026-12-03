import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/dispatch-guard/dispatch-guard.mjs', import.meta.url));

const run = (input, env) => spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env });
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

// The commands as written: String.raw keeps the backslashes of the shell's escapes.
const raw = String.raw;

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

test('dispatch guard: input it cannot read exits 2, which blocks the call', () => {
  for (const input of ['', 'not json', 'null', JSON.stringify({ tool_name: 'Bash', tool_input: { command: ['orca'] } })]) {
    const r = run(input);
    assert.equal(r.status, 2, input);
    assert.equal(r.stdout, '', input);
  }
});

const SHA = 'a'.repeat(40);
const CWD = '/home/user/proj';
const CLONE = '.cedarloom/runs/r1/clones/app-12-1';
// The reason of a refusal, or none; the hook runs as Claude Code starts it.
const reason = (tool_input, tool = 'Bash', cwd = CWD, env = undefined) => {
  const r = run(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input, tool_use_id: 'toolu_01', cwd }), env);
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout === '') return 'none';
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, 'deny');
  return out.permissionDecisionReason;
};
const refused = (rule, commands, tool = 'Bash', cwd = CWD, env = undefined) => {
  for (const command of commands) assert.match(reason({ command }, tool, cwd, env), new RegExp(`\\b${rule}: `), command);
};
const passed = (commands, tool = 'Bash', cwd = CWD, env = undefined) => {
  for (const command of commands) assert.equal(reason({ command }, tool, cwd, env), 'none', command);
};

test('bypass-flag: a flag that bypasses or skips permission prompts is refused in each spelling', () => {
  refused('bypass-flag', [
    'claude --dangerously-skip-permissions',
    '"/usr/local/bin/claude" --allow-dangerously-skip-permissions -p x',
    'claude --permission-mode=bypassPermissions',
    'claude --permission-mode "bypass"Permissions',
    'command claude --dang',
    'env FOO=1 codex --yolo',
    'codex -a never exec x',
    'codex --ask-for-approval=never',
    'codex --sandbox danger-full-access',
    `codex -c 'approval_policy="never"'`,
    `claude --settings '{"permissions":{"defaultMode":"bypassPermissions"}}'`,
    '(claude --dangerously-skip-permissions)',
    "bash -c 'claude --dangerously-skip-permissions'",
    'claude \\\n  --dangerously-skip-permissions',
    'claude $FLAGS',
    'claude "$(cat flags)"',
    'orca terminal create --command "env -u CEDARLOOM_ROLE claude --dangerously-skip-permissions" --json',
    'npx @openai/codex -a never',
    'printf x | xargs claude',
  ]);
  refused('bypass-flag', ['claude --dangerously-skip-permissions'], 'PowerShell');
  passed(['claude --permission-mode auto --model opus', 'codex -a on-request', 'rg -n bypassPermissions docs', 'grep -rn "skip permissions" docs', 'jq .permissions.disableBypassPermissionsMode settings.json']);
});

test('launch-env: an Orca launch line the guard cannot read is refused', () => {
  refused('launch-env', [
    'orca terminal create --command "$LAUNCH"',
    'orca terminal create --command "$CLAUDE --permission-mode auto"',
  ]);
  passed([
    "orca terminal create --worktree path:/w --command \"CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '/usr/local/bin/claude' --permission-mode auto\" --json",
    'orca terminal create --command "caffeinate -i claude"',
    "orca terminal create --worktree path:/w --title 12-x --command \"env -u CEDARLOOM_ROLE CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '/usr/local/bin/claude' --autocompact 200k --model 'opus' --effort high --permission-mode auto\" --json",
    'orca terminal create --command "env -u OTHER -uCEDARLOOM_ROLE claude"',
    'orca terminal create --command "env --unset CEDARLOOM_ROLE claude"',
    'orca terminal create --command "npm test"',
  ]);
});

test('worktree-force: a forced worktree removal is refused, through Orca and git', () => {
  refused('worktree-force', [
    'orca worktree rm --worktree path:/w --force --json',
    'orca worktree rm --worktree path:/w --force=true',
    'orca worktree rm --worktree path:/w $EXTRA',
    'git worktree remove --force /w',
    'git worktree remove -f /w',
    'git -C /p worktree remove --forc /w',
    'git worktree remove -ff /w',
    'command git worktree remove --force /w',
    'cd /p && (git worktree remove \\\n --force /w)',
    'git worktree remove $OPTS /w',
    'git worktree $VERB --force /w',
    'echo --force | xargs git worktree remove /w/x',
    'xargs -a /tmp/args git',
    'git $sub /w/x',
    'orca $sub --worktree path:/w/x',
    'xargs -a /tmp/args orca',
    'orca terminal create --command "caffeinate git worktree remove --force /w/x"',
    // An option's value before the verb.
    'orca worktree --worktree path:/w rm --force',
    // git's global options with a separate value.
    'git --namespace x worktree remove --force /w',
    'git --attr-source HEAD worktree remove --force /w',
    'git --config-env user.name=HOME worktree remove --force /w',
  ]);
  passed(['orca worktree rm --worktree path:/w --run-hooks --json', 'git worktree remove /w', 'git -C /p worktree list --porcelain']);
  // An option's value in a variable is no forced removal; away-off refuses the variable.
  assert.doesNotMatch(reason({ command: 'orca worktree rm --worktree "path:$W" --json' }), /worktree-force: /);
});

test('direct-merge: a gh pr merge without the reviewed head pinned, or one the guard cannot read, is refused', () => {
  refused('direct-merge', [
    'gh pr merge 12 -R o/r --squash',
    'gh pr merge 12 --squash --match-head-commit "$HEAD"',
    'gh pr merge 12 --squash --match-head-commit abc123',
    'gh pr merge 12 --squash --match-head-commit=$(git rev-parse HEAD)',
    'gh pr merge 12 --squash --disable-auto=false',
    'grep "$(gh pr merge 12)" notes.md',
    '$(echo gh) pr merge 12',
    'env GH_TOKEN=x gh pr merge 12',
    '(gh pr merge 12)',
    'bash -c "gh pr merge 12"',
    'g""h pr merge 12',
    'gh pr $VERB 12',
    'gh pr merge 12 $OPTS',
    'gh pr merge 12 --squash --body -h',
    `echo --admin | xargs gh pr merge 12 --match-head-commit ${SHA}`,
    'xargs -a /tmp/args gh',
    'xargs gh pr < /tmp/args',
    'caffeinate -i gh pr merge 12 --squash',
    'find /dev/null -maxdepth 0 -exec gh pr merge 12 --squash ;',
    'echo gh pr merge 12 --squash | sh',
    'bash <(echo gh pr merge 12 --squash)',
    'orca terminal create --command "caffeinate gh pr merge 12 --squash"',
  ]);
  refused('direct-merge', ['gh pr merge 12 --squash'], 'PowerShell');
  passed([
    `gh pr merge 12 -R o/r --squash --match-head-commit ${SHA} --subject "$(cat subject.txt)" --body-file body.md`,
    `gh pr merge 12 --match-head-commit=${SHA} --merge`,
    'gh pr merge 12 -R o/r --disable-auto',
    'gh pr merge --help',
    'gh pr view 12 --json state',
    'rg -n "gh pr merge 12" docs',
    'echo "$(git log -1)" | grep merge',
    "gh pr list -R o/r --json number -q '.[].number' | xargs -n1 gh pr view -R o/r",
    "gh pr list -R o/r --json number -q '.[].number' | xargs -I{} gh pr view {} -R o/r",
  ]);
});

test('direct-merge: options with a value, gh api merges and program spellings of other shells are read', () => {
  refused('direct-merge', [
    'gh -R o/r pr merge 12 --squash',
    // A short cluster that ends in a flag with a value takes the next word: here the body, not --help or --disable-auto.
    'gh pr merge 12 -sb -h',
    'gh pr merge 12 -st --help',
    'gh pr merge 12 -sb --disable-auto',
    'gh api -X PUT repos/o/r/pulls/12/merge',
    'gh api repos/o/r/pulls/12/merge -X PUT -f merge_method=squash',
    `gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }'`,
    `gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {pullRequestId: "x"}) { clientMutationId } }'`,
    // zsh hands a program each word up to its first NUL.
    raw`$'gh\0'x pr merge 12 --squash`,
  ]);
  refused('direct-merge', ['gh.cmd pr merge 12 --squash', 'gh.ps1 pr merge 12 --squash', 'gh.bat pr merge 12 --squash', 'if ($true) {gh pr merge 12 --squash}', '$r =gh pr merge 12 --squash'], 'PowerShell');
  passed([
    // -E takes -Ipr as its value, so pr is no replace string.
    'printf 12 | xargs -E -Ipr gh pr view',
    'gh api repos/o/r/pulls/12/files',
  ]);
});

test('no-admin, no-auto and no-delete-branch: gh pr merge refuses each flag, also =-joined and in a short cluster', () => {
  const pinned = `gh pr merge 12 --squash --match-head-commit ${SHA}`;
  refused('no-admin', [`${pinned} --admin`, `${pinned} --admin=true`, `command ${pinned} \\\n --admin`]);
  refused('no-auto', [`${pinned} --auto`, `gh pr merge --auto=true 12 --match-head-commit ${SHA}`]);
  refused('no-delete-branch', [`${pinned} --delete-branch`, `${pinned} -d`, `gh pr merge 12 -sd --match-head-commit ${SHA}`]);
  passed([pinned, `${pinned} --body "--admin --auto"`, `${pinned} -t "-d"`, `${pinned} -sbd`]);
});

test('unreadable-program: a command whose program is a variable or command substitution is refused', () => {
  refused('unreadable-program', ['$RUN', 'GH=gh; $GH pr merge 12 --squash', '"$ORCA" terminal create --command claude', '"$(which gh)" pr view 12', "env -S'gh pr merge 1 --squash'", "env --split-string='gh pr merge 1 --squash'", 'env --s -C/tmp git checkout main', 'env -iS -C/tmp git checkout main', "env -S '-C/tmp git checkout main'",'xargs env < /tmp/agents', 'xargs -IRUNNER env RUNNER -a never < /tmp/agents', 'printf codex | xargs -0I{} {} -a never'], 'Bash');
  refused('unreadable-program', ['& $gh pr merge 12'], 'PowerShell');
  passed(['$r = gh pr view 12'], 'PowerShell');
  passed(['echo "$(date)"', 'head=$(git rev-parse HEAD)', 'echo $((1 + 2))', 'env LC_ALL=C sort -S50% /tmp/list', 'wc -l /tmp/list | xargs']);
});

test('update-branch-rebase: gh pr update-branch with --rebase, or an option the guard cannot read, is refused', () => {
  refused('update-branch-rebase', ['gh pr update-branch 12 -R o/r --rebase', 'gh pr update-branch 12 --rebase=true', 'gh pr update-branch 12 $OPT', "sh -c 'gh pr update-branch 12 --rebase'"]);
  passed(['gh pr update-branch 12 -R o/r']);
});

test('clone-checkout: checkout, switch, restore and worktree in a scratch clone, or in a folder the guard cannot read, are refused', () => {
  refused('clone-checkout', [
    `git -C ${CLONE} checkout main`,
    `cd ${CLONE} && git switch main`,
    `git --no-pager -C ${CWD}/${CLONE} restore .`,
    `git -C ${CLONE} worktree add ../w`,
    `(cd ${CLONE}; git checkout main)`,
    `git -C ${CLONE} -c alias.co=checkout co main`,
    `git -C '${CLONE}' "check"out main`,
    'git -C "$CLONE" checkout main',
    'cd - && git checkout main',
    'git --git-dir=x checkout main',
    `git --attr-source HEAD -C ${CLONE} checkout main`,
    `git --config-env user.name=HOME -C ${CLONE} checkout main`,
    `cd -- ${CLONE} && git checkout main`,
    `env -C ${CLONE} git checkout main`,
    `env --chdir=${CLONE} git checkout main`,
    `sudo -D ${CLONE} git checkout main`,
    `env -C${CLONE} git checkout main`,
    // getopt reads a folder letter at the end of a flag cluster and any unique prefix of --chdir.
    `env -iC${CLONE} git checkout main`,
    `sudo -nD${CLONE} git checkout main`,
    `env --chd=${CLONE} git checkout main`,
    // A folder ending in /. is a folder, not PowerShell's dot-source wrapper.
    `env -C${CLONE}/. git checkout main`,
    `sudo -D${CLONE}/. git checkout main`,
    `env --chdir=${CLONE}/. git checkout main`,
    `env -C${CLONE}/. -u git git checkout main`,
    `sudo -D${CLONE}/. -u git git checkout main`,
    `env --chdir=${CLONE}/. -u git git checkout main`,
    // env -C changes each folder the command may run in.
    'cd .cedarloom/runs/r1 && env -C clones/app-12-1 FOO=1 git checkout main',
    'git -C .cedarloom/runs/r1/CLONES/app-12-1 checkout main',
    'git -C .CedarLoom/Runs/r1/clones/app-12-1 checkout main',
    'git -C ~other/clones/app-12-1 checkout main',
    'popd +1; git checkout main',
    // zsh hands a builtin such as cd the word without its NUL.
    raw`cd $'.cedarloom/runs/r1/clo\0nes/app-12-1' && git checkout main`,
  ]);
  refused('clone-checkout', [`Set-Location ${CLONE}; git checkout main`, `sl ${CLONE}; git checkout main`, `Push-Location ${CLONE}; git checkout main`, 'Pop-Location -StackName s; git checkout main'], 'PowerShell');
  // A folder change that fails leaves the next command in the clone.
  refused('clone-checkout', ['git checkout main', 'cd /tmp/gone; git checkout main', 'env -u -C/tmp git checkout main', 'env -iu -C/tmp git checkout main', 'env --uns -C/tmp git checkout main', 'env --argv0 -C/tmp git checkout main', 'env --a -C/tmp git checkout main', 'sudo --login-class -D/tmp git checkout main', 'env -C /tmp -C . git checkout main'], 'Bash', `${CWD}/${CLONE}`);
  // Past 64 folders the folder counts as unread: 30 changes would otherwise make 2^30 of them.
  const changes = Array.from({ length: 30 }, (_, k) => `cd d${k}`).join('; ');
  // From the temp folder: each path lookup under /home goes through the automounter on macOS.
  refused('clone-checkout', [`${changes}; git checkout main`], 'Bash', tmpdir());
  passed([`${changes}; git status`], 'Bash', tmpdir());
  // A bot home holds .cedarloom/runs/ and its clones beside it.
  const home = mkdtempSync(join(tmpdir(), 'bot-'));
  mkdirSync(join(home, '.cedarloom', 'runs'), { recursive: true });
  try {
    refused('clone-checkout', ['git -C clones/app-12-1 checkout main', 'git -C clones/trial-app-12-1 checkout main'], 'Bash', home);
    // A build, plan or fix chat's own clone lies in checkouts/ (bot-builder.md step 1) and switches to its branch there.
    passed(['git -C checkouts/app-12-1 switch feat/12-x', 'git -C checkouts/app-12-1 switch -c feat/12-x refs/remotes/origin/main'], 'Bash', home);
    // The shell expands ~ to the home folder.
    refused('clone-checkout', ['git -C ~/clones/app-12-1 checkout main', 'cd ~/clones/app-12-1 && git checkout main'], 'Bash', CWD, { ...process.env, HOME: home });
    passed(['git -C ~/proj checkout main'], 'Bash', CWD, { ...process.env, HOME: home });
    // A link to a clone is the clone.
    mkdirSync(join(home, CLONE), { recursive: true });
    symlinkSync(join(home, CLONE), join(home, 'link'));
    refused('clone-checkout', ['git -C link checkout main'], 'Bash', home);
  } finally {
    rmSync(home, { recursive: true });
  }
  passed([
    `git -C .cedarloom/runs/r1/checkouts/app-12-2 checkout --force --detach ${SHA}`,
    `git -C ${CLONE} diff --no-ext-diff --no-textconv a..b`,
    'git switch -c feat/12-x',
    `git -C ${CLONE} rev-parse --git-dir`,
  ]);
  passed(['git checkout main'], 'Bash', '/home/user/clones/app');
});

test('dispatch guard: the value of a body, title, message, spec or prompt option of orca, gh or git is text, on a line that runs text too', () => {
  passed([
    "orca orchestration send --to dispatch:d1 --body 'Fix `x`, then merge it and switch back' --json",
    "orca orchestration worker-start --spec 'Restore the file with `git restore`, then merge' --terminal t1",
    "gh pr comment 12 --body 'Run `gh pr update-branch 12`, then merge'",
    "git commit -m 'fix: switch to `git restore` before the merge'",
    "cd repo && gh pr comment 12 --body 'Run `gh pr update-branch 12`, then merge'",
    "gh pr comment 12 --body '--status=example; gh pr merge 12'",
  ]);
  refused('direct-merge', [
    'orca orchestration send --to dispatch:d1 --body "`gh pr merge 12`"',
    'orca orchestration send --to dispatch:d1 --body "$(gh pr merge 12)"',
    `eval orca orchestration send --body "'x'; gh pr merge 12"`,
    `ssh host orca orchestration send --body "'x'; gh pr merge 12"`,
    "printf '%s\\n' --body 'gh pr merge 12' | sh",
    "x --body #'\ngh pr merge 12\n'",
    // A text option of another program, or a line where another program or a re-expansion could run the value.
    "echo --body 'gh pr merge 12' | cut -c8- | fish",
    "python3 -c 'import os,sys;os.system(sys.argv[2])' --body 'gh pr merge 12'",
    "find . -maxdepth 0 -exec sh -c \"$1\" x --body 'gh pr merge 12' \\;",
    "x=$(echo --body 'gh pr merge 12'); ${x#--body }",
    "orca orchestration send --body 'gh pr merge 12' --subject \"${x@P}\"",
    "orca orchestration send --body 'gh pr merge 12' | node x.js",
  ]);
});

test('dispatch guard: the query field of gh api graphql is GraphQL, not commands, while a merge mutation in it stays refused', () => {
  // The thread list and resolve of review.md.
  passed([
    "gh api graphql -f query='query($owner: String!, $name: String!, $n: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviewThreads(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor } nodes { id isResolved path line comments(first: 1) { nodes { author { login } } } } } } } }' -f owner=o -f name=r -F n=5 --paginate",
    "gh api graphql -f query='mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { thread { isResolved } } }' -f id=PRRT_1",
  ]);
  refused('direct-merge', [
    "gh api graphql -f query='mutation($id: ID!) { mergePullRequest(input: {pullRequestId: $id}) { clientMutationId } }' -f id=PR_1",
    'gh api graphql -f query="$(gh pr merge 12)"',
  ]);
});

test('direct-merge: a gh pr merge word or verb that a brace or a pattern turns into another one is refused', () => {
  const H = '0123456789abcdef0123456789abcdef01234567';
  refused('direct-merge', [`gh pr merge 12 --match-head-commit ${H} {--auto,--squash}`, `gh pr merge 12 --match-head-commit ${H} {--admin,--squash}`, `gh pr merge 12 --match-head-commit ${H} --[a]uto`, `gh pr merge 12 --match-head-commit ${H} --aut?`, `gh pr {merge,} 12 --match-head-commit ${H} --auto`]);
});

test('orca-app: an orca computer command aimed at Orca\'s own app, or at an app the guard cannot name, is refused', () => {
  refused('orca-app', [
    'orca computer click --app Orca --element-index 4 --json',
    'orca computer click --app=com.stablyai.orca --x 10 --y 20',
    '/Applications/Orca.app/Contents/Resources/bin/orca computer type-text --app " orca " --text "Land it"',
    'orca computer get-app-state --app pid:2349 --json',
    'orca computer click --app "$APP" --element-index 4',
    'orca --environment local computer click --app Orca --element-index 4',
    'orca --worktree active computer click --app Orca --element-index 4',
    'orca --session s1 computer type-text --app Orca --text "Land it"',
    'orca computer click --app Orca.app --element-index 4',
    'orca computer click --app /Applications/Orca.app --element-index 4',
    'orca computer click --app /Applications/Orca.app/ --element-index 4',
    'orca computer click --app Orca.exe --element-index 4',
  ]);
  passed([
    'orca computer click --app Finder --element-index 4 --json',
    'orca computer list-apps --json',
    'orca bot item show 7 --json',
  ]);
});

test('item-store: a command that names Orca\'s item store is refused, however it is quoted', () => {
  refused('item-store', [
    "sqlite3 '/Users/me/Library/Application Support/orca/bot-items.sqlite' 'select 1'",
    'cp "$HOME/Library/Application Support/orca/bot-items.sqlite" /tmp/x',
    'cat bot-items".sqlite"',
  ]);
  passed(['sqlite3 /tmp/notes.sqlite "select 1"']);
});
