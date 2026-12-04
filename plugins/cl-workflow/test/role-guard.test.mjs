import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { decision, develop, feature, fork, fresh, repo, run, trunk, withRemoteHead } from './role-guard-fixture.mjs';

const DENIED = [
  'gh pr merge 12 --squash',
  'cd repo && gh pr -R owner/repo merge 12',
  'bash -c "gh pr merge 12"',
  'GH_TOKEN=x /opt/homebrew/bin/gh release create v1.0.0',
  '"C:\\Program Files\\GitHub CLI\\gh.exe" pr merge 12',
  'gh api -X PUT repos/owner/repo/pulls/12/merge',
  'gh api \\\n  --method PUT \\\n  -H "Accept: application/vnd.github+json" \\\n  /repos/o/r/pulls/12/merge \\\n  -f merge_method=squash',
  'gh api -iX PUT repos/o/r/pulls/12/merge',
  'gh api -XPUT repos/o/r/pulls/12/merge',
  'gh api -H "Accept: application/vnd.github+json; charset=utf-8" -X PUT repos/o/r/pulls/12/merge',
  'gh api repos/{owner}/{repo}/rulesets -f name=main',
  `gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "PR_1"}) { clientMutationId } }'`,
  `gh api graphql -f query='mutation { mergeBranch(input: {repositoryId: "R_1", base: "main", head: "x"}) { clientMutationId } }'`,
  `gh api graphql -f query='mutation { mergePull'"Request"'(input: {pullRequestId: "PR_1"}) { clientMutationId } }'`,
  `gh api /graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "PR_1"}) { clientMutationId } }'`,
  `gh api https://api.github.com/graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "PR_1"}) { clientMutationId } }'`,
  ...['graphql#x', 'graphql/', 'graphql//', 'GRAPHQL'].map((path) => `gh api '${path}' -f query='mutation { mergePullRequest(input: {pullRequestId: "PR_1"}) { clientMutationId } }'`),
  `gh api graphql -f query='mutation { createCommitOnBranch(input: {branch: {repositoryNameWithOwner: "o/r", branchName: "main"}, message: {headline: "x"}, expectedHeadOid: "1", fileChanges: {additions: [{path: "README.md", contents: "aGk="}]}}) { commit { oid } } }'`,
  "gh api -X PUT 'repos/o/r/pulls/12/%6Derge?x=%zz'",
  'gh api -X PATCH repos/acme/graphql -F archived=true',
  'gh api -X PUT repos/o/r/contents/README.md -f message=x -f content=aGk=',
  'gh api -X PUT repos/o/r/contents/.github/workflows/ci.yml -f message=x -f content=aGk=',
  'gh api --method DELETE repos/o/r/contents/README.md -f message=x -f sha=1',
  'gh api -X POST repos/o/r/merge-upstream -f branch=main',
  'gh api --method DELETE repos/owner/repo/actions/secrets/TOKEN',
  'gh workflow run release.yml',
  'gh api -X POST repos/o/r/actions/workflows/npm.yml/dispatches -f ref=main',
  'gh repo edit --default-branch dev',
  'gh repo sync o/fork --force',
  'gh secret set TOKEN',
  'gh auth status',
  'git push --tags',
  'git push --tag',
  'git push origin --follow-tag',
  'git push origin \\\n  --tags',
  'git push origin v1.2.0',
  'git push origin app-v0.1.0',
  'git push origin setup-v0.1',
  'git push origin v1.2.0-rc.1',
  'git push origin release-candidate',
  'git push origin HEAD:refs/tags/x',
  'git push origin tags/release-candidate',
  'git push origin HEAD:heads/main',
  'git push origin HEAD:main',
  'git push origin feat/x:refs/heads/master',
  'git push origin HEAD:trunk',
  'git push',
  'git push --all origin',
  // The shell fills in the branch, here the default branch trunk checked out.
  'git push origin $(git branch --show-current)',
  'git push -u origin "$(git rev-parse --abbrev-ref HEAD)"',
  'git push origin "$BRANCH"',
  'git push origin HEAD:${BRANCH}',
  'git config user.email a@example.com',
  'git config edit',
  'git config --unse user.email',
  'git config --add user.email a@example.com',
  'git -C ../other config --unset core.hooksPath',
  // A text option's value that holds a substitution the shell runs, or that eval reads again.
  'gh pr comment 12 --body "$(gh pr merge 12)"',
  'gh pr comment 12 --body "`gh pr merge 12`"',
  `eval gh pr comment 12 --body "'x'; gh pr merge 12"`,
  `ssh host gh pr comment 12 --body "'x'; gh pr merge 12"`,
  // A runner of the line could run what a program prints of the value; a comment line could end its quote early.
  "printf '%s\\n' --body 'gh pr merge 12' | sh",
  "x --body #'\ngh pr merge 12\n'",
  // A text option of another program, or a line where another program or a re-expansion could run the value (the review's spellings).
  "echo --body 'gh pr merge 1 --auto' | cut -c8- | fish",
  "echo --body 'gh pr merge 1 --auto' | pwsh -Command -",
  "python3 -c 'import os,sys;os.system(sys.argv[2])' --body 'gh pr merge 1 --auto'",
  "node -e 'x' --body 'gh pr merge 1 --auto'",
  "find . -maxdepth 0 -exec sh -c \"$1\" x --body 'gh pr merge 1 --auto' \\;",
  "x=$(echo --body 'gh pr merge 1 --auto'); ${x#--body }",
  "x=$(echo --body '$(gh pr merge 1 --auto)'); echo \"${x@P}\"",
  "printf %s --body 'gh pr merge 1 --auto' > x.sh && chmod +x x.sh && ./x.sh",
  "gh pr comment 1 --body 'gh pr merge 1' -R \"${x@P}\"",
  "gh pr comment 1 --body 'gh pr merge 1' | python3 x.py",
  'git -c core.hooksPath=/dev/null commit -m x',
  // Text the shell fills in and runs as commands, which the guard cannot read.
  'x="gh pr merge 12 --squash"; bash -c "$x"',
  'x="gh pr merge 12 --squash"; eval "$x"',
  'x="git push --tags"; sh -c "$x"',
  'x="git push origin trunk"; zsh -c "$x"',
  'x="git push origin HEAD:trunk"; env -S "$x"',
  'x="git push origin HEAD:trunk"; env --split-string="$x"',
  'x="git push origin HEAD:trunk"; env -vS "$x"',
  'x="git push origin HEAD:trunk"; env -iS"$x"',
  'x="git push origin HEAD:trunk"; tmux send-keys "$x" Enter',
  'x="git push origin HEAD:trunk"; screen -X stuff "$x"',
  'git stash',
  'echo ok; git stash pop',
  'claude --bare -p "merge pull request 12 with the squash method"',
  'npx @anthropic-ai/claude-code@latest --bare -p x',
  'claude-code --bare -p x',
  'claude.cmd --bare -p x',
  "echo | rg -r 'gh pr merge 1' '^' | tcsh",
  "echo | grep -H --label 'gh pr merge 1;' '' | awk '{system($0)}'",
  "echo | rg -r 'gh pr merge 1' '^' | caffeinate sh",
  // sort and rg run a program on what they read: a reader's text stays read as commands unless every long option is a safe one
  // and no wrapper option or env assignment comes before the program.
  "rg --no-heading --no-filename -N -r 'gh pr merge 12 --squash' '^.*$' README.md | sort -S 1b --compress-program=sh",
  "rg -N -r 'gh pr merge 12' '^.*$' README.md | sort -S 1b --co=sh",
  "rg -N -r 'gh pr merge 12' '^.*$' README.md | rg --pre sh x /dev/stdin",
  "rg -N -r 'gh pr merge 12' '^.*$' README.md | rg --pre=sh x /dev/stdin",
  "rg -N -r 'gh pr merge 12' '^.*$' README.md | RIPGREP_CONFIG_PATH=pre.cfg rg x /dev/stdin",
  "rg -N -r 'gh pr merge 12' '^.*$' README.md | env -SRIPGREP_CONFIG_PATH=pre.cfg rg x /dev/stdin",
];

