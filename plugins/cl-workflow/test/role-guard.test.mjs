import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/role-guard/role-guard.mts', import.meta.url));
const ASK = fileURLToPath(new URL('../hooks/ask/ask.mjs', import.meta.url));
// The hook asks git about the folder it runs in; a GIT_DIR of a surrounding git hook must not answer for it.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') && !['CEDARLOOM_ROLE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PROJECT_DIR'].includes(key)));

// trunk: checked out, the remote's default branch (origin/HEAD), with the tag release-candidate and the branch deps-1.2.3.
// feature: a repository on the branch feat/x whose remote's default branch is trunk.
// fresh: a repository on the branch feat/y whose remote origin, the bare repository develop with the default branch develop, was never fetched.
// fork: a repository on the branch develop that pushes to its remote upstream (develop, never fetched); origin's default branch is trunk.
let trunk;
let feature;
let fresh;
let develop;
let fork;
const repo = (branch) => {
  const dir = mkdtempSync(join(tmpdir(), 'role-guard-'));
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { env: ENV });
  git('init', '-q', '-b', branch);
  git('commit', '-q', '--allow-empty', '-m', 'x');
  return { dir, git };
};
const withRemoteHead = (r) => {
  r.git('update-ref', 'refs/remotes/origin/trunk', 'HEAD');
  r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  return r;
};
before(() => {
  const t = withRemoteHead(repo('trunk'));
  t.git('tag', 'release-candidate');
  t.git('branch', 'deps-1.2.3');
  trunk = t.dir;
  feature = withRemoteHead(repo('feat/x')).dir;
  develop = mkdtempSync(join(tmpdir(), 'role-guard-'));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'develop', develop], { env: ENV });
  const f = repo('feat/y');
  f.git('remote', 'add', 'origin', develop);
  fresh = f.dir;
  const k = withRemoteHead(repo('develop'));
  k.git('remote', 'add', 'upstream', develop);
  k.git('update-ref', 'refs/remotes/upstream/develop', 'HEAD');
  k.git('branch', '-q', '--set-upstream-to=upstream/develop');
  fork = k.dir;
});
after(() => {
  for (const dir of [trunk, feature, fresh, develop, fork]) rmSync(dir, { recursive: true, force: true });
});

const run = (input, role, home, env) =>
  spawnSync(process.execPath, [HOOK], { input, env: { ...ENV, ...(role !== undefined && { CEDARLOOM_ROLE: role }), ...(home && { HOME: home, USERPROFILE: home }), ...env }, encoding: 'utf8' });
const decision = (command, { role, cwd = trunk, tool = 'Bash', agent, transcript, home, env, toolInput = { command } } = {}) => {
  const input = { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, tool_use_id: 'toolu_01', cwd, ...(agent && { agent_id: agent }), ...(transcript && { transcript_path: transcript }) };
  const r = run(JSON.stringify(input), role, home, env);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? 'none' : JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
};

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

const ROLE_BOTS = ['reviewer-bot', 'maintain-bot'];

