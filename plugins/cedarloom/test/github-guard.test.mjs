import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/github-guard/github-guard.mts', import.meta.url));

// The hook's answer to one hook input: the deny reason, or null when it lets the call through.
const decide = (input) => {
  const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : null;
};
const guard = (command, tool = 'Bash') => decide(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } }));

test('github guard: each category refuses its command and names it', () => {
  assert.match(guard('gh pr merge 12 --squash'), /refused a merge outside the merge path: `gh pr merge 12 --squash`/);
  assert.match(guard('gh release create v1.2.0'), /^CedarLoom GitHub guard refused a release: `gh release create v1\.2\.0`/);
  assert.match(guard('gh api -X PUT repos/o/r/branches/main/protection'), /refused a GitHub admin operation/);
  assert.match(guard('gh auth token', 'PowerShell'), /refused a command that prints or changes the gh token/);
  for (const command of ['gh auth status --show-token=true', 'gh auth status -t=1']) assert.match(guard(command), /prints or changes the gh token/, command);
});

test('github guard: lets every call through while the machine config turns the feature guard off', () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { guard: false } }));
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr merge 12 --squash' } });
  const r = spawnSync(process.execPath, [HOOK], { input, env: { ...process.env, XDG_CONFIG_HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('github guard: gh api is judged by method and endpoint', () => {
  assert.match(guard('gh api repos/o/r/pulls/12/merge -X PUT'), /refused a merge/);
  assert.match(guard('gh api repos/{owner}/{repo}/actions/workflows/ci.yml/dispatches -f ref=main'), /refused a release/);
  assert.match(guard('gh api --method=PATCH /repos/o/r -f visibility=public'), /refused a GitHub admin operation/);
  assert.match(guard("gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'"), /refused a merge/);
});

test('github guard: a call behind a wrapper, an inner shell or a pipe is refused', () => {
  assert.match(guard("cd /w && sh -c 'gh pr merge 12'"), /refused a merge/);
  assert.match(guard('GH_PAGER= env -u X /usr/local/bin/gh secret set TOKEN'), /refused a GitHub admin operation/);
  assert.match(guard('echo 12 | xargs -n 1 gh pr merge', 'Monitor'), /refused a merge/);
  assert.match(guard('for n in 12; do gh pr merge $n; done'), /refused a merge/);
  assert.match(guard('echo "$(gh release delete v1 --yes)"'), /refused a release/);
  assert.match(guard("gh release create v1 --notes-file - <<'EOF'\nIt's the first release\nEOF"), /refused a release/);
});

test('github guard: ordinary gh calls pass', () => {
  for (const command of [
    'gh pr view 12 --json title',
    'gh api repos/o/r/pulls/12',
    'gh api repos/o/r/pulls/12/reviews -f event=COMMENT -f body=ok',
    'gh release view v1.2.0',
    'gh auth status',
    'gh auth status --show-token=false',
    'gh secret list',
    'git commit -m "gh pr merge is the owner\'s"',
  ]) assert.equal(guard(command), null, command);
});

test('github guard: a help call passes, a help word gh does not read as help is refused', () => {
  for (const command of ['gh auth login --help', 'gh pr merge 12 -h', 'gh api -X PUT repos/o/r/pulls/12/merge --help']) assert.equal(guard(command), null, command);
  for (const command of [
    'gh pr merge 12 --body "-h"',
    'gh auth token -h github.com',
    'gh pr merge 12 --help --help=false',
    'gh pr merge 12 > --help',
    'gh pr merge 12 --body > /dev/null --help',
    "gh pr merge '>' --body --help --squash",
    'gh pr merge 12 -- -h',
    'gh pr merge 12 >out\r--help',
  ]) assert.ok(guard(command), command);
});

test('github guard: an option value or a redirection before the subcommand hides no refused call', () => {
  for (const command of [
    'gh auth -h example.org token',
    'gh -h example.org auth token',
    'gh > x api -X DELETE repos/o/r',
    'gh -X DELETE api repos/o/r',
    'gh pr --body x merge 12',
  ]) assert.ok(guard(command), command);
});

test('github guard: a redirection in any shell form hides no refused call', () => {
  for (const command of [
    'gh 2>&1 pr merge 12',
    '2>&1 gh pr merge 12',
    'gh &>x pr merge 12',
    'gh >| x pr merge 12',
    'gh pr merge>x 12',
    'gh api>x -X DELETE repos/o/r',
    'gh {x}>/dev/null pr merge 12',
    "gh -X '>' api -X DELETE repos/o/r",
    "gh api --jq '5'>x -X DELETE repos/o/r",
    'gh api --jq \\5>x -X DELETE repos/o/r',
    "sh -c 'gh api --jq {x}>/dev/null -X DELETE repos/o/r'",
    "sh -c 'gh pr view 1 &>x gh pr merge 12'",
    "gh 2>'&' pr merge 12",
    'gh <<- EOF pr merge 12',
    "true >''| gh pr merge 12",
    "gh <<<'' pr merge 12",
    "gh <<-'' pr merge 12\n",
    'gh <<<- pr merge 12',
    'gh api --jq 12>x -X DELETE repos/o/r',
    'gh api --jq {x}>/dev/null &>/dev/null -X DELETE repos/o/r',
    'gh pr merge 12 >! --help',
    'gh api &>/dev/null --jq 12<>! -X DELETE repos/o/r',
  ]) assert.ok(guard(command), command);
  assert.equal(guard('gh pr view 12 >out.json 2>&1'), null);
});

test('github guard: gh release new is refused like gh release create', () => {
  assert.match(guard('gh release new v1'), /refused a release/);
});

test('github guard: it fails open on input it cannot read', () => {
  assert.equal(decide('not json'), null);
});
