import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decision, feature, trunk } from './role-guard-fixture.mjs';

const ROLE_BOTS = ['cleanup-bot'];

test('role guard: the project bot pushes only the branch checked out where git runs', () => {
  for (const role of ['project-bot']) {
    // A build, plan or fix chat switches to its branch in its own clone (bot-builder.md step 1).
    for (const command of ['git switch feat/other', 'git switch -c feat/y refs/remotes/origin/trunk']) assert.equal(decision(command, { role, cwd: feature }), 'none', `${role}: ${command}`);
    for (const command of ['git push origin feat/x', 'git push -u origin HEAD', `git -C ${feature} push origin feat/x`, 'git push origin feat/x && git checkout main', 'git add . && git commit -F msg.txt && git push origin feat/x']) assert.equal(decision(command, { role, cwd: feature }), 'none', `${role}: ${command}`);
    for (const command of ['git push origin feat/other', 'git push origin HEAD:feat/other', 'git push origin feat/x feat/other', 'git push origin feat/other:feat/x']) assert.equal(decision(command, { role, cwd: feature }), 'deny', `${role}: ${command}`);
    // The guard reads the branch before the command runs, so a push after a switch in the same command is refused.
    for (const command of ['git checkout feat/other && git push', 'git switch -c feat/y && git push origin HEAD', 'git branch -M feat/y && git push origin feat/x', 'git rebase origin/trunk trunk && git push', 'git symbolic-ref HEAD refs/heads/feat/other && git push', 'git branch --mov feat/y && git push origin HEAD', 'git bisect reset trunk && git push']) assert.equal(decision(command, { role, cwd: feature }), 'deny', `${role}: ${command}`);
    // git's folder is unknown after a later cd, so the checked-out branch cannot be read.
    assert.equal(decision(`git status && cd ${feature} && git push origin feat/x`, { role, cwd: feature }), 'deny', role);
    // Only zsh runs the switch or cd: it keeps the NUL that ends the eval string in bash. The push is the same in every reading.
    for (const command of [
      `zsh -c 'eval $'"'"'\\0; git checkout trunk'"'"'; git push origin feat/x'`,
      String.raw`zsh -c $'eval $\'\\0; git checkout trunk\'; git push origin feat/x'`,
      `zsh -c 'eval $'"'"'\\0; cd /tmp'"'"'; git push origin feat/x'`,
    ]) assert.equal(decision(command, { role, cwd: feature }), 'deny', `${role}: ${command}`);
  }
});

test('role guard: the project bot never force-pushes or deletes its branch', () => {
  const forced = ['git push -f origin feat/x', 'git push -uf origin feat/x', 'git push --force origin feat/x', 'git push --force-with-lease origin feat/x', 'git push --forc origin feat/x', 'git push origin +feat/x', 'git push origin +HEAD:feat/x', 'git push -d origin feat/x', 'git push --delete origin feat/x', 'git push origin :feat/x', 'git push origin `echo main`', 'git push origin `echo +feat/x`', 'git push origin `echo HEAD:main`', 'echo main | xargs git push origin'];
  for (const role of ['project-bot']) for (const command of forced) assert.equal(decision(command, { role, cwd: feature }), 'deny', `${role}: ${command}`);
});

test('role guard: the project bot never pushes to the default branch or a tag and merges only through merge.mjs', () => {
  const role = 'project-bot';
  // From a checkout of the default branch, where no other-branch rule refuses these pushes.
  for (const command of ['git push', 'git push origin HEAD', 'git push origin trunk', 'git push origin HEAD:trunk', 'git push origin feat/x:main', 'git push origin feat/x:refs/heads/master']) assert.equal(decision(command, { role, cwd: trunk }), 'deny', command);
  for (const command of ['git push --tags', 'git push origin --follow-tags', 'git push origin HEAD:refs/tags/v1.0.0', 'git push origin tag v1.0.0']) assert.equal(decision(command, { role, cwd: feature }), 'deny', command);
  const H = '0123456789abcdef0123456789abcdef01234567';
  for (const command of ['gh pr merge 12 --squash', `gh pr merge 12 -R o/r --squash --match-head-commit ${H}`, `gh pr merge 12 -R o/r --squash --match-head-commit ${H} --subject "$(cat subject.txt)" --body-file body.md`, 'gh pr merge 12 --disable-auto']) {
    assert.equal(decision(command, { role, cwd: feature }), 'deny', command);
  }
  // A pull request without a state file gets one, then merge.mjs lands it; the script runs gh as a child process no hook reads.
  // Its worker launch line unsets the role.
  for (const command of ['node /skills/coordinate/state.mjs rebuild /bot/state o/r#12 /bot/state/fields-12.json', 'node /skills/coordinate/merge.mjs /bot/state/pr-o+r+12.json --run run-1', "env -u CEDARLOOM_ROLE CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false '/usr/local/bin/claude' --permission-mode auto"]) {
    assert.equal(decision(command, { role, cwd: feature }), 'none', command);
  }
});