test('role guard: the planner bot writes cards but never a work label, an Approved card line, a push or a pull request', () => {
  const role = 'planner-bot';
  for (const command of [
    'gh issue create -R o/r --title "Export the report as CSV" --body-file card.md',
    'gh issue edit 12 -R o/r --body-file card.md',
    'gh issue comment 12 -R o/r --body "Card filed as o/r#13."',
    'gh issue view 12 -R o/r --comments',
    'gh issue view 12 -R o/r --json body | grep -n Goal',
    'gh api repos/o/r/issues/12/comments',
  ]) assert.equal(decision(command, { role }), 'none', command);
  for (const command of [
    // Any label: a repository's startLabel may be any name, and taking cl:deferred or cl:needs-human off unparks a card.
    'gh issue create -R o/r --title x --body-file card.md --label cl:triage',
    'gh issue create -R o/r --title x --body y -l agent-go',
    'gh issue edit 12 --add-label agent-go',
    'gh issue edit 12 --remove-label cl:deferred',
    'gh issue edit 12 --remove-label=cl:needs-human',
    'gh issue create --recover state.json',
    'gh issue create --template bug',
    'gh issue edit 12 -R o/r --add-label cl:ready-for-agent',
    'gh issue edit 12 --add-label CL:Ready-For-Agent',
    'gh issue create --title x --body y --label bug,cl:in-progress',
    'gh issue edit 12 --add-label cl:plan',
    'gh label create cl:x',
    'gh issue comment 12 --body "Approved card: sha256 2d68450d9a9a8e2c8cd211f9a64f7e6caeee44ede028437027b837642dc38da5"',
    'gh issue comment 12 --body-file approved.md',
    'gh issue comment 12 --delete-last --yes',
    'gh issue close 12',
    'gh pr create --fill',
    'gh api -X POST repos/o/r/issues/12/labels -f labels[]=cl:ready-for-agent',
    'git push origin feat/x',
  ]) assert.equal(decision(command, { role, cwd: feature }), 'deny', command);
});

test('role guard: every planner bot program but gh and plain readers asks, so no copy or eval of approval.mjs approves a card unasked', () => {
  for (const command of [
    'node /plugins/cl-orchestration/skills/coordinate/approval.mjs apply o/r 12 --card',
    'cd /plugins/cl-orchestration/skills/coordinate && node approval.mjs apply o/r 12 --card',
    'env node ./approval.mjs apply o/r 12',
    'node approval.mjs queue',
    'cp /plugins/cl-orchestration/skills/coordinate/approval.mjs /tmp/a.mjs',
    'node /tmp/a.mjs apply o/r 12 --card 2d68450d9a9a8e2c8cd211f9a64f7e6caeee44ede028437027b837642dc38da5',
    'node -e "import(\'/plugins/cl-orchestration/skills/coordinate/approval.mjs\')"',
    'python3 -c "print(1)"',
    'bash -c \'node /tmp/a.mjs\'',
    'curl -X DELETE https://api.github.com/repos/o/r/issues/comments/1',
    'gh issue view 12 -R o/r ; node /tmp/a.mjs',
    'gh issue view 12 -R o/r | sh',
    'gh issue view 12 -R o/r > /tmp/x',
    // A substitution runs before gh or the reader starts, even in a quoted argument.
    'gh issue view 12 "$(node /tmp/a.mjs apply o/r 12)"',
    'gh issue create -R o/r --title T --body "$(node /tmp/a.mjs apply o/r 12)"',
    'gh issue edit 12 -R o/r --body "`node /tmp/a.mjs`"',
    'gh issue view 12 -R "o/r$(node /tmp/a.mjs)"',
    'gh issue list -R o/r --search "$(node /tmp/a.mjs)"',
    'grep x "$(node /tmp/a.mjs)"',
    'gh issue view 12 -R "o/${HOME}"',
    'grep x <(node /tmp/a.mjs)',
    'gh issue view 12 -R o/r > >(node /tmp/a.mjs)',
    // An env assignment or wrapper before gh could make it run a program through GH_BROWSER, GH_PAGER or NODE_OPTIONS.
    'NODE_OPTIONS=--import=/tmp/a.mjs GH_BROWSER=node gh issue view 12 -R o/r --web',
    'env NODE_OPTIONS=--import=/tmp/a.mjs GH_BROWSER=node gh issue view 12 -R o/r --web',
    'GH_PAGER=/tmp/a.sh gh issue view 12 -R o/r',
    'env BROWSER=/tmp/a.sh gh issue view 12 -R o/r --web',
  ]) assert.equal(decision(command, { role: 'planner-bot' }), 'ask', command);
  for (const command of [
    'gh issue view 12 -R o/r --comments',
    'gh issue list -R o/r --label cl:triage',
    'gh api repos/o/r/contents/cedarloom.json',
    'gh issue view 12 -R o/r --json body | grep -n Goal',
    'gh issue create -R o/r --title T --body-file card.md',
    'gh issue comment 12 -R o/r --body "a; b"',
    'gh api repos/o/r/issues/12/comments --jq \'.[] | .body\'',
    'gh issue view 12 -R o/r --web',
  ]) assert.equal(decision(command, { role: 'planner-bot' }), 'none', command);
  // A file write outside the home could set the browser gh --web runs, or a shell profile.
  const home = mkdtempSync(join(tmpdir(), 'role-guard-home-'));
  const user = mkdtempSync(join(tmpdir(), 'role-guard-user-'));
  try {
    mkdirSync(join(user, '.config', 'gh'), { recursive: true });
    const write = (tool, toolInput) => decision(undefined, { role: 'planner-bot', cwd: home, home: user, env: { CLAUDE_PROJECT_DIR: home }, tool, toolInput });
    for (const path of [join(user, '.config', 'gh', 'config.yml'), join(user, '.zshrc'), '~/.zshrc']) {
      assert.equal(write('Write', { file_path: path, content: 'browser: node /tmp/a.mjs' }), 'ask', `Write ${path}`);
      assert.equal(write('Edit', { file_path: path, old_string: 'a', new_string: 'b' }), 'ask', `Edit ${path}`);
    }
    assert.equal(write('Write', { file_path: join(home, 'card.md'), content: 'x' }), 'none');
    assert.equal(write('Write', { file_path: 'card.md', content: 'x' }), 'none');
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(user, { recursive: true, force: true });
  }
});