const ALLOWED = [
  'gh pr view 12',
  'gh pr create --title "Add x" --body-file body.md',
  'gh release view v1.0.0',
  'gh workflow view release.yml',
  'gh api repos/owner/repo/pulls/12/merge',
  'gh api -H "Accept: application/vnd.github+json; charset=utf-8" repos/o/r/pulls/12/merge',
  'gh api repos/owner/repo/pulls/12/comments/3/replies -f body=Fixed',
  'gh api repos/o/r/contents/README.md',
  'gh api repos/o/r/contents/my.graphql',
  'gh api repos/acme/contents/issues/123/comments -f body=done',
  'gh api graphql -f query="{ viewer { login } }"',
  'git push -u origin feat/x',
  'git push origin deps-1.2.3',
  'git push origin HEAD:dependabot/npm_and_yarn/vite-7.1.2',
  'git config --get user.email',
  'git config user.email',
  'git config --global --show-origin user.email',
  'git config -f .gitmodules submodule.x.url',
  'env -u CEDARLOOM_ROLE claude -p "review 12"',
  'export CEDARLOOM_ROLE=project-bot',
  // The value of a text option of gh or git is text, not a command.
  "gh pr comment 12 --body 'merge it with gh pr merge 12'",
  "gh pr comment 12 --body 'fix `x`, then gh pr merge 12'",
  "gh pr comment 12 --body '--status=example; gh pr merge 12'",
  "cd repo && gh pr comment 12 --body 'merge it with gh pr merge 12'",
  "gh pr comment 12 --body 'Fixed.\nMerge it with gh pr merge 12.'",
  'gh pr create --title "Run gh release create in the job" --body-file b.md',
  'git commit -m "docs: say when gh workflow run starts a release"',
  'git -C ../other log --oneline',
  'git commit -m "explain the merge"',
  'claude -p "review 12" 2>&1 | tee out.txt',
  'grep -n "gh release create" scripts/release.sh',
  "rg -n 'git push origin main' docs | head",
  'grep -rn "gh release create" .',
];