test('role guard: the project bot refuses git in a line that runs text as commands and a git subcommand that is no plain word', () => {
  const hidden = [
    "sh -c 'git push origin `echo main`'",
    "eval 'git push origin `echo main`'",
    "bash -lc 'git push origin `echo main`'",
    "env sh -c 'git push origin `echo main`'",
    "echo 'git push origin `echo main`' | sh",
    "# don't stop\ngit push origin `echo main`",
    "cat <<EOF\ndon't stop\nEOF\ngit push origin `echo main`",
    'git `echo push` origin main',
    'git $(echo push) origin main',
    'p=push; git $p origin main',
    'git pu?h origin main',
    'echo push origin main | xargs git',
    "echo main | xargs -I feat/x sh -c 'git push origin feat/x'",
    'echo main | caffeinate xargs git push origin',
    'caffeinate xargs -a refs.txt git push origin',
    'echo main | parallel git push origin',
    "printf '%s push origin main\\n' git | tcsh",
    "fish -c 'git push origin (echo main)'",
    "git log --format='%s' | caffeinate sh",
    "git log --format='%s' |& caffeinate sh",
    "git log --format='%s' | (caffeinate sh)",
    "git log -1 --format='%x67it push origin main' | sort -S 1b --compress-program=sh",
    "git log -1 --format='%x67it push origin main' | sort -S 1b --co=sh",
    "git log -1 --format='%x67it push origin main' | rg --pre sh x /dev/stdin",
    "git log -1 --format='%x67it push origin main' | env -SRIPGREP_CONFIG_PATH=pre.cfg rg x /dev/stdin",
  ];
  for (const command of hidden) assert.equal(decision(command, { role: 'project-bot', cwd: feature }), 'deny', command);
});