test('role guard: the reviewer and maintain bots never push', () => {
  for (const role of ['reviewer-bot', 'maintain-bot']) {
    for (const command of ['git push origin feat/x', 'git push']) assert.equal(decision(command, { role, cwd: feature }), 'deny', `${role}: ${command}`);
  }
});

test('role guard: the project bot pushes only the branch checked out where git runs', () => {
  for (const role of ['project-bot']) {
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

test('role guard: a role bot runs only gh commands that read', () => {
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

test('role guard: a role bot reads no issue or pull request comments, reviews or review threads; a person and the planner bot do', () => {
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
  for (const role of [undefined, 'planner-bot']) {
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
  for (const command of writes) assert.equal(decision(command, { role: 'reviewer-bot', tool: 'PowerShell' }), 'deny', command);
});

test('role guard: a set role it does not know, empty or without the -bot suffix included, runs no command and writes no file', () => {
  // A bot role the guard does not list (worker-bot and the others below) runs nothing either.
  for (const role of ['builder-bot', 'builder_bot', 'Builder-Bot', 'builder-bot ', '', 'builder', 'maintain', 'coordinator', 'Coordinator', 'planner', 'worker-bot', 'fixer-bot', 'maintainer-bot']) {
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
    // From the file alone, and over the project bot in the environment: the reviewer bot never pushes.
    settings(JSON.stringify({ env: { CEDARLOOM_ROLE: 'reviewer-bot' } }));
    for (const role of [undefined, 'project-bot']) assert.equal(decision('git push -u origin feat/x', { role, cwd: feature, env }), 'deny', String(role));
    // A subagent of the session reads the same file.
    assert.equal(decision('git push -u origin feat/x', { cwd: feature, env, agent: 'agent_01' }), 'deny');
    // The planner bot's prompt reads the same role.
    settings(JSON.stringify({ env: { CEDARLOOM_ROLE: 'planner-bot' } }));
    assert.equal(decision('node x.mjs', { cwd: feature, env }), 'ask');
    // An empty value or one that is no string runs nothing.
    for (const value of ['', 5, null]) {
      settings(JSON.stringify({ env: { CEDARLOOM_ROLE: value } }));
      assert.equal(decision('ls', { env }), 'deny', JSON.stringify(value));
    }
    // A file that names the role but is no JSON refuses the call; one that does not name it leaves the role to the environment.
    settings('{ "env": { "CEDARLOOM_ROLE": "reviewer-bot", } }');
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
  // Only the project bot runs approve.mjs, and only a session without a role posts a review with gh; the project bot runs the first, no bot the second.
  const call = (command, pid) => run(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, tool_use_id: 'toolu_01', cwd: trunk }), undefined, undefined, { ...env, CLAUDE_PID: pid });
  const role = (pid = '4242') => {
    const results = [call('node /x/approve.mjs o/r 12', pid), call('gh pr review 12 --approve', pid)];
    if (results.every((r) => r.status === 2)) return 'refused';
    return results.map((r) => (r.status === 0 && r.stdout === '' ? 'runs' : 'denied')).join(' ');
  };
  const PROJECT = 'runs denied';
  const MAINTAIN = 'denied denied';
  try {
    settings('project-bot');
    assert.equal(role(), PROJECT);
    // A settings file that drops the role keeps the project bot's rules; one that names another role runs nothing.
    settings(undefined);
    assert.equal(role(), PROJECT);
    settings('maintain-bot');
    assert.equal(role(), 'refused');
    // A missing, null or broken record, or one naming another role, never widens the role the settings file names.
    settings('project-bot');
    for (const text of [null, '{"role":null}', 'not json', '{"role":"maintain-bot"}']) {
      if (text === null) rmSync(record);
      else writeFileSync(record, text);
      assert.equal(role(), text === '{"role":"maintain-bot"}' ? 'refused' : PROJECT, String(text));
    }
    // Another process reads the file anew, and so does this one once a new session starts in it.
    settings('maintain-bot');
    assert.equal(role('4343'), MAINTAIN);
    const start = spawnSync(process.execPath, [ASK], { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's', cwd: trunk }), env: { ...ENV, ...env }, encoding: 'utf8' });
    assert.equal(start.status, 0, start.stderr);
    assert.equal(role(), MAINTAIN);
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

test('role guard: the maintain bot writes with a file tool only below results/ and MEMORY.md of its home, through links too', () => {
  const home = mkdtempSync(join(tmpdir(), 'role-guard-home-'));
  const elsewhere = mkdtempSync(join(tmpdir(), 'role-guard-elsewhere-'));
  try {
    mkdirSync(join(home, 'results'));
    mkdirSync(join(home, 'clones'));
    symlinkSync(elsewhere, join(home, 'results', 'out'));
    symlinkSync(join(elsewhere, 'missing.md'), join(home, 'results', 'dangling.md'));
    const write = (file_path, { role = 'maintain-bot', env = { CLAUDE_PROJECT_DIR: home }, cwd = home } = {}) =>
      decision(undefined, { role, cwd, env, tool: 'Write', toolInput: { file_path, content: 'x' } });
    assert.equal(write(join(home, 'results', 'r.md')), 'none');
    assert.equal(write('results/r.md'), 'none');
    assert.equal(write(join(home, 'MEMORY.md')), 'none');
    assert.equal(write('clones/../MEMORY.md'), 'none');
    for (const path of [join(home, 'SOUL.md'), join(home, 'memory.md'), join(home, 'clones', 'MEMORY.md'), join(home, 'clones', 'r.md'), 'results/../x.md', join(home, 'results'), join(home, 'results', 'out', 'r.md'), join(home, 'results', 'dangling.md'), join(home, 'results', 'new', 'r.md'), join(elsewhere, 'r.md')]) {
      assert.equal(write(path), 'deny', path);
    }
    assert.equal(write(join(home, 'results', 'r.md'), { env: {} }), 'deny');
    assert.equal(write(join(home, 'MEMORY.md'), { env: {} }), 'deny');
    // A MEMORY.md that links out of the home is no memory of this bot.
    symlinkSync(join(elsewhere, 'MEMORY.md'), join(home, 'MEMORY.md'));
    assert.equal(write(join(home, 'MEMORY.md')), 'deny');
    assert.equal(decision(undefined, { role: 'maintain-bot', cwd: home, env: { CLAUDE_PROJECT_DIR: home }, tool: 'NotebookEdit', toolInput: { notebook_path: join(home, 'clones', 'n.ipynb'), new_source: 'x' } }), 'deny');
    // The other roles keep their file tools wherever the settings let them.
    for (const role of ['reviewer-bot', 'project-bot']) assert.equal(write(join(home, 'clones', 'r.md'), { role }), 'none', role);
    assert.equal(decision(undefined, { cwd: home, env: { CLAUDE_PROJECT_DIR: home }, tool: 'Write', toolInput: { file_path: join(home, 'clones', 'r.md'), content: 'x' } }), 'none');
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(elsewhere, { recursive: true, force: true });
  }
});

test('role guard: the project bot deletes a head branch of the bot shape, never another', () => {
  assert.equal(decision('gh api -X DELETE repos/o/r/git/refs/heads/feat/37-bot-roles', { role: 'project-bot' }), 'none');
  const others = ['repos/o/r/git/refs/heads/main', 'repos/o/r/git/refs/heads/release', 'repos/o/r/git/refs/tags/v1.0.0', 'repos/o/r/git/refs/heads/feat/37-x%2F..%2Fmain'];
  for (const path of others) assert.equal(decision(`gh api -X DELETE ${path}`, { role: 'project-bot' }), 'deny', path);
  for (const role of [undefined, ...ROLE_BOTS]) assert.equal(decision('gh api -X DELETE repos/o/r/git/refs/heads/feat/37-bot-roles', { role }), 'deny', role);
});

test('role guard: only the project bot\'s own session runs approve.mjs', () => {
  const H = '0123456789abcdef0123456789abcdef01234567';
  const command = `node /skills/coordinate/approve.mjs o/r 5 ${H} ${H} /home/r/clones/r-5-1`;
  assert.equal(decision(command, { role: 'project-bot' }), 'none');
  // The review subagent reads and reports; the bot's own session approves on its verdict. No other session or role approves.
  assert.equal(decision(command, { role: 'project-bot', agent: 'a1' }), 'deny');
  // A build, plan or fix run shares the project bot's role: its transcript opens with the handoff that names its builder prompt file.
  const bot = mkdtempSync(join(tmpdir(), 'role-guard-bot-'));
  try {
    const env = { CLAUDE_PROJECT_DIR: bot };
    const entry = (text) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } });
    const chat = (name, ...texts) => {
      const file = join(bot, name);
      writeFileSync(file, `${texts.map(entry).join('\n')}\n`);
      return file;
    };
    const handoff = (prompt) => `Read /skills/coordinate/SOUL.md, then the prompt file ${bot}/prompts/${prompt}.`;
    const builder = chat('build.jsonl', 'context', handoff('acme+app+5-builder-0-20261120T100000Z-ab12cd-1.md'));
    const fix = chat('fix.jsonl', handoff('acme+app+5-builder-2-20261121T100000Z-ef34ab-1.md'));
    const sweep = chat('sweep.jsonl', 'Catch-up sweep: take /skills/coordinate/bot-project.md.');
    const maintain = chat('maintain.jsonl', handoff('acme+app+5-maintain-0-20261120T100000Z-ab12cd-1.md'));
    const foreign = chat('foreign.jsonl', `Read /skills/coordinate/SOUL.md, then the prompt file /elsewhere/prompts/acme+app+5-builder-0-20261120T100000Z-ab12cd-1.md.`);
    for (const transcript of [builder, fix]) assert.equal(decision(command, { role: 'project-bot', env, transcript }), 'deny', transcript);
    for (const transcript of [sweep, maintain, foreign, join(bot, 'missing.jsonl')]) assert.equal(decision(command, { role: 'project-bot', env, transcript }), 'none', transcript);
  } finally {
    rmSync(bot, { recursive: true, force: true });
  }
  for (const role of [undefined, 'reviewer-bot', 'planner-bot', 'maintain-bot', 'cleanup-bot']) {
    for (const text of [command, `cp /skills/coordinate/approve.mjs /tmp/a.mjs`, `node "/skills/coordinate/appr"ove.mjs o/r 5 ${H}`]) assert.equal(decision(text, { role }), 'deny', `${role}: ${text}`);
  }
  // The rest of the project bot's guard stays: no direct review post and no merge command.
  for (const text of ['gh pr review 5 --approve', 'gh api -X POST repos/o/r/pulls/5/reviews -f event=APPROVE', 'gh pr merge 5 --squash', 'gh pr merge 5 --admin', 'gh pr merge 5 --auto']) assert.equal(decision(text, { role: 'project-bot' }), 'deny', text);
});

test('role guard: the project bot sets no gh login, posts no review and edits no review', () => {
  const role = 'project-bot';
  for (const command of [
    'GH_TOKEN=x gh pr view 1', 'GH_CONFIG_DIR=/home/r/gh gh api repos/o/r/pulls/5', 'env GITHUB_TOKEN=x node build.mjs', 'export gh_config_dir=/home/r/gh',
    'read -r GH_TOKEN < /home/r/gh/token; export GH_TOKEN', 'declare -x GITHUB_TOKEN', 'printf -v GH_ENTERPRISE_TOKEN %s x',
    'set -a; : "${GH_CONFIG_DIR:=/home/r/gh}"; gh api user', 'XDG_CONFIG_HOME=/home/r gh api user',
    'gh api -X PUT repos/o/r/pulls/5/reviews/9 -f body=x', 'gh api --method PUT /repos/o/r/pulls/5/reviews/9 -f "body=CedarLoom review: findings at abc"',
    'gh api -XPATCH https://api.github.com/repos/o/r/pulls/5/reviews/9 -f body=x', 'gh api repos/o/r/pulls/5/reviews/9 --input body.json',
    'gh api graphql -f query="mutation { updatePullRequestReview(input: {pullRequestReviewId: \\"x\\", body: \\"y\\"}) { clientMutationId } }"',
    'gh api --method POST repos/o/r/pulls/5/reviews -f commit_id=abc -f event=APPROVE', 'gh api -X POST /repos/o/r/pulls/5/reviews/9/events -f event=approve',
    'gh api -X POST repos/o/r/pulls/5/reviews -F event=@event.txt', 'gh api -X POST repos/o/r/pulls/5/reviews --input review.json',
    'gh api graphql -f query="mutation { submitPullRequestReview(input: {pullRequestReviewId: \\"x\\", event: APPROVE}) { clientMutationId } }"',
    'gh pr review 5 --approve', 'gh pr review 5 -a',
    // Under review.soloOwner a comment review with the approval verdict counts as the approval.
    "gh pr review 5 --comment -b 'CedarLoom review: approved at abc'", 'gh pr review 5 --comment --body-file verdict.md',
    'gh api --method POST repos/o/r/pulls/5/reviews -f commit_id=abc -f event=COMMENT -f body=x',
  ]) assert.equal(decision(command, { role, cwd: feature }), 'deny', command);
  for (const command of ['$env:GH_TOKEN = "x"; gh pr view 1', 'Set-Item -Path Env:\\GH_CONFIG_DIR -Value C:\\r\\gh', '[Environment]::SetEnvironmentVariable("GITHUB_TOKEN", "x")']) {
    assert.equal(decision(command, { role, cwd: feature, tool: 'PowerShell' }), 'deny', command);
  }
  for (const command of [
    'gh pr view 5 --json reviews', 'gh api repos/o/r/pulls/5/reviews/9',
    // A search or a message that only names one of the variables sets no login.
    'grep -rn GITHUB_TOKEN .github/workflows', 'git log --oneline --grep=GH_CONFIG_DIR', 'git commit -m "ci: pass GH_TOKEN to the release job"',
  ]) assert.equal(decision(command, { role, cwd: feature }), 'none', command);
  assert.equal(decision('GH_TOKEN=x gh pr view 1', { cwd: feature }), 'none');
  assert.equal(decision('gh api -X PUT repos/o/r/pulls/5/reviews/9 -f body=x', { cwd: feature }), 'none');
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