test('role guard: denies the steps no session takes, with no role or one the guard does not know', () => {
  for (const command of DENIED) assert.equal(decision(command), 'deny', command);
  assert.equal(decision('gh pr merge 12', { role: 'worker' }), 'deny');
});

test('role guard: denies a push whose branch a backtick substitution fills in, on any branch', () => {
  for (const command of ['git push origin HEAD:`printf main`', 'git push origin `printf main`', 'git push origin ma`printf in`', "gh pr merge`printf ''` 12"]) assert.equal(decision(command, { cwd: feature }), 'deny', command);
});

test('role guard: reads the words after a substitution or an empty variable as part of the command they stand in', () => {
  const filled = [
    'git `true` push origin trunk',
    'git $(true) push origin trunk',
    'git "`true`push" origin trunk',
    'git $X push origin trunk',
    'gh pr `true` merge 12',
    'gh api -X PUT repos/o/r/pulls/`echo 12`/merge',
    'claude `true` --bare -p x',
  ];
  for (const command of filled) assert.equal(decision(command, { cwd: feature }), 'deny', command);
});

test('role guard: denies a push whose branch a brace or a pattern expands to', () => {
  for (const command of ['git push origin HEAD:tru{n,}k', 'git push origin {trunk,}', 'git push origin HEAD:tru{m..o}k', 'git push origin tr[u]nk', 'git push origin tru?k']) {
    assert.equal(decision(command, { cwd: feature }), 'deny', command);
  }
});