test('role guard: the cleanup bot runs only gh commands that read', () => {
  const writes = [
    'gh pr comment 12 --body-file c.md',
    'gh pr review 12 --approve',
    'gh pr create --title x --body-file b.md',
    'gh pr edit 12 --add-label x',
    'gh issue close 3',
    'gh label create x',
    'gh api repos/o/r/issues/3/comments -f body=x',
    'gh api -X POST repos/o/r/pulls --input pr.json',
    `gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: "T_1"}) { clientMutationId } }'`,
    // gh after a program the guard does not read as a wrapper: only the text of the mutation is seen.
    `parallel gh api graphql -f query='mutation { addComment(input: {subjectId: "I_1", body: "x"}) { clientMutationId } }' ::: 1`,
    'xargs -n1 gh pr comment --body-file c.md',
    "xargs -I '{}' gh pr comment '{}' --body-file c.md",
    'sudo -u bot gh pr comment 12 --body-file c.md',
    'xargs --eof env -u GH_DEBUG gh pr comment 12 --body-file c.md',
    'timeout -s KILL 10 gh pr comment 12 --body-file c.md',
    'FOO=1 gh pr comment 12 --body-file c.md',
    'for n in 1 2; do gh pr comment $n --body-file c.md; done',
    'if true; then gh pr create --title x --body-file b.md; fi',
    'gh pr --subject view merge 12 --squash',
    'eval gh pr comment 12 --body-file c.md',
    'noglob gh pr comment 12 --body-file c.md',
    'gtimeout 10 gh pr comment 12 --body-file c.md',
    'env -P /usr/bin gh pr comment 12 --body-file c.md',
    'xargs -J % gh pr comment % --body-file c.md',
  ];
  // A PowerShell assignment takes the output of the command after it, and a script block runs its commands.
  const powershell = [
    '$r = gh pr comment 12 --body-file c.md',
    '$r=gh issue close 3',
    '$a = $b = gh pr comment 12 --body-file c.md',
    '[string]$r += gh issue close 3',
    '1..2 | ForEach-Object { gh pr comment $_ --body-file c.md }',
    '1..2 | ForEach-Object -Begin { $n = 0 } -Process { gh pr comment $_ --body-file c.md }',
    'Get-Content list.txt | %{gh issue close $_}',
    'Get-Content list.txt | Where-Object { gh pr comment $_ --body-file c.md }',
    'try { gh pr comment 12 --body-file c.md } catch { }',
    'try { gh pr view 12 } catch [System.Exception] { gh pr comment 12 --body-file c.md }',
    "switch ($x) { 'a' { gh pr comment 12 --body-file c.md } }",
    '. gh pr comment 12 --body-file c.md',
  ];
  const powershellReads = ['$r = gh pr view 12 --json title', '1..2 | ForEach-Object { gh pr view $_ }', 'gh api repos/{owner}/{repo}/pulls/12', 'gh pr view ${n} --json title'];
  const reads = [
    'gh repo clone o/r /bots/r/clones/r-12-1 --no-upstream -- --filter=blob:none --no-checkout',
    'gh pr view 12 -R o/r --json headRefOid',
    'gh pr diff 12 -R o/r',
    'gh run view 5 -R o/r --log-failed',
    'gh issue view 3 -R o/r',
    'gh api repos/o/r/pulls/12',
    'gh api -X GET search/issues -f q=x',
    // gh as a word in another command's arguments or in quoted text runs nothing.
    'grep -rn gh plugins',
    'git commit -m "use gh to read the token"',
  ];
  for (const role of ROLE_BOTS) {
    for (const command of writes) assert.equal(decision(command, { role }), 'deny', `${role}: ${command}`);
    for (const command of reads) assert.equal(decision(command, { role }), 'none', `${role}: ${command}`);
    for (const command of powershell) assert.equal(decision(command, { role, tool: 'PowerShell' }), 'deny', `${role}: ${command}`);
    for (const command of powershellReads) assert.equal(decision(command, { role, tool: 'PowerShell' }), 'none', `${role}: ${command}`);
  }
});

test('role guard: the cleanup bot reads no issue or pull request comments, reviews or review threads; a person and the project bot do', () => {
  const comments = [
    'gh issue view 3 -R o/r --comments',
    'gh pr view 12 -c',
    'gh pr view 12 -wc',
    'gh pr view 12 --json title,comments',
    'gh issue view 3 --json=comments',
    'gh pr list -R o/r --json number,latestReviews',
    'gh api --paginate repos/o/r/pulls/12/comments?per_page=100',
    'gh api repos/o/r/pulls/12/reviews',
    'gh api repos/o/r/issues/3/timeline',
    `gh api graphql -X GET -f query='query { repository(owner: "o", name: "r") { pullRequest(number: 12) { reviewThreads(first: 100) { nodes { id } } } } }'`,
  ];
  const reads = ['gh issue view 3 -R o/r', 'gh pr view 12 -R o/r --json headRefOid,body', 'gh pr status -c', 'gh api repos/o/r/pulls/12'];
  for (const role of ROLE_BOTS) {
    for (const command of comments) assert.equal(decision(command, { role }), 'deny', `${role}: ${command}`);
    for (const command of reads) assert.equal(decision(command, { role }), 'none', `${role}: ${command}`);
  }
  for (const role of [undefined, 'project-bot']) {
    for (const command of comments) assert.equal(decision(command, { role }), 'none', `${role}: ${command}`);
  }
});