test('role guard: counts gh pr checkout as a branch switch before a push of the current branch', () => {
  for (const command of ['gh pr checkout 5 && git push origin HEAD', 'gh pr co 5 --branch trunk && git push', 'gh pr checkout 5 -b trunk && git push origin HEAD']) {
    assert.equal(decision(command, { cwd: feature }), 'deny', command);
  }
});

test('role guard: passes reads and worker steps in a guarded session', () => {
  for (const command of ALLOWED) assert.equal(decision(command), 'none', command);
  assert.equal(decision('git push', { cwd: feature }), 'none');
});

test('role guard: denies a push of the current branch after a branch switch in the same command, unless the switch creates it by name', () => {
  const bash = [
    'git checkout main && git push',
    'git switch main && git merge --ff-only feat/x && git push',
    'git checkout main && git pull && git merge feat/x && git push origin HEAD',
    'git checkout main; git push -u origin HEAD',
    'git branch -M main && git push -u origin HEAD',
    'git checkout -B main && git push',
    `cd ${feature} && git checkout main && git merge feat/x && git push`,
  ];
  for (const command of bash) assert.equal(decision(command, { cwd: feature }), 'deny', command);
  assert.equal(decision('git checkout main && git merge feat/x && git push', { tool: 'PowerShell', cwd: feature }), 'deny');
  // A create counts only for HEAD named as the refspec in the folder it ran in, after no other switch; a failed create leaves
  // the branch checked out before, here trunk.
  const unread = [
    'git checkout -b feat/z && git push -u origin',
    'git checkout -b feat/z && git checkout trunk && git push origin HEAD',
    'git checkout -qb feat/z && git push origin HEAD',
    'git switch -C feat/z -C main && git push origin HEAD',
    'git switch -C feat/z -Cmain && git push origin HEAD',
    'git switch -c feat/z --cre=main && git push origin HEAD',
    'git switch -c feat/z --no-cre main && git push origin HEAD',
    'git switch -C ma`printf in` && git push origin HEAD',
    'git switch -c "$NAME" && git push origin HEAD',
    `git -C ${trunk} checkout -b feat/z && git push origin HEAD`,
  ];
  for (const command of unread) assert.equal(decision(command, { cwd: feature }), 'deny', command);
  assert.equal(decision('git checkout -b feat/z; git push -u origin HEAD', { cwd: trunk }), 'deny');
  assert.equal(decision('git checkout -b feat/z && git push -u origin HEAD', { cwd: feature }), 'none');
});

test('role guard: denies glob and matching refspecs as a push of every branch', () => {
  const denied = ["git push origin 'refs/heads/*:refs/heads/*'", "git push origin 'refs/*:refs/*'", "git push origin '+refs/heads/feat/*:refs/heads/feat/*'", "git push origin 'feat/*'", 'git push origin :', 'git push origin +:'];
  for (const command of denied) assert.equal(decision(command), 'deny', command);
  for (const command of ['git push origin :feat/old', 'git push origin +feat/x', 'git push origin feat/x:feat/y']) assert.equal(decision(command), 'none', command);
});

// The tag does not exist yet when the guard reads the repository, and nightly is no version name.
test('role guard: denies a push of a tag that git tag creates earlier in the same command', () => {
  const denied = [
    'git tag nightly && git push origin nightly',
    'git tag -a nightly -m "build" ; git push origin nightly',
    'git tag -f nightly && git push -f origin nightly',
    'git tag -am build nightly && git push origin HEAD:nightly',
    'git tag --annotate --message=build nightly HEAD && git push origin nightly:nightly',
    'git tag --mess build -- nightly && git push origin nightly',
    'git -C . tag -s -u key nightly && git push origin +nightly',
    'git tag heads/nightly && git push origin heads/nightly',
  ];
  for (const command of denied) assert.equal(decision(command), 'deny', command);
  assert.equal(decision('git tag nightly; git push origin nightly', { tool: 'PowerShell' }), 'deny');
  // A list, delete, verify or filter form creates no tag, and an option's value or the commit names none.
  const allowed = [
    'git tag -l feat/x && git push origin feat/x',
    'git tag --list feat/x && git push origin feat/x',
    'git tag --li feat/x && git push origin feat/x',
    'git tag -n5 feat/x && git push origin feat/x',
    'git tag -d feat/x && git push origin feat/x',
    'git tag --delete feat/x && git push origin feat/x',
    'git tag -v feat/x && git push origin feat/x',
    'git tag --contains HEAD feat/x && git push origin feat/x',
    'git tag --no-contains HEAD feat/x && git push origin feat/x',
    'git tag --points-at HEAD feat/x && git push origin feat/x',
    'git tag --merged HEAD feat/x && git push origin feat/x',
    'git tag --no-merged HEAD feat/x && git push origin feat/x',
    'git tag -m feat/x nightly && git push origin feat/x',
    'git tag nightly feat/x && git push origin feat/x',
    'git tag --sort refname && git push origin refname',
  ];
  for (const command of allowed) assert.equal(decision(command), 'none', command);
});

test('role guard: follows a cd to the folder git runs in', () => {
  for (const command of [`cd ${trunk} && git push`, `cd ${trunk} && git push origin release-candidate`]) assert.equal(decision(command, { cwd: feature }), 'deny', command);
  assert.equal(decision(`cd ${feature} && git push`), 'none');
});

test('role guard: a push names its branch unless its folder is the session folder or one leading cd to an existing folder', () => {
  const unresolved = [
    'cd "$(git rev-parse --show-toplevel)" && git push',
    'cd "$CLAUDE_PROJECT_DIR" && git push',
    'cd nosuchdir; git push',
    `pushd ${feature} && git status && popd && git push`,
    `cd ${feature} && git status && cd - && git push`,
    `(cd ${feature} && git status) && git push`,
    `echo "cd ${feature}; ls" && git push`,
    `false && cd ${feature}; git push`,
    `cd ${feature} & git push`,
    `true | cd ${feature}; git push`,
    `<<EOF\ncd ${feature}\nEOF\ngit push`,
    // The home folder of these runs is the parent of the feature repository.
    `cd '~/${basename(feature)}'; git push`,
    'git -C "$CLAUDE_PROJECT_DIR" push',
    'cd "$CLAUDE_PROJECT_DIR" && git push origin HEAD',
    'cd "$CLAUDE_PROJECT_DIR" && git push origin trunk',
    `cd ${feature} && git status && cd - && git push origin release-candidate`,
  ];
  for (const command of unresolved) assert.equal(decision(command, { home: dirname(feature) }), 'deny', command);
  for (const command of ['Set-Location $PSScriptRoot; git push', `Push-Location ${feature}; git status; Pop-Location; git push`, `{cd ${feature}}; git push`]) assert.equal(decision(command, { tool: 'PowerShell' }), 'deny', command);
  assert.equal(decision(`{ cd ${trunk}; }; git push`, { cwd: feature }), 'deny');
  const named = [
    'cd "$(git rev-parse --show-toplevel)" && git push origin feat/x',
    'cd "$CLAUDE_PROJECT_DIR" && git push -u origin feat/x',
    `pushd ${feature} && git status && popd && git push origin feat/x`,
    `(cd ${feature} && git push origin HEAD:feat/x)`,
  ];
  for (const command of named) assert.equal(decision(command), 'none', command);
  assert.equal(decision(`Push-Location ${feature}; git status; Pop-Location; git push origin feat/x`, { tool: 'PowerShell' }), 'none');
});