test('role guard: in PowerShell a bot is refused a merge or a write after any assignment and in a script block after any character', () => {
  for (const role of ['project-bot', ...ROLE_BOTS]) {
    for (const command of ['$r =gh pr merge 12 --squash', '${r}=gh pr merge 12 --squash', '[string] $r=gh pr merge 12 --squash']) {
      assert.equal(decision(command, { role, tool: 'PowerShell' }), 'deny', `${role}: ${command}`);
    }
  }
  const writes = [
    '$r =gh issue close 3',
    '${r} = gh pr comment 12 --body-file c.md',
    '[int] $r = gh issue close 3',
    "$h['a b'] = gh issue close 3",
    '$a , $b = gh issue close 3',
    '[int] $r = . gh issue close 3',
    '@{ a = gh issue close 3 }',
    'return gh issue close 3',
    'throw gh issue close 3',
    'exit gh issue close 3',
    'try { gh pr view 12 } catch [System.Exception]{gh pr comment 12 --body-file c.md}',
    '1..2 | ForEach-Object -Process:{ gh pr comment $_ --body-file c.md }',
    "switch ($x) { '*'{gh issue close 3} }",
    "switch ($x) { '@'{gh issue close 3} }",
    '@{a={gh issue close 3}}',
  ];
  for (const command of writes) assert.equal(decision(command, { role: 'cleanup-bot', tool: 'PowerShell' }), 'deny', command);
});

test('role guard: the project bot deletes a head branch of the bot shape, never another', () => {
  assert.equal(decision('gh api -X DELETE repos/o/r/git/refs/heads/feat/37-bot-roles', { role: 'project-bot' }), 'none');
  const others = ['repos/o/r/git/refs/heads/main', 'repos/o/r/git/refs/heads/release', 'repos/o/r/git/refs/tags/v1.0.0', 'repos/o/r/git/refs/heads/feat/37-x%2F..%2Fmain'];
  for (const path of others) assert.equal(decision(`gh api -X DELETE ${path}`, { role: 'project-bot' }), 'deny', path);
  for (const role of [undefined, ...ROLE_BOTS]) assert.equal(decision('gh api -X DELETE repos/o/r/git/refs/heads/feat/37-bot-roles', { role }), 'deny', role);
});

test('role guard: only the project bot runs approve.mjs', () => {
  const H = '0123456789abcdef0123456789abcdef01234567';
  const command = `node /skills/coordinate/approve.mjs o/r 5 ${H} /home/r/clones/r-5-1 /home/r/results/r-5.md`;
  assert.equal(decision(command, { role: 'project-bot' }), 'none');
  for (const role of [undefined, 'cleanup-bot']) {
    for (const text of [command, `cp /skills/coordinate/approve.mjs /tmp/a.mjs`, `node "/skills/coordinate/appr"ove.mjs o/r 5 ${H}`]) assert.equal(decision(text, { role }), 'deny', `${role}: ${text}`);
  }
});