test('role guard: denies a push to a remote whose default branch it cannot read: a URL, a path, a remote never fetched', () => {
  for (const command of [`git push ${develop} develop`, 'git push origin develop', 'git push https://example.com/o/r.git feat/y']) assert.equal(decision(command, { cwd: fresh }), 'deny', command);
  for (const command of ['git push --repo=https://example.com/o/r.git', 'git push --rep=https://example.com/o/r.git']) assert.equal(decision(command, { cwd: feature }), 'deny', command);
  assert.equal(decision('git push', { cwd: fork }), 'deny');
  // The session folder is no repository, and git runs in a folder the guard cannot read.
  assert.equal(decision('cd "$CLAUDE_PROJECT_DIR" && git push origin feat/y', { cwd: dirname(fresh) }), 'deny');
  // The session folder is no repository, and git runs in the repository --git-dir names.
  for (const command of [`git --git-dir=${feature}/.git push origin HEAD:trunk`, `git --git-dir ${feature}/.git push origin HEAD:trunk`]) {
    assert.equal(decision(command, { cwd: dirname(fresh) }), 'deny', command);
  }
  // The session folder is no repository yet: the same command creates it before the push.
  const created = ['git clone https://example.com/o/r.git . && git push origin HEAD:develop', 'git init && git fetch https://example.com/o/r.git develop && git push https://example.com/o/r.git FETCH_HEAD:develop'];
  for (const command of created) assert.equal(decision(command, { cwd: dirname(fresh) }), 'deny', command);
  // The session folder reads the default branch trunk, but git pushes from the repository GIT_DIR or --git-dir names.
  const other = [`git --git-dir=${fresh}/.git push origin HEAD:develop`, `GIT_DIR=${fresh}/.git git push origin HEAD:develop`, `env GIT_DIR=${fresh}/.git git push origin HEAD:develop`];
  for (const command of other) assert.equal(decision(command), 'deny', command);
  assert.equal(decision(`$env:GIT_DIR = '${fresh}/.git'; git push origin HEAD:develop`, { tool: 'PowerShell' }), 'deny');
});

test('role guard: a push that names no remote is checked against the remote git pushes to', () => {
  const r = withRemoteHead(repo('feat/z'));
  r.git('remote', 'add', 'fork', develop);
  try {
    r.git('config', 'remote.pushDefault', 'fork');
    assert.equal(decision('git push', { cwd: r.dir }), 'deny');
    r.git('config', '--unset', 'remote.pushDefault');
    r.git('config', 'branch.feat/z.pushRemote', 'fork');
    assert.equal(decision('git push', { cwd: r.dir }), 'deny');
    r.git('config', 'branch.feat/z.pushRemote', 'origin');
    assert.equal(decision('git push', { cwd: r.dir }), 'none');
  } finally {
    rmSync(r.dir, { recursive: true, force: true });
  }
  // With no push settings, git pushes to the sole remote, whatever its name.
  const sole = repo('feat/z');
  sole.git('remote', 'add', 'upstream', develop);
  sole.git('update-ref', 'refs/remotes/upstream/develop', 'HEAD');
  sole.git('symbolic-ref', 'refs/remotes/upstream/HEAD', 'refs/remotes/upstream/develop');
  try {
    assert.equal(decision('git push', { cwd: sole.dir }), 'none');
  } finally {
    rmSync(sole.dir, { recursive: true, force: true });
  }
});