test('role guard: the project bot sets no gh login, no bot posts or edits a review with gh, and a session without a role is asked', () => {
  const role = 'project-bot';
  for (const command of [
    'GH_TOKEN=x gh pr view 1', 'GH_CONFIG_DIR=/home/r/gh gh api repos/o/r/pulls/5', 'env GITHUB_TOKEN=x node build.mjs', 'export gh_config_dir=/home/r/gh',
    'read -r GH_TOKEN < /home/r/gh/token; export GH_TOKEN', 'declare -x GITHUB_TOKEN', 'printf -v GH_ENTERPRISE_TOKEN %s x',
    'set -a; : "${GH_CONFIG_DIR:=/home/r/gh}"; gh api user', 'XDG_CONFIG_HOME=/home/r gh api user',
  ]) assert.equal(decision(command, { role, cwd: feature }), 'deny', command);
  // merge.mjs takes review.reviewer's approval, or its comment with the approval verdict, and any session may hold that login.
  for (const command of [
    'gh api -X PUT repos/o/r/pulls/5/reviews/9 -f body=x', 'gh api --method PUT /repos/o/r/pulls/5/reviews/9 -f "body=CedarLoom review: findings at abc"',
    'gh api -XPATCH https://api.github.com/repos/o/r/pulls/5/reviews/9 -f body=x', 'gh api repos/o/r/pulls/5/reviews/9 --input body.json',
    'gh api --method POST repos/o/r/pulls/5/reviews -f commit_id=abc -f event=APPROVE', 'gh api -X POST /repos/o/r/pulls/5/reviews/9/events -f event=approve',
    'gh api -X POST repos/o/r/pulls/5/reviews -F event=@event.txt', 'gh api -X POST repos/o/r/pulls/5/reviews --input review.json',
    'gh pr review 5 --approve', 'gh pr review 5 -a',
    // On a pull request the reviewer login opened, a comment review with the approval verdict counts as the approval.
    "gh pr review 5 --comment -b 'CedarLoom review: approved at abc'", 'gh pr review 5 --comment --body-file verdict.md',
    'gh api --method POST repos/o/r/pulls/5/reviews -f commit_id=abc -f event=COMMENT -f body=x',
  ]) {
    for (const r of [role, 'cleanup-bot']) assert.equal(decision(command, { role: r, cwd: feature }), 'deny', `${r} ${command}`);
    assert.equal(decision(command, { cwd: feature }), 'ask', command);
  }
  // A review mutation is no thread mutation, and another rule on the line refuses before any prompt.
  for (const command of [
    'gh api graphql -f query="mutation { updatePullRequestReview(input: {pullRequestReviewId: \\"x\\", body: \\"y\\"}) { clientMutationId } }"',
    'gh api graphql -f query="mutation { submitPullRequestReview(input: {pullRequestReviewId: \\"x\\", event: APPROVE}) { clientMutationId } }"',
    'gh pr review 5 --approve; gh pr merge 5', 'gh pr merge 5 && gh pr review 5 --approve',
  ]) for (const r of [role, undefined]) assert.equal(decision(command, { role: r, cwd: feature }), 'deny', `${r} ${command}`);
  for (const command of ['$env:GH_TOKEN = "x"; gh pr view 1', 'Set-Item -Path Env:\\GH_CONFIG_DIR -Value C:\\r\\gh', '[Environment]::SetEnvironmentVariable("GITHUB_TOKEN", "x")']) {
    assert.equal(decision(command, { role, cwd: feature, tool: 'PowerShell' }), 'deny', command);
  }
  for (const command of [
    'gh pr view 5 --json reviews', 'gh api repos/o/r/pulls/5/reviews/9',
    // A search or a message that only names one of the variables sets no login.
    'grep -rn GITHUB_TOKEN .github/workflows', 'git log --oneline --grep=GH_CONFIG_DIR', 'git commit -m "ci: pass GH_TOKEN to the release job"',
  ]) assert.equal(decision(command, { role, cwd: feature }), 'none', command);
  assert.equal(decision('GH_TOKEN=x gh pr view 1', { cwd: feature }), 'none');
});

test('role guard: the cleanup bot reads GitHub, never pushes or deletes a branch itself and writes only in its home', () => {
  const role = 'cleanup-bot';
  for (const command of ['gh pr list -R o/r --head feat/37-x --state all --json number,state', 'gh api repos/o/r/pulls/37']) {
    assert.equal(decision(command, { role, cwd: feature }), 'none', command);
  }
  for (const command of [
    'git push origin feat/x', 'git push', 'git push origin --delete feat/x', 'git push origin :feat/x',
    'gh api -X DELETE repos/o/r/git/refs/heads/feat/37-bot-roles', 'gh api -X DELETE repos/o/r/git/refs/heads/main', 'gh api -X DELETE repos/o/r/git/refs/tags/v1.0.0', 'gh api -X PATCH repos/o/r/git/refs/heads/feat/37-x -f sha=abc',
    'gh api -X POST repos/o/r/issues -f title=x', 'gh api graphql -f query="mutation { deleteRef(input: {}) { clientMutationId } }"',
    'gh pr close 37 -R o/r', 'gh pr comment 37 -R o/r --body x', 'gh issue close 12 -R o/r', 'gh pr merge 37 -R o/r',
  ]) assert.equal(decision(command, { role, cwd: feature }), 'deny', command);
  const home = mkdtempSync(join(tmpdir(), 'role-guard-home-'));
  const elsewhere = mkdtempSync(join(tmpdir(), 'role-guard-elsewhere-'));
  try {
    mkdirSync(join(home, 'state'));
    symlinkSync(elsewhere, join(home, 'out'));
    const write = (file_path, env = { CLAUDE_PROJECT_DIR: home }) => decision(undefined, { role, cwd: home, env, tool: 'Write', toolInput: { file_path, content: 'x' } });
    assert.equal(write(join(home, 'state', 'batch.json')), 'none');
    assert.equal(write('report.md'), 'none');
    for (const path of [join(elsewhere, 'x.md'), join(home, 'out', 'x.md'), '../x.md']) assert.equal(write(path), 'deny', path);
    assert.equal(write(join(home, 'report.md'), {}), 'deny');
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(elsewhere, { recursive: true, force: true });
  }
});