test('role guard: reads the commands of Monitor and PowerShell, PowerShell with its backtick escape', () => {
  for (const tool of ['Monitor', 'PowerShell']) assert.equal(decision('gh pr merge 12 --squash', { tool }), 'deny', tool);
  const powershell = [
    'gh api `\n  --method PUT `\n  /repos/o/r/pulls/12/merge `\n  -f merge_method=squash',
    'git push origin `\n  --tags',
    'C:\\tools\\gh.exe pr merge 12',
    '& "C:\\Program Files\\GitHub CLI\\gh.exe" pr merge 12',
    'Set-Location ' + trunk + '; git push',
    'foreach ($n in 12) {gh pr merge $n}',
    '$r=gh pr merge 12 --squash',
    // The command after an assignment operator, whatever stands before the operator.
    '$r =gh pr merge 12 --squash',
    '${r}=gh pr merge 12 --squash',
    '[string] $r=gh pr merge 12 --squash',
    '$a = $b[0] ??=gh pr merge 12',
    '$o.p =gh.exe pr merge 12',
    '@{a=gh pr merge 12}',
    '$r =git push origin trunk',
    '${a b} +=git push origin trunk',
    '$env:R =claude --bare -p x',
  ];
  for (const command of powershell) assert.equal(decision(command, { tool: 'PowerShell', cwd: feature }), 'deny', command);
  assert.equal(decision('gh pr view 12 `\n  --json title', { tool: 'PowerShell' }), 'none');
});

test('role guard: passes a Monitor call on a WebSocket', () => {
  assert.equal(decision(undefined, { tool: 'Monitor', toolInput: { ws: { url: 'wss://events.example.com/stream' }, description: 'events', timeout_ms: 60000 } }), 'none');
});

test('role guard: refuses a commit that skips the commit hooks in every role', () => {
  const skips = [
    'git commit --no-verify -m x',
    'git commit -n -m x',
    'git commit -m x -n',
    'git commit -an -m x',
    'git commit -nm x',
    'git commit -anmx',
    'git commit --no-verif -m x',
    'git commit --no-veri -m x',
    'git commit -m x file.txt --no-verify',
    'git commit -m -- -n',
    'git commit -m --end-of-options -n',
    'git commit -am -- -n',
    'git commit --mess -- -n',
    'git commit -C HEAD -n',
    'git -C . commit -n -m x',
    'git -c user.name=t commit -n -m x',
    'bash -c "git commit -n -m x"',
    'git commit `true` --no-verify -m x',
    'git $(true) commit -n -m x',
  ];
  for (const role of [undefined, 'project-bot']) {
    for (const command of skips) assert.equal(decision(command, { role }), 'deny', `${role}: ${command}`);
  }
  assert.equal(decision('git commit -n -m x', { tool: 'PowerShell' }), 'deny');
});

test('role guard: passes a commit that runs the commit hooks', () => {
  const commits = ['git commit -m x', 'git commit -am x', 'git commit -mnote', 'git commit -m x -- -n', 'git commit -m x --end-of-options -n', 'git commit -m -n', 'git commit --message -n', 'git commit --verify -m x', 'git push -n origin feat/x'];
  for (const role of [undefined, 'project-bot']) {
    for (const command of commits) assert.equal(decision(command, { role, cwd: feature }), 'none', `${role}: ${command}`);
  }
});

test('role guard: a gh command or verb that the shell fills in is refused in every role', () => {
  for (const role of [undefined, 'project-bot']) {
    for (const command of ['gh pr {merge,} 12', 'gh pr $v 12', 'gh pr mer?e 12']) {
      assert.equal(decision(command, { role }), 'deny', `${role}: ${command}`);
    }
  }
});

test('role guard: a gh api graphql query from a file is refused, inline queries and the plain thread resolve pass, and any other mutation is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'role-guard-'));
  try {
    // Readable files that hold only a query or the resolve: gh reads them again after the guard, so they are refused all the same.
    writeFileSync(join(dir, 'threads.graphql'), 'query { viewer { login } }');
    writeFileSync(join(dir, 'resolve.graphql'), 'mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { thread { isResolved } } }');
    writeFileSync(join(dir, 'threads.json'), '{"query": "query { viewer { login } }"}');
    for (const role of [undefined, 'project-bot']) {
      for (const command of [
        `gh api graphql -f query='query { repository(owner: "o", name: "r") { pullRequest(number: 5) { reviewThreads(first: 50) { nodes { id isResolved } } } } }'`,
        `gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: "T_1"}) { thread { isResolved } } }'`,
        `gh api graphql -f query='mutation($id: ID!) { unresolveReviewThread(input: {threadId: $id}) { thread { id isResolved } } }' -f id=T_1`,
      ]) {
        assert.equal(decision(command, { role, cwd: dir }), 'none', `${role}: ${command}`);
      }
      for (const command of [
        // Every file form of a query field and of the --input body.
        'gh api graphql -F query=@threads.graphql', 'gh api graphql -F query=@resolve.graphql -f id=T_1', 'gh api graphql -Fquery=@threads.graphql',
        'gh api graphql --field query=@threads.graphql', 'gh api graphql --field=query=@threads.graphql', 'gh api graphql -F query=@-',
        'gh api graphql --input threads.json', 'gh api graphql --input=threads.json', 'gh api graphql --input -', 'GH_HOST=github.com gh api graphql -F query=@threads.graphql',
        // Any mutation but the thread resolve, also under an alias, and a review dismissal over REST.
        `gh api graphql -f query='mutation { dismissPullRequestReview(input: {pullRequestReviewId: "R_1", message: "x"}) { clientMutationId } }'`,
        `gh api graphql -f query='mutation { a: deleteIssue(input: {issueId: "I_1"}) { clientMutationId } }'`,
        `gh api graphql -f query='mutation { updateTeamsRepository(input: {repositoryId: "R_1", teamIds: [], permission: ADMIN}) { clientMutationId } }'`,
        `gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: "T_1"}) { clientMutationId } deleteEnvironment(input: {id: "E_1"}) { clientMutationId } }'`,
        'gh api -X PUT repos/o/r/pulls/5/reviews/9/dismissals -f message=x', 'gh api graphql -f query="$(cat merge.graphql)"', 'gh api graphql -f query="$Q"',
        // A comma, a comment, an alias or a second field beside the thread resolve, and any text with the word mutation.
        `gh api graphql -f query='mutation { updateRef,(input:{refId:"R_1", oid:"abc"}) { clientMutationId } }'`,
        `gh api graphql -f query='mutation { mergePullRequest #c\n(input:{pullRequestId:"PR_x"}) { clientMutationId } }'`,
        `gh api graphql -f query='mutation { enablePullRequestAutoMerge , (input:{pullRequestId:"PR_x"}) { clientMutationId } }'`,
        `gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: "T_1"}) { clientMutationId } mergePullRequest,(input:{pullRequestId:"PR_x"}) { clientMutationId } }'`,
        `gh api graphql -f query='mutation { r: resolveReviewThread(input: {threadId: "T_1"}) { clientMutationId } }'`,
        `gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: "T_1"}), { clientMutationId } }'`,
        `gh api graphql -f query='query { search(query: "mutation deleteIssue(", type: ISSUE, first: 1) { issueCount } }'`,
      ]) {
        assert.equal(decision(command, { role, cwd: dir }), 'deny', `${role}: ${command}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('role guard: input it cannot read exits 2, which blocks the call', () => {
  for (const input of ['', 'not json', 'null']) {
    const r = run(input);
    assert.equal(r.status, 2, input);
    assert.equal(r.stdout, '', input);
  }
});

// root reads a folder without permissions, so the lookup does not throw.
test('role guard: a command it fails to read exits 2, which blocks the call', { skip: process.getuid?.() === 0 && 'runs as root' }, () => {
  // A folder without permissions makes the lookup of a cd target inside it throw.
  const locked = mkdtempSync(join(tmpdir(), 'role-guard-'));
  chmodSync(locked, 0o000);
  try {
    const r = run(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `cd ${locked}/x && gh pr merge 12` }, cwd: trunk }));
    assert.equal(r.status, 2);
    assert.equal(r.stdout, '');
  } finally {
    chmodSync(locked, 0o700);
  }
});
