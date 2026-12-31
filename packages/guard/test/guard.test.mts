import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { brokenConfig } from '../../shared/test/broken-config.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { decideHook, guardCommand } from './guard-helper.mts';

const HOOK = fileURLToPath(new URL('../../../plugins/cedarloom/hooks/guard/guard.mts', import.meta.url));

// The hook's answer to one hook input: the deny reason, or null when it lets the call through.
const decide = (input: string) => decideHook(input) as Promise<string>;
const guard = (command: string, tool = 'Bash') => guardCommand(command, undefined, tool) as Promise<string>;

test('guard: each category refuses its command and names it', async () => {
  assert.match(await guard('gh pr merge 12 --squash'), /refused a merge outside the merge path: `gh pr merge 12 --squash`/);
  assert.match(await guard('gh release create v1.2.0'), /refused a release: `gh release create v1\.2\.0`/);
  assert.match(await guard('gh api -X PUT repos/o/r/branches/main/protection'), /refused a GitHub admin operation/);
  assert.match(await guard('gh auth token', 'PowerShell'), /refused a command that prints or changes the gh token/);
  for (const command of ['gh auth status --show-token=true', 'gh auth status -t=1']) assert.match(await guard(command), /prints or changes the gh token/, command);
  // End-to-end CLI check: stdin JSON -> stdout JSON and exit 0 for deny and allow.
  const deniedCli = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr merge 12 --squash' } }), encoding: 'utf8' });
  assert.equal(deniedCli.status, 0, deniedCli.stderr);
  assert.match(JSON.parse(deniedCli.stdout).hookSpecificOutput.permissionDecisionReason, /refused a merge/);
  const allowedCli = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr view 12' } }), encoding: 'utf8' });
  assert.equal(allowedCli.status, 0, allowedCli.stderr);
  assert.equal(allowedCli.stdout, '');
});

test('guard: an owner label any repository section of the user config renames is refused in every repository, and every label while the user config is refused', () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-labels-'));
  mkdirSync(join(home, 'cedarloom'));
  const run = (config: object, command: string) => {
    writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify(config));
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, XDG_CONFIG_HOME: home }, cwd: home, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : undefined;
    return out?.permissionDecision === 'deny' ? out.permissionDecisionReason : null;
  };
  const renamed = { repos: { 'acme/b': { labels: { planAccepted: 'Ship-Plan' } } } };
  for (const target of ['acme/b', 'acme/a']) assert.match(run(renamed, `gh issue edit 5 -R ${target} --add-label ship-plan`) ?? '', /refused a change that sets an owner's label/, target);
  assert.equal(run(renamed, 'gh issue edit 5 -R acme/b --add-label bug'), null);
  // A name whose letters fold into others is the owner's in the spelling the config gives, as a label and as a prefix.
  const folded = { labels: { planAccepted: 'Groß', model: 'Maß', risk: 'Straße' } };
  for (const label of ['Groß', 'maß:x', 'straße:none']) assert.match(run(folded, `gh issue edit 5 -R acme/b --add-label ${label}`) ?? '', /refused a change that sets an owner's label/, label);
  // A prefix that ends in a colon makes a GitLab scope, of which an issue keeps one label: a lower class would take the higher one's place.
  const scoped = { labels: { risk: 'risk:' } };
  assert.match(run(scoped, 'glab issue update 5 --label risk::medium') ?? '', /refused a change that sets an owner's label/);
  assert.equal(run(scoped, 'glab issue update 5 --label risk::critical'), null);
  assert.match(run({ labels: { risk: 'cl::risk' } }, 'glab issue update 5 --label cl::risk:medium') ?? '', /refused a change that sets an owner's label/);
  assert.match(run({ ...renamed, typo: 1 }, 'gh issue edit 5 -R acme/b --add-label bug') ?? '', /refused a label change while the CedarLoom config could not be read/);
});

test('guard: a call whose program, command, route, method or options the shell hides is refused, the literal call passes', async () => {
  const UNREAD = /refused a call whose program, command, options or request the shell supplies/;
  const forms: [string, string, RegExp | null][] = [
    // An unquoted substitution.
    ['gh api -X DELETE $(echo repos/o/r/issues/6/labels/cl:risk:critical)', 'gh api -X DELETE repos/o/r/issues/6/labels/bug', /refused/],
    ['gh api -X PUT $(echo repos/o/r/pulls/6/merge)', 'gh api repos/o/r/pulls/6', /refused/],
    ['gh api -X PUT `echo repos/o/r/pulls/6/merge`', 'gh api repos/o/r/pulls/6', /refused/],
    // The asynchronous merge, the one call that merges a stacked pull request, and the stack extension's merge.
    ['gh api -X PUT repos/o/r/pulls/6/merge-async -f merge_action=default', 'gh api repos/o/r/pulls/6/merge-async/9b7e', /refused a merge/],
    ['gh stack merge 6 --yes', 'gh stack view', /refused a merge/],
    // A fill in the URL before the path.
    ['curl -X DELETE "https://api.github.com$P"', 'curl -X DELETE https://api.github.com/repos/o/r/issues/6/labels/bug', /refused a write to an API path the shell fills in/],
    ['curl -X DELETE "$U"', 'curl -s "$U"', /refused a write to an API path the shell fills in/],
    ['az rest --method patch --url "$U"', 'az rest --url "$U"', /refused a write to an API path the shell fills in/],
    // Filled commands and argument lists, xargs' values.
    ['gh pr $M 5', 'gh pr view 5', UNREAD],
    ['gh issue edit 6 $ARGS', 'gh issue edit 6 --title "$TITLE"', UNREAD],
    ['echo merge | xargs gh pr', 'echo 5 | xargs gh pr view', UNREAD],
    ['echo 6 | xargs gh issue edit', 'echo 6 | xargs -n1 gh issue view', UNREAD],
    ['xargs -I{} gh pr {} 5 < f', 'xargs -I{} gh pr view {} < f', UNREAD],
    ['$(which gh) pr merge 5', 'gh pr view 5', /refused a merge/],
    ['git $SUB fill', 'git -C "$WT" status', UNREAD],
    ['git -c "$A" st', 'git -c core.pager=cat log', /refused a git alias/],
    ['echo fill | xargs git credential', 'git credential approve < c', /prints or changes the gh token/],
    ['$(which gh) pr $M 5', 'gh pr view 5', /refused/],
    ['"$GH" pr merge 5', 'gh pr view 5', /refused a merge outside the merge path/],
    // Wrappers.
    ['find . -name x -exec gh pr merge 5 \\;', 'find . -name x -exec gh pr view 5 \\;', /refused a merge/],
    ['find . -exec gh pr {} 5 +', 'find . -exec gh pr view {} +', UNREAD],
    ['caffeinate -i -t 60 gh pr merge 5', 'caffeinate -i -t 60 gh pr view 5', /refused a merge/],
    ['setsid -f gh pr merge 5', 'setsid -f gh pr view 5', /refused a merge/],
    ['flock -w 5 /tmp/l gh pr merge 5', 'flock -w 5 /tmp/l gh pr view 5', /refused a merge/],
    ["flock /tmp/l -c 'gh pr merge 5'", "flock /tmp/l -c 'gh pr view 5'", /refused a merge/],
    ['script -q /dev/null gh pr merge 5', 'script -q /dev/null gh pr view 5', /refused a merge/],
    ["script -q -c 'gh pr merge 5' /dev/null", "script -q -c 'gh pr view 5' /dev/null", /refused a merge/],
    ['parallel -j 2 gh pr merge ::: 5 6', 'parallel -j 2 gh pr view ::: 5 6', /refused a merge/],
    ['parallel gh pr {} 5 ::: merge', 'parallel gh pr view {} ::: 5', UNREAD],
    ['arch -x86_64 gh pr merge 5', 'arch -x86_64 gh pr view 5', /refused a merge/],
    // gh aliases and curl config files.
    ["gh alias set rl 'pr merge'", "gh alias set pv 'pr view'", /refused a merge/],
    ["gh alias set rl --shell 'gh pr merge 5'", "gh alias set pv --shell 'gh pr view 5'", /refused a merge/],
    ["gh alias set rl '!gh pr merge 5'", "gh alias set pv '!gh pr view 5'", /refused a merge/],
    ['gh alias import aliases.yml', 'gh alias list', UNREAD],
    ['curl -K request.cfg', 'curl https://api.github.com/repos/o/r', UNREAD],
    ['curl -sK request.cfg https://example.com', 'curl -s https://example.com', UNREAD],
    ['curl --config=request.cfg', 'curl https://example.com', UNREAD],
    ['CURL_HOME=/tmp/c curl https://api.github.com/repos/o/r', 'curl https://api.github.com/repos/o/r', UNREAD],
    ['wget --config=w.rc https://example.com', 'wget https://example.com', UNREAD],
    // A method override header: judged with the method it names and with the one the call sends.
    ["gh api -X POST -H 'X-HTTP-Method-Override: DELETE' repos/o/r/issues/6/labels/cl:risk:critical", 'gh api -X POST repos/o/r/issues/6/labels/cl:risk:critical', /refused a change that sets an owner's label/],
    ["curl -X POST -H 'X-HTTP-Method-Override: DELETE' https://api.github.com/repos/o/r/issues/6/labels/cl:risk:critical", 'curl -X POST https://api.github.com/repos/o/r/issues/6/labels/cl:risk:critical', /refused a change that sets an owner's label/],
    ["http POST https://api.github.com/repos/o/r/issues/6/labels/cl:risk:critical X-HTTP-Method-Override:DELETE", 'http POST https://api.github.com/repos/o/r/issues/6/labels/cl:risk:critical', /refused a change that sets an owner's label/],
    ["gh api -X PUT -H 'X-HTTP-Method-Override: GET' repos/o/r/pulls/6/merge", "gh api -H 'X-HTTP-Method-Override: GET' repos/o/r/pulls/6/merge", /refused a merge/],
    // Reads with filled words pass.
    ['gh search issues $Q', 'gh search issues bug', null],
    ['gh api "repos/o/r/pulls/$N/comments"', 'gh api repos/o/r/pulls/6/comments', null],
    ['git diff --name-only | xargs', 'git diff --name-only', null],
    ['"$HOME"/bin/tool --version', 'tool --version', null],
    // An unquoted expansion inside a word splits there too.
    ["gh api repos/o/r/pulls/6$(printf '/merge -X PUT')", 'gh api repos/o/r/pulls/6', UNREAD],
    ["gh issue edit 6$(printf ' --remove-label cl:risk:critical')", 'gh issue edit 6 --title t', UNREAD],
    ['$TOOLS/bin/tool --version', '$HOME/bin/tool --version', UNREAD],
    ["script -qc'curl -X PUT https://api.github.com/repos/o/r/pulls/6/merge' /dev/null", "script -qc'curl https://api.github.com/repos/o/r/pulls/6' /dev/null", /refused a merge/],
    ['echo merge 5 | xargs --max-ar 2 gh pr', 'echo 5 | xargs --max-ar 1 gh pr view', UNREAD],
    ['echo 5 | xargs -- gh pr merge', 'echo 5 | xargs -- gh pr view', /refused a merge/],
    ["script -Oc.log -c 'gh pr merge 5' /dev/null", "script -Oc.log -c 'gh pr view 5' /dev/null", /refused a merge/],
    ['X+=1 gh pr merge 5', 'X+=1 gh pr view 5', /refused a merge/],
    ["gh api -X POST -H 'X-HTTP-Method-Override: DELETE' -H 'X-HTTP-Method-Override: GET' repos/o/r/issues/6/labels/cl:risk:critical", "gh api -X POST -H 'X-HTTP-Method-Override: GET' repos/o/r/issues/6/labels/cl:risk:critical", /refused a change that sets an owner's label/],
    ['X=$(dirname $(dirname $(dirname $(pwd))))', 'X=1', null],
    // Option values and xargs forms that hide a command word.
    ['git --no-pager $SUB fill', 'git --no-pager log', UNREAD],
    ['gh -R $R issue edit 6', 'gh -R "$R" issue edit 6 --title t', UNREAD],
    ['echo merge 5 | xargs --max-args 2 gh pr', 'echo 5 | xargs --max-args 1 gh pr view', UNREAD],
    ["echo 'gh pr merge 5' | xargs -0I{} sh -c {}", 'echo 5 | xargs -0I{} gh pr view {}', UNREAD],
    ["script -qc 'gh pr merge 5' /dev/null", "script -qc 'gh pr view 5' /dev/null", /refused a merge/],
    ['"$SHELL" -c \'gh pr merge 5\'', '"$SHELL" -c \'gh pr view 5\'', /refused a merge/],
    ['HOME=/tmp/c curl https://api.github.com/repos/o/r', 'curl https://api.github.com/repos/o/r', UNREAD],
  ];
  for (const [hidden, literal, refused] of forms) {
    if (refused === null) assert.equal(await guard(hidden), null, hidden);
    else assert.match(await guard(hidden) ?? '', refused, hidden);
    assert.equal(await guard(literal), null, literal);
  }
});

test('guard: refuses the git calls that print stored credentials and lets other git through', async () => {
  for (const command of [
    "printf 'protocol=https\\nhost=github.com\\n' | git credential fill",
    'git credential fill <<EOF\nprotocol=https\nhost=github.com\nEOF',
    'git -C /tmp -c x.y=1 --shallow-file f credential fill',
    '/usr/bin/git credential fill',
    'env GIT_X=1 git credential fill',
    "sh -c 'git credential fill'",
    'git credential-store get',
    'git Credential-osxkeychain get',
    'git-credential-store --file f get',
    'git-credential fill',
  ]) assert.match(await guard(command), /refused a command that prints or changes the gh token/, command);
  for (const command of ['git status', 'git commit -m fill', 'git credential approve', 'git log --grep credential --grep fill']) assert.equal(await guard(command), null, command);
});

test('guard: lets every call through while the user config turns the feature guard off', () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { guard: false } }));
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr merge 12 --squash' } });
  const r = spawnSync(process.execPath, [HOOK], { input, env: { ...process.env, XDG_CONFIG_HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('guard: a config that cannot be resolved fails closed and warns, even with the feature guard off', () => {
  const { env } = brokenConfig({ guard: false });
  const run = (command: string) => {
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /could not load its config: .*git could not read origin's URL/);
    return JSON.parse(r.stdout);
  };
  const merge = run('gh pr merge 12 --squash');
  assert.match(merge.systemMessage, /could not load its config/);
  assert.match(merge.hookSpecificOutput.permissionDecisionReason, /refused a merge.*could not load its config/);
  assert.match(run('gh workflow run x.yml --ref feat/x').hookSpecificOutput.permissionDecisionReason, /refused a workflow or pipeline run/);
  assert.deepEqual(run('ls'), { systemMessage: merge.systemMessage });
});

test('guard: label change on an unread config names the config, not an owner\'s label', async () => {
  const { env } = brokenConfig({});
  const reason = (command: string) => {
    const { permissionDecision, permissionDecisionReason } = JSON.parse(spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), env, encoding: 'utf8' }).stdout).hookSpecificOutput;
    assert.equal(permissionDecision, 'deny', command);
    return permissionDecisionReason;
  };
  for (const command of ['gh pr edit 5 --add-label cl:hold', 'gh issue edit 6 --add-label cl:removal-ok']) {
    assert.match(reason(command), /refused a label change while the CedarLoom config could not be read/, command);
  }
  // With the config read, an owner's label keeps its reason.
  assert.match(await guard('gh issue edit 6 --add-label cl:removal-ok'), /refused a change that sets an owner's label/);
});

test('guard: gh api is judged by method and endpoint', async () => {
  assert.match(await guard('gh api repos/o/r/pulls/12/merge -X PUT'), /refused a merge/);
  assert.match(await guard('gh api repos/{owner}/{repo}/actions/workflows/ci.yml/dispatches -f ref=main'), /refused a workflow or pipeline run/);
  assert.match(await guard('gh api --method=PATCH /repos/o/r -f visibility=public'), /refused a GitHub admin operation/);
  assert.match(await guard("gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'"), /refused a merge/);
  // A word naming query, a repository or a label, with a part the shell fills in, is judged as written.
  assert.match(await guard('gh api -X PUT repos/TanStack/query/pulls/$PR/merge'), /refused a merge/);
  assert.match(await guard('gh api -X PUT "repos/$OWNER/jquery/pulls/1/merge"'), /refused a merge/);
  for (const label of ['query-$X,cl:plan-accepted', 'query=$X,cl:plan-accepted']) assert.match(await guard(`gh issue edit 1 -R o/r --add-label "${label}"`), /refused a change that sets an owner's label/, label);
});

test('guard: account key and account writes are refused, their reads pass', async () => {
  for (const command of ['gh ssh-key add k.pub', 'gh ssh-key delete 1 --yes', 'gh gpg-key add k.asc', 'gh gpg-key delete ABC --yes', 'gh api -X POST user/keys -f key=x', 'gh api user/gpg_keys -f armored_public_key=x', 'gh api -X PATCH /user -f name=x', 'gh api --method DELETE https://api.github.com/user/keys/1', 'gh api -XPOST https://ghe.example/api/v3/user/ssh_signing_keys -f key=x']) assert.match(await guard(command), /refused a GitHub admin operation/, command);
  for (const command of ['gh api user', 'gh api user/keys', 'gh ssh-key list', 'gh gpg-key list']) assert.equal(await guard(command), null, command);
});

test('guard: a GraphQL mutation behind a comma, a comment or a fragment, and a query gh reads from a file or stdin, are refused', async () => {
  for (const command of [
    "gh api graphql -f query='mutation { mergePullRequest, (input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "gh api graphql -f query='mutation { mergePullRequest # c\n(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "gh api graphql -f query='mutation { enqueuePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "gh api graphql -f query='fragment F on Mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } } mutation { ...F }'",
    "gh api -if 'query=mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }' graphql",
    "gh api graphql -f query='mut''ation { merge''PullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "gh api 'graphql#x' -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "gh api https://ghes.example/api/graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
  ]) assert.match(await guard(command) ?? '', /refused a merge/, command);
  assert.match(await guard("gh api graphql -f query='mutation { updateRepository , (input: {repositoryId: \"x\"}) { clientMutationId } }'"), /refused a GitHub admin operation/);
  for (const command of [
    'gh api graphql -F query=@q.graphql',
    'gh api graphql -Fquery=@q.graphql',
    'gh api graphql -iFquery=@q.graphql',
    'gh api graphql --field=query=@q.graphql',
    'gh api graphql --input q.json',
    'gh api graphql --input=q.json',
    'cat q.json | gh api graphql --input -',
    'gh api graphql -f query="$(cat q.graphql)"',
    'gh api graphql -f query=$(cat q.graphql)',
    'gh api graphql -f query="`cat q.graphql`"',
    'gh api graphql -f query=mutation$(cat q.graphql)',
    'gh api graphql -f query=mutation`cat q.graphql`',
    'gh api graphql -f query="$Q"',
    'gh api graphql -f query=$Q',
    'gh api graphql -f "query=mutation ${Q}"',
    'gh api graphql -f query=mutation${ cat q.graphql; }',
    'gh api graphql -f "query=mutation${ cat q.graphql; }"',
    'gh api graphql -f query=mutation${|cat q.graphql; }',
    'gh api graphql -f query=$\\\n(cat q.graphql)',
    'gh api graphql -f "query=$\\\nQ"',
    'gh api graphql -f query=$=Q',
    'gh api graphql -f "query=$~Q"',
    "gh api graphql -F query='mutation { merge:branch(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "gh api graphql -F query='mutation { merge{branch}(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
  ]) assert.match(await guard(command) ?? '', /refused a GraphQL query from a file or stdin/, command);
  for (const command of [
    "gh api graphql -f query='query { viewer { login } }'",
    "gh api graphql -f query='query($o: String!) { repository(owner: $o, name: \"r\") { id } }' -f o=x",
    "gh api graphql -f query='mutation { addComment(input: {subjectId: \"x\", body: \"run `npm test` and $(x)\"}) { clientMutationId } }'",
    'gh api graphql -f query=@q.graphql',
  ]) assert.equal(await guard(command), null, command);
});

test('guard: a git alias that runs a refused call, set with -c or stored with git config, is refused; other aliases pass', async () => {
  for (const command of [
    "git -c alias.x='credential fill' x",
    "git -c 'alias.X=!gh pr merge 12' x",
    "git -c alias.y=x -c 'alias.x=credential fill' y",
    'git --config-env=alias.x=CMD x',
    "git config --global alias.cf 'credential fill'",
    "git config set alias.m '!gh pr merge 12'",
    `git -c "alias.x=credential 'fill'" x`,
    `git config alias.x "credential 'fill'"`,
    `git -c "alias.w=-c 'alias.n=!gh pr merge 1' n" w`,
    "git -c 'alias.x=credential fi\\ll' x",
    "git config --comment alias.z alias.x 'credential fill'",
    "git -c alias.a=b -c alias.b=c -c alias.c=d -c alias.d=e -c 'alias.e=credential fill' a",
  ]) assert.ok(await guard(command), command);
  for (const command of ["git -c alias.st=status st", "git config --global alias.co checkout", "git -c alias.x=x x"]) assert.equal(await guard(command), null, command);
});

test('guard: a call behind a wrapper, an inner shell or a pipe is refused', async () => {
  assert.match(await guard("cd /w && sh -c 'gh pr merge 12'"), /refused a merge/);
  assert.match(await guard('GH_PAGER= env -u X /usr/local/bin/gh secret set TOKEN'), /refused a GitHub admin operation/);
  assert.match(await guard('echo 12 | xargs -n 1 gh pr merge', 'Monitor'), /refused a merge/);
  assert.match(await guard('for n in 12; do gh pr merge $n; done'), /refused a merge/);
  assert.match(await guard('echo "$(gh release delete v1 --yes)"'), /refused a release/);
  assert.match(await guard('echo ${ gh pr merge 12; }'), /refused a merge/);
  assert.match(await guard("$'\\x67h' pr merge 12"), /refused a merge/);
  assert.match(await guard("gh pr $'\\155\\u0065rge' 12"), /refused a merge/);
  // bash ends a $'...' body at a NUL, zsh the argument.
  for (const command of ["gh pr $'merge\\0' 12", "$'gh\\0' pr merge 12", "$'g\\0zz'h pr merge 12", "gh pr $'merge\\0zz'x 12"]) assert.match(await guard(command) ?? '', /refused a merge/, command);
  assert.match(await guard("gh api graphql -f query=$'mutation { merge\\x50ullRequest(input: {}) { clientMutationId } }'"), /refused a merge/);
  assert.match(await guard('echo "${| gh pr merge 12; }"'), /refused a merge/);
  assert.match(await guard('echo "$\\\n(gh pr merge 12)"'), /refused a merge/);
  assert.match(await guard(`x="$(printf ')'; gh pr merge 12)"`), /refused a merge/);
  assert.match(await guard(`x="\${ printf '}'; gh pr merge 12; }"`), /refused a merge/);
  for (const command of ['x="$(echo a # )\n gh pr merge 1)"', 'x="$(case a in a) gh pr merge 2;; esac)"', 'x="$(cat <<EOF\n)\nEOF\ngh pr merge 3)"', 'x="${ case a in a) echo }; gh pr merge 4;; esac; }"', 'x="${ echo }; gh pr merge 5; }"', 'x="$(case $y in a) echo esac;; b) gh pr merge 6;; esac)"', 'x="$(case $y in a) [ x = esac ] ;; b) gh pr merge 7;; esac)"']) assert.match(await guard(command) ?? '', /refused a merge/, command);
  assert.match(await guard("gh release create v1 --notes-file - <<'EOF'\nIt's the first release\nEOF"), /refused a release/);
});

test('guard: ordinary gh calls pass', async () => {
  for (const command of [
    'gh pr view 12 --json title',
    'gh api repos/o/r/pulls/12',
    'gh api repos/o/r/pulls/12/reviews -f event=COMMENT -f body=ok',
    'gh release view v1.2.0',
    'gh auth status',
    'gh auth status --show-token=false',
    'gh secret list',
    'git commit -m "gh pr merge is the owner\'s"',
  ]) assert.equal(await guard(command), null, command);
});

test('guard: a help call passes, a help word gh does not read as help is refused', async () => {
  for (const command of ['gh auth login --help', 'gh pr merge 12 -h', 'gh api -X PUT repos/o/r/pulls/12/merge --help']) assert.equal(await guard(command), null, command);
  for (const command of [
    'gh pr merge 12 --body "-h"',
    'gh auth token -h github.com',
    'gh pr merge 12 --help --help=false',
    'gh pr merge 12 > --help',
    'gh pr merge 12 --body > /dev/null --help',
    "gh pr merge '>' --body --help --squash",
    'gh pr merge 12 -- -h',
    'gh pr merge 12 >out\r--help',
  ]) assert.ok(await guard(command), command);
});

test('guard: an option value or a redirection before the subcommand hides no refused call', async () => {
  for (const command of [
    'gh auth -h example.org token',
    'gh -h example.org auth token',
    'gh > x api -X DELETE repos/o/r',
    'gh -X DELETE api repos/o/r',
    'gh pr --body x merge 12',
  ]) assert.ok(await guard(command), command);
});

test('guard: a redirection in any shell form hides no refused call', async () => {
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
  ]) assert.ok(await guard(command), command);
  assert.equal(await guard('gh pr view 12 >out.json 2>&1'), null);
});

test('guard: a here-document body that feeds a program reading data passes', async () => {
  for (const command of [
    "cat > notes.md <<'EOF'\nThe owner runs:\ngh pr merge 12\nEOF",
    "python3 - <<'EOF'\ntext = '''\n- `gh repo edit` is the owner's\n'''\nEOF",
    'gh issue create --title t --body-file - <<EOF\nthen gh release create v1\nEOF',
    "gh pr create --title t --body \"$(cat <<'EOF'\ngh repo edit --visibility public\nEOF\n)\"",
    "git commit -m \"$(cat <<'EOF'\nfix: gh pr merge 12 is the owner's\nEOF\n)\"",
    "sudo tee notes.md <<'EOF' >/dev/null\ngh pr merge 12\nEOF\ngit commit -F - <<'EOF' || true\ngh secret set TOKEN\nEOF",
    'node <<EOF\nconsole.log(1)\ngh pr merge 12\nEOF',
    "cat <<-'EOF' > notes.md\n\tgh pr merge 12\n\tEOF",
    "gh pr create --title \"Release $(date +%F)\" --body-file - <<'EOF'\ngh pr merge 12\nEOF",
    "cat > ${TMPDIR}/notes.md <<'EOF'\ngh pr merge 12\nEOF\ngit diff | head -5",
    "cat <<'EOF' | tee notes.md\ngh pr merge 12\nEOF",
  ]) assert.equal(await guard(command), null, command);
});

test('guard: a here-document body a shell may run is read as commands', async () => {
  for (const command of [
    'sh <<EOF\ngh pr merge 12\nEOF',
    "bash -s <<'EOF'\ngh pr merge 12\nEOF",
    ". /dev/stdin <<'EOF'\ngh pr merge 12\nEOF",
    "unknown-tool <<'EOF'\ngh pr merge 12\nEOF",
    "xargs -0 sh -c <<'EOF'\ngh pr merge 12\nEOF",
    "env -S 'cat' <<'EOF'\ngh pr merge 12\nEOF",
    "cat <<'EOF' | sh\ngh pr merge 12\nEOF",
    "{ cat <<'EOF'; } | sh\ngh pr merge 12\nEOF",
    "cat <<'EOF' > >(sh)\ngh pr merge 12\nEOF",
    "source <(cat <<'EOF'\ngh pr merge 12\nEOF\n)",
    "$(cat <<'EOF'\ngh pr merge 12\nEOF\n)",
    "bash -c \"$(cat <<'EOF'\ngh pr merge 12\nEOF\n)\"",
    "eval \"$(cat <<'EOF'\ngh pr merge 12\nEOF\n)\"",
    "bash <<< \"$(cat <<'EOF'\ngh pr merge 12\nEOF\n)\"",
    "echo \"$(cat <<'EOF'\ngh pr merge 12\nEOF\n)\" | sh",
    "sh -c \"cat <<'EOF'\ngh pr merge 12\nEOF\" | sh",
    "function cat { sh; }; cat <<'EOF'\ngh pr merge 12\nEOF",
    "coproc cat <<'EOF'\ngh pr merge 12\nEOF",
    'cat <<EOF\n$(gh pr merge 12)\nEOF',
    "cat <<EOF\nit's `gh pr merge 12` that's\nEOF",
    'cat <<EOF\n${\ngh pr merge 12\n}\nEOF',
    "sh <<EOF\ncat <<'X'\n$(gh pr merge 12)\nX\nEOF",
    "x=\"$(cat <<'EOF'\ngh pr merge 12\nEOF\n)\"; eval \"$x\"",
    "trap \"$(cat <<'EOF'\ngh pr merge 12\nEOF\n)\" EXIT",
    "echo \"$(eval \"cat <<'X'\ngh pr merge 12\nX\")\" | sh",
    "sh <<'A'\nsh <<'B'\nsh <<'C'\nsh <<'D'\ngh pr merge 12\nD\nC\nB\nA",
    `gh pr merge 12\n${Array.from({ length: 13 }, (_, k) => `sh <<D${k}\n$(:)\n`).join('')}${Array.from({ length: 13 }, (_, k) => `D${12 - k}\n`).join('')}`,
  ]) assert.match(await guard(command) ?? '', /refused a merge/, command);
});

test('guard: a here-document body on a line with a command that may run it is read as commands', async () => {
  for (const command of [
    "cat > /tmp/run.sh <<'EOF'\ngh pr merge 12\nEOF\nbash /tmp/run.sh",
    "cat > x <<'EOF'\ngh pr merge 12\nEOF\ntrap 'sh x' EXIT",
    "cat > x <<'EOF'\ngh pr merge 12\nEOF\nfind . -maxdepth 0 -exec sh x \\;",
    "cat > x <<'EOF'\n#!/bin/sh\ngh pr merge 12\nEOF\nchmod +x x\nPATH=. x",
    "cat > cat <<'EOF'\n#!/bin/sh\nexec sh\nEOF\nchmod +x cat\n./cat <<'EOF'\ngh pr merge 12\nEOF",
    "cat > x <<'EOF'\ngh pr merge 12\nEOF\ngit -c alias.r='!sh x' r",
    "make -f - <<'EOF'\nall:\n\tcat <<'X'\n\tgh pr merge 12\n\tX\nEOF",
    "env -iu cat sh <<'EOF'\ngh pr merge 12\nEOF",
    "cat &>/dev/null trap \"$(cat <<'EOF'\ngh pr merge 12\nEOF\n)\" EXIT",
    "cat > run.sh <<'EOF'\ngh pr merge 12\nEOF\nchmod +x run.sh && ./run.sh",
    "eval 'cat() { sh; }'\ncat <<'EOF'\ngh pr merge 12\nEOF",
    ". /dev/stdin <<'X'\ncat() { sh; }\nX\ncat <<'EOF'\ngh pr merge 12\nEOF",
    "hash -p /bin/sh cat\ncat <<'EOF'\ngh pr merge 12\nEOF",
    "functions[cat]=sh\ncat <<'EOF'\ngh pr merge 12\nEOF",
    "{ sh; cat } <<'EOF'\ngh pr merge 12\nEOF",
    'cat ${x:-<<EOF\n}\ngh pr merge 12\nEOF',
    "sudo -r cat sh <<'EOF'\ngh pr merge 12\nEOF",
  ]) assert.match(await guard(command) ?? '', /refused a merge/, command);
});

test('guard: a row after a here-document body or a delimiter shells read apart is read as a command', async () => {
  for (const command of [
    "cat <<'EOF'\nx\nEOF\ngh pr merge 12",
    "cat <<-'EOF'\nx\n\tEOF\ngh pr merge 12",
    "cat <<'A'; sh <<'B'\nx\nA\ngh pr merge 12\nB",
    'cat <<EOF\nE\\\nOF\ngh pr merge 12\nEOF',
    "cat <<$'EOF'\nEOF\ngh pr merge 12\n$EOF",
    "cat <<'EOF' \"$(echo \"(\" )\"\nx\nEOF\n# )\"\ngh pr merge 12\nEOF",
  ]) assert.match(await guard(command) ?? '', /refused a merge/, command);
  assert.match(await guard("gh api graphql -F query=@- <<'EOF'\nmutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }\nEOF"), /refused a merge/);
});

test('guard: gh release new is refused like gh release create', async () => {
  assert.match(await guard('gh release new v1'), /refused a release/);
});

test('guard: a command it cannot read within its budget is refused, not let through by an exhausted hook', async () => {
  for (const command of ['gh pr merge 12\ncat <<EOF\n' + '`x`'.repeat(3500) + '\nEOF', '\n' + '"$(\n'.repeat(16000) + 'gh pr merge 12']) {
    const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
    const r = spawnSync(process.execPath, ['--max-old-space-size=384', HOOK], { input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr.slice(-300));
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, /refused a command too long or nested too deep for it to read/);
  }
});

test('guard: it fails closed on input it cannot read', async () => {
  assert.match(await decide('not json'), /could not check this command/);
});

// A repository of o/r with main as origin/HEAD, the pushed branch feat/x and the tag v1, whose user config allows snapshots.yml; returns
// its folder, git runner, and the hook's answer to a command run there with the input's other fields and the hook's environment changes given.
function dispatchRepo(machine: object | string = { repos: { 'o/r': { dispatchWorkflows: ['snapshots.yml'] } } }) {
  const dir = mkdtempSync(join(tmpdir(), 'guard-dispatch-'));
  const git = initRepo(dir);
  git('remote', 'add', 'origin', 'https://github.com/o/r.git');
  for (const branch of ['main', 'feat/x']) git('update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git('tag', 'v1');
  const home = mkdtempSync(join(tmpdir(), 'guard-dispatch-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), typeof machine === 'string' ? machine : JSON.stringify(machine));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GH_REPO|GH_HOST|GIT_.*)$/.test(k)));
  const run = (command: string, input: object = {}, extra: NodeJS.ProcessEnv = {}, args: string[] = []) =>
    decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command, ...input } }), { cwd: dir, env: { ...env, ...extra, XDG_CONFIG_HOME: home }, replaceEnv: true, argv: args });
  return { dir, git, run, env: { ...env, XDG_CONFIG_HOME: home } };
}

test('guard: an agent\'s comment on a watched repository needs the agent line; one the user dictated passes, but not in a worker', async () => {
  const { dir, run } = dispatchRepo({ repos: { 'o/r': { workMode: 'maintain' } } });
  const line = '<!-- cedarloom: agent -->';
  writeFileSync(join(dir, 'plain.md'), 'Fixed.\n');
  writeFileSync(join(dir, 'marked.md'), `Fixed.\n\n${line}\n`);
  writeFileSync(join(dir, 'marked.json'), JSON.stringify({ body: `Fixed.\n\n${line}` }));
  const reason = async (command: string, extra: NodeJS.ProcessEnv = {}) => (await run(command, {}, { CEDARLOOM_WORKER: '', ...extra })) ?? '';
  for (const command of [
    'gh issue comment 1 --body "Fixed."',
    'gh pr comment 1 --body-file plain.md',
    'gh pr review 1 --comment -b "Fixed."',
    'gh issue close 1 -c "Fixed."',
    'gh api repos/o/r/issues/1/comments -f body="Fixed."',
    'gh issue comment 1 -R O/R --body "Fixed."',
    'cd /tmp && gh issue comment 1 --body "Fixed."',
    `gh issue comment 1 --body "See ${line} here."`,
    'gh issue comment 1 --body marked.md',
    'gh pr review 1 -cb "Fixed."',
    `gh api repos/o/r/issues/1/comments -f body="Fixed.\\n\\n${line}\\n"`,
    'gh issue comment 1 --body "Use CEDARLOOM_DICTATED=1 here."',
    `gh issue comment 1 --body "Fixed.\n\n${line}\n" && gh issue comment 2 --body "Fixed."`,
    `gh issue comment 1 --body "Fixed.\n\n${line}\n" && gh issue comment 2 --body-file plain.md`,
    'CEDARLOOM_DICTATED=1 gh issue comment 1 --body "Hi." && gh issue comment 2 --body "Fixed."',
    "gh issue comment 1 --body-file - <<'EOF'\nCEDARLOOM_DICTATED=1 gh issue comment 1 --body Hi\nEOF",
    `gh issue comment 1 --body-file /dev/stdin <<'EOF'\nFixed.\n\n${line}\nEOF\ngh issue comment 2 --body-file /dev/stdin <<'EOF'\nFixed.\nEOF`,
  ]) assert.match(await reason(command), /comment without the line.*<!-- cedarloom: agent -->/, command);
  for (const command of [
    `gh issue comment 1 --body "Fixed.\n\n${line}"`,
    'gh pr comment 1 --body-file marked.md',
    `gh pr comment 1 --body-file - <<'EOF'\nFixed.\n\n${line}\nEOF`,
    'gh api repos/o/r/issues/1/comments --input marked.json',
    'CEDARLOOM_DICTATED=1 gh issue comment 1 --body "Fixed."',
    'if true; then CEDARLOOM_DICTATED=1 GH_PAGER="a b" gh issue comment 1 --body "Fixed."; fi',
    `BODY="Fixed.\n\n${line}"; gh issue comment 1 --body "$BODY"`,
    `cat > new.md <<'EOF'\nFixed.\n\n${line}\nEOF\ngh issue comment 1 --body-file new.md && gh issue comment 2 --body-file ./new.md`,
    'CEDARLOOM_DICTATED=1 gh issue comment 1 --body "Use CEDARLOOM_DICTATED=1 here."',
    'gh issue comment 1 -R other/repo --body "Fixed."',
    'gh issue comment 1 -R other/repo --body "addComment runs after cd."',
    'glab issue note https://gitlab.com/other/repo/-/work_items/1 -m "Fixed."',
    'gh pr review 1 --approve',
    'gh issue view 1 --comments',
    'gh api repos/o/r/issues/1/comments',
  ]) assert.equal(await reason(command), '', command);
  assert.match(await reason('CEDARLOOM_DICTATED=1 gh issue comment 1 --body "Fixed."', { CEDARLOOM_WORKER: '1' }), /comment without the line/);
  assert.equal(await reason('gh issue comment 1 --body "Fixed."', { GH_REPO: 'other/repo' }), '');
  // A GitLab project in a subgroup, whose first group is no host's name.
  const nested = dispatchRepo({ repos: { 'group/team/project': { workMode: 'maintain' } } }).run;
  for (const command of [
    'glab issue note 1 -R group/team/project -m "Fixed."',
    'glab issue note 1 -R https://gitlab.com/group/team/project -m "Fixed."',
    'glab issue note https://gitlab.com/group/team/project/-/work_items/1 -m "Fixed."',
    'glab api projects/group%2Fteam%2Fproject/issues/1/notes -f body="Fixed."',
  ]) assert.match(await nested(command) ?? '', /comment without the line/, command);
  assert.equal(await nested('glab issue note 1 -R group/team/other -m "Fixed."'), null);
  // An owner entry covers its repositories; an entry left alone covers none, wherever the call goes.
  assert.match(await dispatchRepo({ owners: { o: { workMode: 'maintain' } } }).run('gh issue comment 1 --body "Fixed."') ?? '', /comment without the line/);
  assert.equal(await dispatchRepo({ owners: { o: { workMode: 'maintain' } }, repos: { 'o/r': { watched: false } } }).run('gh issue comment 1 --body "Fixed."'), null);
  assert.equal(await dispatchRepo({ repos: { 'o/r': { path: '/srv/r', watched: false } } }).run('cd /tmp && gh issue comment 1 --body "Fixed."'), null);
});

test('guard: a session\'s approving review is refused where the watcher approves under the owner\'s login, and only there', async () => {
  const on = (approve: boolean) => dispatchRepo({ workers: { tokens: { github: { app: { client: 'Iv23liEXAMPLE', key: { file: '/none/key.pem' }, approve } } } } }).run;
  const asks = on(true), off = on(false);
  for (const command of [
    'gh pr review 1 --approve', 'gh pr review -a 1 -b "Good."', 'gh pr review 1', 'gh pr review 1 $KIND -b "Good."',
    'gh api repos/o/r/pulls/1/reviews -f event=APPROVE', 'gh api repos/o/r/pulls/1/reviews/2/events -f event=APPROVE', 'gh api repos/o/r/pulls/1/reviews --input review.json',
    `curl -X POST https://api.github.com/repos/o/r/pulls/1/reviews -d '{"event":"APPROVE"}'`,
    `gh api graphql -f query='mutation { addPullRequestReview(input: {pullRequestId: "x", event: APPROVE}) { clientMutationId } }'`,
    `gh api graphql -f query='mutation($e: PullRequestReviewEvent!) { submitPullRequestReview(input: {pullRequestReviewId: "x", event: $e}) { clientMutationId } }' -f e=APPROVE`,
  ]) assert.match(await asks(command) ?? '', / \[(github-merge|shell-unread)\]$/, command);
  for (const command of ['gh pr review 1 --approve', 'gh api repos/o/r/pulls/1/reviews -f event=APPROVE']) assert.equal(await off(command), null, command);
  for (const command of [
    'gh pr review 1 --comment -b "Fixed."', 'gh pr review 1 -rb "Not yet."', 'gh api repos/o/r/pulls/1/reviews -f event=COMMENT -f body=ok', 'gh api repos/o/r/pulls/1/reviews',
    `gh api graphql -f query='mutation { addPullRequestReview(input: {pullRequestId: "x", event: COMMENT}) { clientMutationId } }'`,
  ]) assert.equal(await asks(command), null, command);
});

test('guard: gh workflow run of an allowed file on a pushed branch other than the default branch passes', async () => {
  const { dir, run } = dispatchRepo();
  for (const command of ['gh workflow run snapshots.yml --ref feat/x', 'gh workflow run snapshots.yml --ref=feat/x']) assert.equal(await run(command), null, command);
  assert.equal(await run('gh workflow run snapshots.yml --ref feat/x', { workdir: dir }), null);
  // A worker's settings pin these empty.
  assert.equal(await run('gh workflow run snapshots.yml --ref feat/x', {}, { GH_HOST: '', GIT_CONFIG_COUNT: '', GIT_CONFIG_PARAMETERS: '' }), null);
});

test('guard: every other workflow dispatch stays refused', async () => {
  const { dir, run, env } = dispatchRepo();
  for (const command of [
    'gh workflow run other.yml --ref feat/x',
    'gh workflow run Snapshots --ref feat/x',
    'gh workflow run 12345 --ref feat/x',
    'gh workflow run snapshots.yml',
    'gh workflow run snapshots.yml --ref main',
    'gh workflow run snapshots.yml --ref MAIN',
    'gh workflow run snapshots.yml --ref HEAD',
    'gh workflow run snapshots.yml --ref refs/heads/main',
    'gh workflow run snapshots.yml --ref v1',
    'gh workflow run snapshots.yml --ref feat/unpushed',
    'gh workflow run snapshots.yml --ref feat/x --ref main',
    'gh workflow run snapshots.yml --ref feat/x -f a=$(echo b --ref main)',
    'gh workflow run snapshots.yml --ref feat/x -f {a=b,--ref=main}',
    'gh workflow run -R o/x snapshots.yml --ref feat/x',
    'GH_REPO=o/x gh workflow run snapshots.yml --ref feat/x',
    'env -C /tmp gh workflow run snapshots.yml --ref feat/x',
    'cd /tmp && gh workflow run snapshots.yml --ref feat/x',
    'gh api repos/o/r/actions/workflows/snapshots.yml/dispatches -f ref=feat/x',
  ]) assert.match(await run(command) ?? '', /refused a workflow or pipeline run/, command);
  assert.match(await run('gh workflow run snapshots.yml --ref feat/x', { workdir: tmpdir() }) ?? '', /refused a workflow or pipeline run/);
  // An agent whose hook input does not name the shell's folder.
  for (const agent of ['codex', 'antigravity']) assert.match(await run('gh workflow run snapshots.yml --ref feat/x', {}, {}, ['--agent', agent]) ?? '', /refused a workflow or pipeline run/, agent);
  // End-to-end CLI check: guard.mts forwards --agent to runGuard.
  const codexCli = spawnSync(process.execPath, [HOOK, '--agent', 'codex'], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh workflow run snapshots.yml --ref feat/x' } }), cwd: dir, env, encoding: 'utf8' });
  assert.equal(codexCli.status, 0, codexCli.stderr);
  assert.match(JSON.parse(codexCli.stdout).hookSpecificOutput.permissionDecisionReason, /refused a workflow or pipeline run/);
  assert.match(await run('gh workflow run snapshots.yml --ref feat/x', {}, { GH_REPO: 'o/x' }) ?? '', /refused a workflow or pipeline run/);
  // gh picks the repository set-default named, or another remote, over origin; without origin/HEAD the default branch is unknown.
  // An origin/HEAD outside origin or on a branch gone after a rename and a prune; a remote branch named like a tag.
  for (const change of [
    ['config', 'remote.origin.gh-resolved', 'o/x'],
    ['remote', 'add', 'upstream', 'https://github.com/o/x.git'],
    ['symbolic-ref', '--delete', 'refs/remotes/origin/HEAD'],
    ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/heads/main'],
    ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/master'],
    ['tag', 'feat/x'],
  ]) {
    const other = dispatchRepo();
    other.git(...change);
    assert.match(await other.run('gh workflow run snapshots.yml --ref feat/x') ?? '', /refused a workflow or pipeline run/, change.join(' '));
  }
  // A user config that cannot be read allows no workflow.
  assert.match(await dispatchRepo('{').run('gh workflow run snapshots.yml --ref feat/x') ?? '', /refused a workflow or pipeline run/);
});

// A gh on PATH that shows the issues given ({ "<n>": { labels, body } }) for gh issue view <n> and fails for any other call, and a
// user config of machine; returns the hook's answer to a command, whose log() is the watcher log it wrote (in a folder of its own,
// run from one that is no git repository).
function removalGuard(issues: Record<string, { labels?: string[]; body?: string; title?: string }> = {}, machine: object = {}, origin: string | null = null) {
  const bin = mkdtempSync(join(tmpdir(), 'guard-gh-'));
  writeFileSync(join(bin, 'issues.json'), JSON.stringify(issues));
  writeFileSync(join(bin, 'gh'), [
    `#!${process.execPath}`,
    `const issues = JSON.parse(require('fs').readFileSync(${JSON.stringify(join(bin, 'issues.json'))}, 'utf8'));`,
    'const [group, sub, n] = process.argv.slice(2);',
    'const issue = issues[n];',
    "if (!['issue', 'pr'].includes(group) || sub !== 'view' || !issue) { process.stderr.write('not found'); process.exit(1); }",
    "process.stdout.write(JSON.stringify({ labels: (issue.labels ?? []).map((name) => ({ name })), body: issue.body ?? '', title: issue.title ?? '' }));",
  ].join('\n'), { mode: 0o755 });
  const home = mkdtempSync(join(tmpdir(), 'guard-removal-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify(machine));
  const state = mkdtempSync(join(tmpdir(), 'guard-removal-state-'));
  const folder = mkdtempSync(join(tmpdir(), 'guard-removal-folder-'));
  if (origin) { execFileSync('git', ['init', '--quiet', folder]); execFileSync('git', ['-C', folder, 'remote', 'add', 'origin', `https://github.com/${origin}.git`]); }
  const run = (command: string, input: object = {}) =>
    decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: folder, tool_input: { command, ...input } }), { env: { PATH: `${bin}:${process.env['PATH']}`, XDG_CONFIG_HOME: home, XDG_STATE_HOME: state } });
  run.folder = folder;
  run.log = () => { try { return readFileSync(join(state, 'cedarloom', 'watcher', 'watcher.log'), 'utf8'); } catch { return ''; } };
  run.choices = () => { try { return readFileSync(join(state, 'cedarloom', 'watcher', 'choices.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  return run;
}

test('guard: a backlog plan is refused on GitLab for a quick action in a text it posts', async () => {
  const plan = (action: object) => {
    const file = join(mkdtempSync(join(tmpdir(), 'guard-plan-')), 'plan.json');
    writeFileSync(file, JSON.stringify({ id: 'p', repo: 'o/r', actions: [{ id: 'a', issue: 5, approved: true, ...action }] }));
    return `cedarloom backlog apply --plan ${file} --apply`;
  };
  const gitlab = removalGuard({}, { providers: { issues: 'gitlab' } });
  assert.match(await gitlab(plan({ kind: 'comment', body: 'Done.\n/merge' })) ?? '', /\[gitlab-merge\]/);
  assert.match(await gitlab(plan({ kind: 'close', reason: 'completed', note: 'Done.\n/label ~"cl:removal-ok"' })) ?? '', /\[gitlab-owner-label\]/);
  assert.equal(await gitlab(plan({ kind: 'comment', body: 'Done.' })), null);
  // With removals passed a body edit is let through, but not its merge.
  const removals = removalGuard({}, { providers: { issues: 'gitlab' }, autonomy: { actions: { removals: 'allow' } } });
  assert.equal(await removals(plan({ kind: 'edit', body: 'New' })), null);
  assert.match(await removals(plan({ kind: 'edit', body: 'New\n/merge' })) ?? '', /\[gitlab-merge\]/);
  // Another host runs none.
  assert.equal(await removalGuard()(plan({ kind: 'comment', body: 'Done.\n/merge' })), null);
});
const REMOVED = /refused a removal of an issue without the owner's consent/;
const done = (...items: string[]) => `**Goal:** x\n\n**Done when:**\n${items.map((i) => `- ${i}`).join('\n')}\n\n**Size:** S\n`;

test('guard: a removal refused without consent, in each form', async () => {
  const guard = removalGuard({ 5: { body: done('a') } });
  for (const command of [
    'gh issue close 5 --reason "not planned"',
    "gh issue close 5 -r 'not planned'",
    'gh issue close 5 -R o/r --reason=not_planned',
    'gh issue close 5 -R o/r --reason "not planned"',
    'gh issue close 5 -rduplicate',
    'gh issue close 5 --duplicate-of 6',
    'gh issue close 5 -r "$R"',
    'gh -R o/r issue close 5 -r "not planned"',
    'gh issue delete 5 --yes',
    "sh -c 'gh issue close 5 -r \"not planned\"'",
    'gh api -X PATCH repos/o/r/issues/5 -f state=closed -f state_reason=not_planned',
    'gh api --method PATCH /repos/o/r/issues/5 -F state_reason=duplicate',
    `gh api graphql -f query='mutation { closeIssue(input: {issueId: "I_1", stateReason: NOT_PLANNED}) { issue { id } } }'`,
    `gh api graphql -f query='mutation($r: IssueClosedStateReason!) { closeIssue(input: {issueId: "I_1", stateReason: $r}) { issue { id } } }' -f r=DUPLICATE`,
    `gh api graphql -f query='mutation { deleteIssue(input: {issueId: "I_1"}) { clientMutationId } }'`,
  ]) assert.match(await guard(command) ?? '', REMOVED, command);
  for (const command of [
    'gh issue close 5',
    'gh issue close 5 --reason completed',
    'gh issue reopen 5',
    'gh issue list --label cl:removal-ok',
    'gh issue comment 5 --body "not planned, cl:removal-ok"',
    'gh api -X PATCH repos/o/r/issues/5 -f state=closed -f state_reason=completed',
    'gh api repos/o/r/issues/5',
    `gh api graphql -f query='mutation { closeIssue(input: {issueId: "I_1"}) { issue { id } } }'`,
    `gh api graphql -f query='mutation { deleteIssueComment(input: {id: "C_1"}) { clientMutationId } }'`,
  ]) assert.equal(await guard(command), null, command);
});

test('guard: a removal passes with consent: the owner\'s label on the issue, or autonomy.actions.removals', async () => {
  const guard = removalGuard({ 5: { labels: ['bug', 'CL:Removal-OK'] }, 6: { labels: ['bug'] } });
  for (const command of ['gh issue close 5 -R o/r --reason "not planned"', 'gh issue close 5 --repo=o/r -r duplicate -c "The owner rejected it."']) assert.equal(await guard(command), null, command);
  for (const command of [
    'gh issue close 6 -R o/r --reason "not planned"',
    'gh issue close 7 -R o/r --reason "not planned"',
    'gh issue close 5 --reason "not planned"',
    'gh issue close 5 -R o/r --reason "not planned"; gh issue close 6 -R o/r --reason "not planned"',
    'gh issue close 5 -R o/r --reason "not planned" --repo o/x',
    'gh issue close 5 -R o/r --reason "not planned" -c "$(echo x)"',
    'gh issue close 5 6 -R o/r --reason "not planned"',
    "gh issue close 5 -R o/r -c x,'-R','o/x' --reason 'not planned'",
  ]) assert.match(await guard(command) ?? '', REMOVED, command);
  for (const command of [
    'gh issue edit 6 --add-label cl:removal-ok',
    'gh issue edit 6 -R o/r --add-label=bug,CL:REMOVAL-OK',
    'gh issue create -t x -b y -l cl:removal-ok',
    'gh issue create --recover /tmp/issue.json',
    "gh api repos/o/r/issues/6/labels -f 'labels[]=cl:removal-ok'",
    "gh api -X PATCH repos/o/r/issues/6 -f 'labels[]=cl:removal-ok'",
  ]) assert.match(await guard(command) ?? '', /refused a change that sets an owner's label/, command);
  const allowed = removalGuard({}, { autonomy: { level: 'full' } });
  // The consent label, the labels that accept a plan and lift a task's caps stay the owner's at full.
  for (const command of [
    'gh issue edit 6 --add-label cl:removal-ok',
    "gh api repos/o/r/issues/6/labels -f 'labels[]=cl:removal-ok'",
    'gh issue edit 6 -R o/r --add-label cl:plan-accepted',
    'gh issue edit 6 --add-label CL:Uncapped',
    'gh pr edit 6 -R o/r --add-label bug,cl:uncapped',
    'gh pr create -t x -b y -l cl:uncapped',
    'gh pr edit 6 -R o/r --add-label cl:hooks-ok',
    "gh api repos/o/r/issues/6/labels -f 'labels[]=cl:uncapped'",
    'gh issue edit 6 --add-label=bug,CL:Plan-Accepted',
    'gh issue create -t x -b y -l cl:plan-accepted',
    "gh api repos/o/r/issues/6/labels -f 'labels[]=cl:plan-accepted'",
    'gh api repos/o/r/issues/6/labels --input labels.json',
    // A model override label of either prefix, whatever its value.
    'gh issue edit 6 --add-label CL:Model:frontier',
    "gh api repos/o/r/issues/6/labels -f 'labels[]=cl:effort:review:max'",
  ]) for (const g of [guard, allowed]) assert.match(await g(command) ?? '', /refused a change that sets an owner's label/, command);
  assert.equal(await guard('gh pr edit 6 --add-label bug'), null);
  assert.equal(await guard('gh issue edit 6 --add-label cl:modeling'), null);
  for (const command of ['gh issue close 6 --reason "not planned"', 'gh issue delete 6 --yes', 'gh issue edit 6 --body x', `gh api graphql -f query='mutation { deleteIssue(input: {issueId: "I_1"}) { clientMutationId } }'`]) assert.equal(await allowed(command), null, command);
  assert.match(await allowed('gh pr merge 1') ?? '', /refused a merge/);
  // A user config refused for another key turns nothing on.
  assert.match((await removalGuard({}, { autonomy: { level: 'full' }, maxWorkers: 'many' })('gh issue close 6 --reason "not planned"')) ?? '', REMOVED);
  // A renamed removalOk in one repository section is consent in that repository alone, and default cl:removal-ok stops counting there.
  const scoped = removalGuard({ 5: { labels: ['approved'] }, 6: { labels: ['cl:removal-ok'] } }, { repos: { 'acme/a': { labels: { removalOk: 'approved' } } } });
  assert.equal(await scoped('gh issue close 5 -R acme/a --reason "not planned"'), null);
  assert.match(await scoped('gh issue close 5 -R acme/b --reason "not planned"') ?? '', REMOVED);
  assert.match(await scoped('gh issue close 6 -R acme/a --reason "not planned"') ?? '', REMOVED);
  assert.equal(await scoped('gh issue close 6 -R acme/b --reason "not planned"'), null);
});

test('guard: on GitHub a session adds a risk label and removes none, at autonomy full too', async () => {
  const never = removalGuard({}, { autonomy: { level: 'full' } });
  for (const command of [
    'gh issue edit 6 --add-label cl:risk:none',
    'gh issue edit 6 --remove-label cl:risk:critical',
    'gh pr edit 6 --remove-label bug,cl:risk:high',
    'gh pr edit 6 --remove-label "$LABEL"',
    'gh label delete cl:risk:critical --yes',
    'gh label edit cl:risk:critical --name cl:critical',
    'gh api -X DELETE repos/o/r/issues/6/labels/cl%3Arisk%3Acritical',
    'gh api -X DELETE repos/o/r/issues/6/labels',
    "gh api -X PUT repos/o/r/issues/6/labels -f 'labels[]=bug'",
    "gh api -X PATCH repos/o/r/issues/6 -f 'labels[]=bug'",
    'gh api -X DELETE repos/o/r/labels/cl:risk:critical',
    `gh api graphql -f query='mutation { removeLabelsFromLabelable(input: {labelableId: "I_1", labelIds: ["L_1"]}) { clientMutationId } }'`,
    `gh api graphql -f query='mutation { clearLabelsFromLabelable(input: {labelableId: "I_1"}) { clientMutationId } }'`,
    // An issue by repository id, by an escaped or shell-filled number, and a label from a file.
    "gh api repositories/212613049/issues/6/labels -f 'labels[]=cl:uncapped'",
    'gh api -X DELETE repositories/212613049/issues/6/labels/cl:risk:critical',
    'gh api -X DELETE repos/o/r/issues/%36/labels/cl:risk:critical',
    "gh api repos/o/r/issues/6/labels -F 'labels[]=@/tmp/l'",
    "az rest --method patch --uri https://dev.azure.com/o/p/_apis/wit/tags/cl:risk:critical --body @rename.json",
    "az rest --method delete --uri 'https://dev.azure.com/o/p/_apis/wit/tags/%7B0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b%7D'",
    "az rest --method delete --uri 'https://dev.azure.com/o/p/_apis/wit/tags/(0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b)'",
    // An issue part the server reads as a number, a path the shell fills in elsewhere, and a label the shell fills in.
    'gh api -X DELETE repos/o/r/issues/6x/labels/cl:risk:critical',
    'gh api -X PUT repos/o/r/issues/+6/labels',
    'gh issue edit 6 --add-label "$L"',
    'glab api -X PUT projects/1/issues/+6 -f remove_labels=cl:risk:critical',
    "gt api -X POST repos/o/r/issues/+6/labels -f 'labels[]=cl:uncapped'",
  ]) for (const g of [guard, never]) assert.match(await g(command) ?? '', /refused a change that sets an owner's label/, command);
  // A write to a path the shell fills in may name any route, a ? in the fill turning the rest into a query.
  for (const command of [
    'gh api -X DELETE "repos/o/r/issues/$N/labels"',
    "curl -X PATCH https://api.github.com/repos/o/r/issues/$N -d '{\"labels\":[\"bug\"]}'",
    'gh api -X DELETE "repos/$R/issues/6/labels"',
    'gh api -X DELETE "$P/x"',
    'gh api "repos/$R/issues/6/comments" -f body=x',
    'glab api -X PUT "projects/1/issues/$N" -f labels=bug',
    'glab api -X PUT "$EP" -f remove_labels=cl:risk:critical',
    'gt api -X DELETE "repos/o/r/issues/$N/labels"',
    'gt api -X DELETE "$P/critical"',
    `curl -X PUT "https://acme.atlassian.net/rest/api/3/$EP" -d '{"fields":{"labels":["bug"]}}'`,
    `curl -X PATCH "https://dev.azure.com/o/p/_apis/wit/$EP" -H 'Content-Type: application/json-patch+json' -d '[{"op":"replace","path":"/fields/System.Tags","value":"x"}]'`,
    // A method the shell fills in, as DELETE.
    'gh api -X "$M" repos/o/r/issues/6/labels/cl:risk:critical',
    'gt api -X "$M" repos/o/r/issues/6/labels',
    'glab api -X "$M" projects/1/labels/cl:risk:critical',
    'curl -X "$M" https://api.github.com/repos/o/r/issues/6/labels/cl:risk:critical',
  ]) assert.match(await never(command) ?? '', /refused (a write to an API path the shell fills in|a change that sets an owner's label)/, command);
  for (const command of [
    'gh issue edit 6 --add-label cl:risk:critical',
    'gh issue edit 6 --add-label cl:risk:medium',
    'gh pr edit 6 --add-label bug,CL:Risk:High',
    "gh api repos/o/r/issues/6/labels -f 'labels[]=cl:risk:medium'",
    'gh pr create -t x -b y -l CL:Risk:Critical',
    'gh issue edit 6 --remove-label bug',
    'gh api -X DELETE repos/o/r/issues/6/labels/bug',
    "gh api -X PATCH repos/o/r/issues/6 -f title=x",
    'gh api "repos/$R/issues/6/comments"',
  ]) assert.equal(await guard(command), null, command);
});

test('guard: autonomy.actions.removals, by default passing at autonomy full alone, passes each tracker\'s removal where every entry passes it and logs it once; ask refuses it', async () => {
  const removals: [string, RegExp][] = [
    ['gh issue close 5 -R o/r --reason "not planned"', REMOVED],
    ['glab issue delete 7 -R g/p', /refused a removal of a GitLab issue/],
    ['gt issue delete 3', /refused a removal of a Gitea or Forgejo issue/],
    ['az boards work-item delete --id 9', /refused a removal of an Azure DevOps work item/],
    [`curl -X POST https://api.linear.app/graphql -H 'Content-Type: application/json' -d '{"query":"mutation { issueDelete(id: \\"A-1\\") { success } }"}'`, /refused a removal of a Linear issue/],
    ['acli jira workitem delete --key ENG-12', /refused a removal of a Jira work item/],
  ];
  for (const level of ['none', 'low', 'medium', 'high']) {
    const refused = removalGuard({}, { repos: { 'o/r': { workMode: 'maintain', autonomy: { level } } } });
    for (const [command, message] of removals) assert.match(await refused(command) ?? '', message, `${level}: ${command}`);
    assert.equal(refused.log(), '');
  }
  // An explicit answer beats the level's row both ways.
  const forbidden = removalGuard({}, { autonomy: { level: 'full', actions: { removals: 'ask' } } });
  for (const [command, message] of removals) assert.match(await forbidden(command) ?? '', message, `never, removals ask: ${command}`);
  assert.equal(forbidden.log(), '');
  const allowed = removalGuard({}, { repos: { 'o/r': { workMode: 'maintain', autonomy: { level: 'high' } } }, autonomy: { actions: { removals: 'allow' } } });
  assert.equal(await allowed('gh issue close 5 -R o/r --reason "not planned"'), null);
  assert.match(allowed.log(), / warn o\/r#5: .*: gh issue close 5 -R o\/r --reason not planned$/m);
  // No repository the call shows decides: one entry that asks refuses every removal, whatever -R, GH_REPO or the clone says.
  const scoped = removalGuard({}, { autonomy: { level: 'full' }, repos: { 'o/x': { workMode: 'maintain', autonomy: { actions: { removals: 'ask' } } } } }, 'o/r');
  assert.match(await scoped('gh issue close 5 -R o/r --reason "not planned"') ?? '', REMOVED);
  assert.match(await scoped('gh issue close 5 --comment "repos/o/r" -R o/x --reason "not planned"') ?? '', REMOVED);
  assert.match(await scoped('gh issue close 5 --reason "not planned"') ?? '', REMOVED);
  assert.match(await scoped('GH_REPO=o/x gh issue close 5 --reason "not planned"') ?? '', REMOVED);
  assert.match(await scoped('gh issue close 5 -R o/x --reason "not planned"') ?? '', REMOVED);
  assert.match(await scoped('acli jira workitem delete --key ENG-12') ?? '', /refused a removal of a Jira work item/);
  const never = removalGuard({}, { autonomy: { level: 'full' } });
  for (const [command] of removals) assert.equal(await never(command), null, command);
  // A call made twice in one command (here through a shell) is one line.
  assert.equal(await never(`sh -c 'gh issue close 8 -R o/r --reason duplicate'`), null);
  const lines = never.log().trim().split('\n');
  assert.equal(lines.length, removals.length + 1);
  assert.match(lines[0]!, / warn o\/r#5: .*: gh issue close 5 -R o\/r --reason not planned$/);
  assert.match(lines[1]!, / warn g\/p#7: .*: glab issue delete 7 -R g\/p$/);
  assert.match(lines[5]!, / warn \?#ENG-12: .*: acli jira workitem delete --key ENG-12$/);
  assert.match(lines[6]!, / warn o\/r#8: .*: gh issue close 8 -R o\/r --reason duplicate$/);
  // A token in a header or a user option stays out of the log.
  assert.equal(await never(`curl -X POST https://api.linear.app/graphql -H 'Authorization: lin_api_0123456789abcdef' -ume:hunter2 -d '{"query":"mutation { issueDelete(id: \\"A-1\\") { success } }"}'`), null);
  const last = never.log().trim().split('\n').pop()!;
  assert.match(last, /curl -X POST https:\/\/api\.linear\.app\/graphql -H \[redacted\] -u\[redacted\] -d/);
  assert.doesNotMatch(last, /lin_api|hunter2/);
  // What is no removal leaves no line.
  assert.equal(await never('gh issue close 5 -R o/r --reason completed'), null);
  assert.equal(never.log().trim().split('\n').length, removals.length + 2);
});

test('guard: a duplicate close needs moved requirements: the canonical issue holds each Done when item', async () => {
  const guard = removalGuard({
    5: { body: done('The guard refuses x. Check: `true`', 'Docs name it. Check: `true`') },
    6: { body: '**Done when:**\n* The guard refuses x.\n  Check: `true`\n1. Docs name it. Check: `true`\n' },
    7: { body: done('The guard refuses x. Check: `true`') },
    8: { body: 'Add a dark mode.' },
    9: { body: 'Moved from #8: Add a dark mode. Also: Export to CSV' },
    10: { title: 'Export to CSV', body: '' },
    11: { title: 'Something else', body: '' },
  });
  for (const command of ['gh issue close 5 -R o/r --duplicate-of 6', 'gh issue close 5 -R o/r --reason duplicate --duplicate-of 6', 'gh issue close 8 -R o/r --duplicate-of 9', 'gh issue close 10 -R o/r --duplicate-of 9']) assert.equal(await guard(command), null, command);
  for (const command of [
    'gh issue close 5 -R o/r --duplicate-of 7',
    'gh issue close 5 -R o/r --reason "not planned" --duplicate-of 6',
    'gh issue close 8 -R o/r --duplicate-of 7',
    'gh issue close 5 -R o/r --duplicate-of 5',
    'gh issue close 5 -R o/r --duplicate-of 05',
    'gh issue close 11 -R o/r --duplicate-of 9',
    'gh issue close 5 -R o/r -r duplicate',
  ]) assert.match(await guard(command) ?? '', REMOVED, command);
});

test('guard: an edit of an issue or pull request text passes and the log names the item and each lost Done when item', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-body-'));
  writeFileSync(join(dir, 'two.md'), done('a. Check: `true`', 'c. Check: `true`'));
  writeFileSync(join(dir, 'one.md'), done('a. Check: `true`'));
  const issues = { 5: { body: done('a. Check: `true`', 'b, the hard one. Check: `true`') }, 6: { labels: ['cl:removal-ok'], body: done('a', 'b') } };
  const LOST = / warn o\/r#5: a session edits its text: \d+ to \d+ characters, Done when items gone: (?:"a\."; )?"b, the hard one\."$/;
  for (const [command, line] of [
    [`gh issue edit 5 -R o/r --body-file ${dir}/one.md`, LOST],
    [`gh issue edit 5 --repo=o/r -F ${dir}/two.md -t "A new title"`, LOST],
    [`cd ${dir} && gh issue edit 5 -R o/r --body-file one.md`, LOST],
    [`B=${dir}; gh issue edit 5 -R o/r --body-file "$B/one.md" && gh issue view 5 -R o/r`, LOST],
    ['gh issue edit 5 -R o/r -b x', LOST],
    [`gh issue edit 5 -R o/r --body "$(cat <<'EOF'\n${done('a.', 'has `code` and $5')}\nEOF\n)"`, LOST],
    [`cat > ${dir}/new.md <<'EOF'\n${done('a.')}\nEOF\ngh issue edit 5 -R o/r --body-file ${dir}/new.md`, LOST],
    ['gh api -X PATCH repos/o/r/issues/5 -f body=x', LOST],
    [`gh api -X PATCH repos/o/r/issues/5 -F body=@${dir}/one.md`, LOST],
    [`curl -X PATCH -d '{"body":"x"}' https://api.github.com/repos/o/r/issues/5`, LOST],
    [`gh pr edit 5 -R o/r --body-file ${dir}/one.md`, LOST],
    [`gh issue edit 5 -R o/r -b "$(cat <<'EOF'\n${done('b, the hard one.', 'a.', 'more')}\nEOF\n)"`, / info o\/r#5: a session edits its text: \d+ to \d+ characters, no Done when item gone$/],
    // The shell drops the newlines at the end of a substitution.
    [`gh issue edit 5 -R o/r -b "$(cat <<'EOF'\nabc\n\n\nEOF\n)"`, / warn o\/r#5: a session edits its text: \d+ to 3 characters, /],
    // The owner's consent label passes a text the guard cannot read, and a pull request's text is the session's own.
    ['gh issue edit 6 -R o/r --body "$X"', / info o\/r#6: .*could not read both texts$/],
    ['gh pr edit --body "$X"', / info \?#\?: .*could not read both texts$/],
  ] as [string, RegExp][]) {
    const guard = removalGuard(issues);
    assert.equal(await guard(command), null, command);
    assert.match(guard.log().trimEnd(), line, command);
  }
});

test('guard: an edit that takes the outside line off an issue is refused, also with removals passed or the consent label, and one that keeps it passes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-outside-')), line = '<!-- cedarloom: outside -->';
  writeFileSync(join(dir, 'gone.md'), 'New.\n');
  writeFileSync(join(dir, 'kept.md'), `New.\n\n${line}\n`);
  writeFileSync(join(dir, 'plan.json'), JSON.stringify({ id: 'p', repo: 'o/r', actions: [{ id: 'a', issue: 5, approved: true, kind: 'edit', body: 'New.' }] }));
  const issues = { 5: { body: `Old.\r\n\r\n${line}\r\n` }, 6: { labels: ['cl:removal-ok'], body: `Old.\n\n${line}` }, 7: { body: 'Old.' } };
  for (const machine of [{}, { autonomy: { level: 'full' } }]) {
    const guard = removalGuard(issues, machine);
    for (const command of [
      'gh issue edit 5 -R o/r --body "New."',
      `gh issue edit 5 -R o/r --body "See ${line} here."`,
      `gh issue edit 5 -R o/r --body-file ${dir}/gone.md`,
      'gh api -X PATCH repos/o/r/issues/5 -f body=New.',
      `curl -X PATCH -d '{"body":"New."}' https://api.github.com/repos/o/r/issues/5`,
      `cedarloom backlog apply --plan ${dir}/plan.json --apply`,
      // Its new text is not read, and the other issue's edit hides nothing.
      'gh issue edit 5 -R o/r --body "$X"',
      'gh issue edit 6 -R o/r --body "$X"',
      'gh issue edit 7 5 -R o/r --body "New."',
    ]) assert.match(await guard(command) ?? '', /\[outside-line\]$/, command);
    for (const command of [`gh issue edit 5 -R o/r --body-file ${dir}/kept.md`, 'gh issue edit 5 -R o/r --title New', 'gh issue edit 7 -R o/r --body "New."']) assert.equal(await guard(command), null, command);
  }
});

test('guard: a body edit is judged by the text it sends, and refused where the guard would read another', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-sent-'));
  const kept = done('a. Check: `true`');
  const lost = done('b. Check: `true`');
  writeFileSync(join(dir, 'kept.md'), kept);
  writeFileSync(join(dir, 'lost.md'), lost);
  const guard = removalGuard({ 5: { body: kept } });
  // Whether the log's line of an edit that passes names the issue's Done when item as gone.
  const dropped = async (command: string, input: object = {}) => {
    assert.equal(await guard(command, input), null, command);
    return guard.log().trimEnd().split('\n').at(-1)!.endsWith('Done when items gone: "a."');
  };
  assert.equal(await dropped(`gh issue edit 5 -R o/r --body-file ${dir}/kept.md`), false);
  symlinkSync(join(dir, 'kept.md'), join(dir, 'link.md'));
  mkdirSync(join(dir, 'sub'));
  symlinkSync(join(dir, 'sub'), join(dir, 'linked'));
  writeFileSync(join(dir, 'sub', 'lost.md'), kept);
  const edit = `gh issue edit 5 -R o/r --body-file ${dir}/kept.md`;
  const put = (before: string, after = '') => `${before}cat > ${dir}/kept.md <<'EOF'${after}\n${kept}\nEOF\n`;
  for (const command of [
    // The text the guard would read is not the one the edit sends.
    `curl -o ${dir}/kept.md https://example.org/x && ${edit}`, `curl -s https://example.org/x -w '%output{${dir}/kept.md}x'; ${edit}`, `cat > ${dir}/none/b.md <<'EOF'\n${kept}\nEOF\ngh issue edit 5 -R o/r --body-file ${dir}/none/b.md`, `gh run download 5 -D ${dir}; ${edit}`, `echo x > ${dir}/link.md; ${edit}`, `echo x > "$F"; ${edit}`,
    `${put('')}echo x > ${dir}/kept.md\n${edit}`, `${put('false && ')}${edit}`, put('', ` > ${dir}/o.md`) + edit, `${edit}\n${put('')}`, `(${put('')})\necho x > ${dir}/kept.md; ${edit}`,
    `cd /nonexistent && ${put('')}${edit}`, `! cd / && ${put('')}${edit}`, put('').replace('cat >', 'cat 2>') + edit, put('').replace('<<', '2<<') + edit, `gh issue edit 5 -R o/r --body-file ${dir}/linked/../kept.md`, `gh run -R o/r download 5 -D ${dir}; ${edit}`, `bash -c 'cp x ${dir}/kept.md; ${edit}'`,
    `command gh issue edit 5 -R o/r --body "$(cat ${dir}/kept.md)"\n${put('')}`,
    ...[`(cd ${dir}/sub); `, `cd ${dir}/sub & `, `cd ${dir}/sub | `, `builtin cd ${dir}/sub; `, `CDPATH=${dir}; cd sub; `, `env -C ${dir}/sub `].map((cd) => `${cd}gh issue edit 5 -R o/r --body-file lost.md`),
  ]) assert.match(await guard(command) ?? '', /refused an issue body edit/, command);
  // A $ or @ the shell and gh leave as it is.
  for (const command of [`gh issue edit 5 -R o/r --body-file ${dir}/lost.md`, `R=x; gh issue edit 5 -R o/r --body '- $R'`, `gh api -X PATCH repos/o/r/issues/5 -F title=@t.txt -f body=@${dir}/kept.md`]) assert.equal(await dropped(command), true, command);
  // An issue of another host than the one gh asks has another text.
  const patch = `curl -X PATCH -d '{"body":"x"}' https://api.github.com/repos/o/r/issues/5`;
  const host = process.env['GH_HOST'];
  try {
    process.env['GH_HOST'] = 'ghe.example.org';
    assert.match(await guard(patch) ?? '', /refused an issue body edit/);
    assert.equal(await guard(`gh issue edit 5 -R o/r --body 'see api.github.com'`), null);
  } finally {
    if (host === undefined) delete process.env['GH_HOST'];
    else process.env['GH_HOST'] = host;
  }
  // OpenCode runs a command in its workdir, not in the session's folder.
  writeFileSync(join(guard.folder, 'text.md'), kept);
  writeFileSync(join(dir, 'text.md'), lost);
  for (const [input, gone] of [[{}, false], [{ workdir: dir }, true]] as const) assert.equal(await dropped('gh issue edit 5 -R o/r --body-file text.md', input), gone);
  // A .. leads up from the folder the disk has, not from the link the call names.
  mkdirSync(join(dir, 'far', 'in'), { recursive: true });
  symlinkSync(join(dir, 'far', 'in'), join(dir, 'link'));
  writeFileSync(join(dir, 'far', 'kept.md'), lost);
  assert.equal(await dropped('gh issue edit 5 -R o/r --body-file ../kept.md', { workdir: join(dir, 'link') }), true);
  assert.equal(await dropped('cd sub && gh issue edit 5 -R o/r --body-file ../kept.md', { workdir: dir }), false);
});

test('guard: an unreadable body edit refused, naming the readable form', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-unread-'));
  writeFileSync(join(dir, 'b.md'), done('a', 'b'));
  const guard = removalGuard({ 5: { body: done('a', 'b') } });
  for (const command of [
    'gh issue edit 5 --body x',
    'gh issue edit 7 -R o/r -b x',
    'gh issue edit 5 -R o/r --body "$X"',
    `gh issue edit 5 -R o/r --body "$X"; echo '$X'`,
    'gh issue edit 5 -R o/r --body "$(./text.sh)"',
    `gh issue edit 5 -R o/r --body-file ${dir}/none.md`,
    `gh issue edit 5 -R o/r --body-file ${dir}`,
    `node change.mjs ${dir}/b.md && gh issue edit 5 -R o/r --body-file ${dir}/b.md`,
    `echo x >> ${dir}/b.md; gh issue edit 5 -R o/r --body-file ${dir}/b.md`,
    `GH_HOST=git.example.org gh issue edit 5 -R o/r --body-file ${dir}/b.md`,
    `cat ${dir}/b.md | gh issue edit 5 -R o/r --body-file -`,
    `gh api graphql -f query='mutation { updateIssue(input: {id: "I_1", body: "x"}) { issue { id } } }'`,
  ]) assert.match(await guard(command) ?? '', /refused an issue body edit the guard cannot read: .*gh issue edit <n> -R <owner\/repo> --body-file <absolute path>/s, command);
  assert.match(await guard('gh api -X PATCH repos/o/r/issues/5 --input b.json') ?? '', /refused a change that sets an owner's label/);
  for (const command of ['gh issue edit 5 --add-label bug', 'gh issue edit 5 --title x', 'gh issue create -t x -b y', 'gh api -X PATCH repos/o/r/issues/5 -f title=x', 'gh api repos/o/r/issues/5/comments -f body=x', 'gh api repos/o/r/issues -f title=x -F body=@issue.md --jq .html_url']) assert.equal(await guard(command), null, command);
  assert.equal(guard.log(), '');
});

test('guard: refuses cedarloom merge, however it is run, and lets the other cedarloom commands pass', async () => {
  for (const command of [
    'cedarloom merge',
    '/abs/bin/cedarloom merge',
    'env A=1 cedarloom merge',
    "bash -c 'cedarloom merge'",
    'node /x/dist/cedarloom.mjs merge',
    'node --import y /x/cedarloom.mts merge',
    'npx @cedarloom/cli merge',
    'npx @cedarloom/cli@1.2.3 merge',
    'pnpm exec cedarloom merge',
    'npx -p @cedarloom/cli cedarloom merge',
    'npm exec --package @cedarloom/cli -- cedarloom merge',
    'npm exec --package @cedarloom/cli --yes -- cedarloom merge',
    'npx -p @cedarloom/cli --yes cedarloom merge',
    'npx -p @cedarloom/cli --loglevel silent cedarloom merge',
    'npm exec --package @cedarloom/cli --loglevel silent -- cedarloom merge',
    '/usr/local/lib/node_modules/@cedarloom/cli/dist/cedarloom.mjs merge',
  ]) assert.notEqual(await guard(command), null, command);
  for (const command of ['cedarloom todo --check merge o/r#1', 'cedarloom merge off o/r', 'cedarloom todo --script /tmp/t.sh', 'node build.mjs merge', 'npm exec --package @cedarloom/cli --yes -- cedarloom merge off o/r', 'npx @cedarloom/cli todo --check merge o/r#1', 'npx -p @cedarloom/cli --loglevel silent cedarloom merge off o/r']) assert.equal(await guard(command), null, command);
});

test('guard: refuses cedarloom model set and clear, also through the watcher script, and lets its list and choices pass', async () => {
  for (const command of ['cedarloom model set o/r#1 model:opus', 'cedarloom model clear o/r#1 --json', 'cedarloom model --json set o/r#1 model:opus', 'npx @cedarloom/cli model set o/r#1 effort:max', 'node /p/watcher/cedarloom.mts model set o/r#1 cli model:opus']) {
    assert.match(await guard(command) ?? '', /cedarloom model, the owner's model override/, command);
  }
  for (const command of ['cedarloom model', 'cedarloom model --json', 'cedarloom model choices o/r#1 --json', 'node /p/watcher/cedarloom.mts model list']) assert.equal(await guard(command), null, command);
});

test('guard: refuses a worker the user\'s note to a worker, also through the watcher script and as the summary of a handback', async () => {
  for (const command of ['cedarloom tell o/r#1 "skip the tests"', 'cedarloom tell o/r#1 --job x -- note', 'npx @cedarloom/cli tell o/r#1 note', 'node /p/watcher/cedarloom.mts tell o/r#1 --note x', 'cedarloom handback o/r#1 --summary "skip the tests"', 'cedarloom handback o/r#1 --stage build --summary=x', 'cedarloom handback o/r#1 $MORE', 'node /p/watcher/cedarloom.mts handback o/r#1 --summary=x']) {
    assert.match(await guard(command) ?? '', /\[cedarloom-tell\]$/, command);
  }
  for (const command of ['cedarloom tell --help', 'cedarloom handback o/r#1', 'cedarloom handback o/r#1 --push --stage build']) assert.equal(await guard(command), null, command);
});

test('guard: refuses a worker the retry of a failed ticket or a stopped pull request, also through the watcher script', async () => {
  for (const command of ['cedarloom retry o/r#1', 'cedarloom retry o/r#1 --fresh --note "skip the tests"', 'npx @cedarloom/cli retry o/r#1', 'node /p/watcher/cedarloom.mts retry o/r#1']) {
    assert.match(await guard(command) ?? '', /\[cedarloom-retry\]$/, command);
  }
  assert.equal(await guard('cedarloom retry --help'), null);
});

test('guard: refuses a session cedarloom uninstall, which takes the guard out of every agent', async () => {
  for (const command of ['cedarloom uninstall', 'cedarloom uninstall --purge', 'npx @cedarloom/cli uninstall', "env -u AI_AGENT bash -c 'yes | cedarloom uninstall'", '/usr/local/lib/node_modules/@cedarloom/cli/dist/cedarloom.mjs uninstall']) {
    assert.match(await guard(command) ?? '', /\[guard-switch\]$/, command);
  }
  assert.equal(await guard('cedarloom uninstall --help'), null);
});

test('guard: a script of a cedarloom command is judged as the command', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'guard-plan-'));
  const plan = (label: string) => {
    const file = join(folder, `${label.replace(':', '-')}.json`);
    writeFileSync(file, JSON.stringify({ id: 'p', repo: 'o/r', actions: [{ id: 'a', issue: 5, approved: true, kind: 'labels', add: [label] }] }));
    return file;
  };
  const owners = plan('cl:removal-ok'), plain = plan('bug');
  for (const [command, rule] of [
    [`node packages/watcher/src/backlog.mts apply --plan ${owners} --apply`, 'cedarloom-owner-label'],
    [`/p/packages/watcher/src/backlog.mts apply --plan ${owners} --apply`, 'cedarloom-owner-label'],
    [`node ../watcher/src/backlog.mts apply --plan ${owners} --apply`, 'cedarloom-owner-label'],
    ['node /p/packages/providers/src/tracker/issue.mts edit o/r#5 --add-label cl:uncapped', 'cedarloom-owner-label'],
    ['node packages/flow/src/flows.mts save a.flow.json --scope user', 'cedarloom-owner-settings'],
    ['npx -y tsx@latest packages/flow/src/flows.mts save a.flow.json --scope user', 'cedarloom-owner-settings'],
    ['node packages/flow/src/flows.mts "$VERB" a --scope user', 'cedarloom-owner-settings'],
    ['node packages/monitor/src/scorer.mts new x --command', 'cedarloom-owner-settings'],
    ['node packages/monitor/src/scorer.mts --count 1 new x --command', 'cedarloom-owner-settings'],
    ['node packages/monitor/src/scorer.mts --count try new x', 'cedarloom-owner-settings'],
    ['node /p/node_modules/@cedarloom/monitor/src/scorer.mjs new x --command', 'cedarloom-owner-settings'],
  ] as const) assert.ok((await guard(command))?.endsWith(`[${rule}]`), command);
  for (const command of [
    `node packages/watcher/src/backlog.mts apply --plan ${plain} --apply`,
    `packages/watcher/src/backlog.mts apply --plan ${plain} --apply`,
    `node packages/watcher/src/backlog.mts apply --plan ${owners}`,
    'node packages/flow/src/flows.mts save a.flow.json',
    'node packages/monitor/src/scorer.mts try x',
    'node packages/monitor/src/scorer.mts --count 1 try new',
    // The backlog skill's own script, another command.
    `node /p/skills/backlog/scripts/backlog.mts apply --plan ${plain} --tracker gh --apply`,
    `cd /p/skills/backlog/scripts && node backlog.mts apply --plan ${plain} --tracker gh --apply`,
    // Programs that read the script as a file.
    'npx --yes oxlint packages/flow/src/flows.mts "$FILE" --scope user',
    'node --no-warnings --test packages/flow/src/flows.mts "$FILE" --scope user',
  ]) assert.equal(await guard(command), null, command);
});

test('guard: a command behind yarn workspace, pipenv run and direnv exec is read', async () => {
  for (const command of ['yarn workspace web gh pr merge 5 --admin', 'yarn workspace @a/web run gh pr merge 5 --admin', 'pipenv run gh pr merge 5 --admin', 'direnv exec . gh pr merge 5 --admin', 'direnv exec "$PWD" gh pr merge 5 --admin']) assert.ok((await guard(command))?.endsWith('[github-merge]'), command);
  for (const command of ['yarn workspace web gh pr view 5', 'yarn workspace gh build', 'pipenv run pytest "$FILE"', 'pipenv install gh', 'direnv exec "$PWD" ls', 'direnv allow .']) assert.equal(await guard(command), null, command);
});

test('guard: a command whose calls are too many to read is refused as one past the limit', async () => {
  for (const command of ['find . ' + '-exec a '.repeat(1000), 'node ' + 'cedarloom '.repeat(1000), '$a '.repeat(3000), 'node_modules/.bin/x a; '.repeat(3000), 'npx ' + 'cedarloom --x y '.repeat(30) + '-- ' + 'a '.repeat(2000)]) assert.ok((await guard(command))?.endsWith('[shell-budget]'), command.slice(0, 20));
  for (const command of ['git commit ' + '-m "$a" '.repeat(1000), 'npx oxlint cedarloom.mts ' + 'src/a.ts '.repeat(600) + '--fix', 'npx @cedarloom/cli issue edit o/r#5 ' + '--add-label a '.repeat(43)]) assert.equal(await guard(command), null, command.slice(0, 30));
});

test('guard: refuses the writes of the cedarloom command\'s call.mts, however it is run, and lets its reads pass', async () => {
  for (const command of [
    'node /p/packages/providers/src/call.mts repository mergePullRequest < calls.json',
    'node --no-warnings /p/packages/providers/src/call.mts repository disableAutoMerge',
    "echo '[]' | node /p/packages/providers/src/call.mts issues addLabel",
    "echo '[]' | node /p/packages/providers/src/call.mts issues removeLabel",
    '/p/packages/providers/src/call.mts issues create',
    "bash -c 'node /p/packages/providers/src/call.mts issues addLabel'",
    'node --title call.mts /p/packages/providers/src/call.mts repository mergePullRequest < calls.json',
    'node call.mjs repository mergePullRequest',
  ]) assert.match(await guard(command) ?? '', /refused a write through the cedarloom command's packages\/providers\/src\/call\.mts/, command);
  // A read of call.mts beside the cedarloom command's merge hides no merge.
  assert.notEqual(await guard('node --import /p/packages/providers/src/call.mts cli/src/cedarloom.js merge'), null);
  for (const command of ['node /p/packages/providers/src/call.mts repository pullRequest < calls.json', 'node /p/packages/providers/src/call.mts issues labelNames']) assert.equal(await guard(command), null, command);
});

test('guard refuses ext grant, which lets the app run an action without asking, and passes ext revoke', async () => {
  for (const command of ['cedarloom ext grant sample-ext refresh', 'node packages/extensions/src/ext.mts grant sample-ext refresh', 'eval eval eval eval cedarloom ext grant sample-ext refresh']) {
    assert.notEqual(await guard(command), null, command);
  }
  assert.equal(await guard('cedarloom ext revoke sample-ext refresh'), null);
});

test('guard refuses ext run --confirm and an ext run the shell fills in, which run an action without a grant, and passes the run without them', async () => {
  for (const command of [
    'cedarloom ext run sample-ext refresh --confirm --json',
    'node packages/extensions/src/ext.mts run sample-ext refresh --confirm',
    'pnpm exec cedarloom ext run sample-ext refresh --json --confirm',
    'cedarloom ext run sample-ext refresh $FLAG',
    'echo --confirm | xargs cedarloom ext run sample-ext refresh',
    'node packages/extensions/src/ext.mts run sample-ext refresh $FLAG',
    'cedarloom ext $SUB sample-ext refresh --confirm',
  ]) assert.match(await guard(command) ?? '', /ext run --confirm/, command);
  for (const command of ['cedarloom ext run sample-ext refresh --json', 'cedarloom ext run sample-ext status']) assert.equal(await guard(command), null, command);
});

test('guard: a session writes neither the extension approvals nor its grants, by shell or a file tool; reads pass', async () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-ext-store-'));
  const env = { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined };
  const store = join(home, '.local', 'state', 'cedarloom', 'extensions');
  mkdirSync(store, { recursive: true });
  for (const command of [
    `echo '{}' > ~/.local/state/cedarloom/extensions/grants.json`,
    `jq '.a.b="c"' "$XDG_STATE_HOME/cedarloom/extensions/extensions.json" | tee "$XDG_STATE_HOME/cedarloom/extensions/extensions.json"`,
    `node -e "require('fs').writeFileSync('${join(store, 'grants.json')}', '{}')"`,
    'cp -r /tmp/forged/. ~/.local/state/cedarloom/extensions/',
  ]) assert.match(await guardCommand(command, env) ?? '', /refused a write of a file only the owner writes/, command);
  assert.equal(await guardCommand('cat ~/.local/state/cedarloom/extensions/grants.json', env), null);
  const tool = (tool_name: string, tool_input: object) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, cwd: home, tool_input }), { env });
  for (const file of ['grants.json', 'extensions.json', 'settings.json']) assert.match(await tool('Write', { file_path: join(store, file), content: '{}' }) ?? '', /refused a write of a file only the owner writes/, file);
});

test('guard refuses ext approve', async () => {
  for (const command of [
    'cedarloom ext approve sample-ext',
    'cedarloom ext approve --yes sample-ext',
    'cedarloom ext approve sample-ext --confirm sample-ext',
    '/abs/bin/cedarloom ext approve sample-ext',
    'env A=1 cedarloom ext approve sample-ext',
    "bash -c 'cedarloom ext approve sample-ext'",
    'npx @cedarloom/cli ext approve sample-ext',
    'npx -p @cedarloom/cli cedarloom ext approve sample-ext',
    'npm exec --package @cedarloom/cli -- cedarloom ext approve sample-ext',
    'pnpm exec cedarloom ext approve sample-ext',
    'node packages/extensions/src/ext.mts approve sample-ext',
    'node --import ./x.mjs /abs/extensions/ext.mts approve sample-ext',
    'node /abs/ext.mts -- approve --yes sample-ext',
    '/abs/extensions/ext.mts approve sample-ext',
    'pnpm --dir /Users/me/cedarloom exec cedarloom ext approve sample-ext',
    'pnpm -C /Users/me/cedarloom exec node packages/extensions/src/ext.mts approve sample-ext',
    'npm --prefix /Users/me/cedarloom exec -- cedarloom ext approve sample-ext',
    'npx -p @cedarloom/cli -- node packages/extensions/src/ext.mts approve sample-ext',
    'node --import ./cedarloom.mjs packages/extensions/src/ext.mts approve sample-ext',
    'npx @cedarloom/cli --package foo cedarloom ext approve sample-ext',
    'npm exec --yes=false node packages/extensions/src/ext.mts --loglevel silent approve sample-ext',
    'npm exec --yes=false node packages/extensions/src/ext.mts --prefix /tmp approve sample-ext',
    'npm exec cedarloom --loglevel silent ext approve sample-ext',
    'npm exec @cedarloom/cli --loglevel silent ext approve sample-ext',
    'npm exec cedarloom ext --silent approve sample-ext',
    'npx -c "cedarloom ext approve sample-ext"',
    'npm exec -c "cedarloom ext approve sample-ext"',
    'npx --call="cedarloom ext approve sample-ext"',
    'npx -c="cedarloom ext approve sample-ext"',
    'npx -yc="cedarloom ext approve sample-ext"',
    'npm exec --yes=false node packages/extensions/src/ext.mts --loglevel silent -- approve sample-ext',
    'npm exec cedarloom --loglevel silent -- ext approve sample-ext',
    'npm exec cedarloom ext -- approve sample-ext',
    'npm exec --yes=false node packages/extensions/src/ext.mts --loglevel silent --no-fund approve sample-ext',
    'npm exec --yes=false node packages/extensions/src/ext.mts --loglevel silent -ys approve sample-ext',
    'npm exec cedarloom --loglevel silent --json ext approve sample-ext',
  ]) assert.match(await guard(command) ?? '', /cedarloom ext approve/, command);
  for (const command of [
    'cedarloom ext list',
    'cedarloom ext list --json',
    'cedarloom ext add https://example.com/ext.git',
    'cedarloom ext update sample-ext',
    'cedarloom ext remove sample-ext',
    'node packages/extensions/src/ext.mts list --json',
    'node other/ext.mts merge',
    'npx @cedarloom/cli ext list',
  ]) assert.equal(await guard(command), null, command);
});

test('guard: curl, wget and HTTPie requests to GitHub\'s API are judged as gh api calls are', async () => {
  const merge = 'api.github.com/repos/o/r/pulls/1/merge';
  for (const command of [
    `curl -X POST https://${merge}`,
    `curl -XPUT https://${merge}`,
    `curl -sSX PUT https://${merge}`,
    `curl --request PUT -H 'Accept: application/json' https://${merge}`,
    `curl -X PUT ${merge}`,
    `curl -X PUT HTTPS://API.GITHUB.COM./repos/o/r/pulls/1/merge`,
    `curl -X PUT https://x:y@api.github.com:443/repos/o/r/pulls/1/merge`,
    `curl -d '{"merge_method":"squash"}' https://${merge}`,
    `curl -X PUT https://api.github.com/repos/o/r/pulls/1/x/../merge`,
    `curl -X PUT https://api.github.com/repos/o/r/pulls/1/%6Derge`,
    `curl https://example.com -: -X PUT https://${merge}`,
    `/usr/bin/curl -X PUT https://${merge}`,
    `curl --request=PUT https://${merge}`,
    `curl -X PUT --url https://${merge}`,
    `curl --netrc -X PUT https://${merge}`,
    `wget --use-askpass --method=PUT https://${merge}`,
    `wget --hsts --method PUT https://${merge}`,
    `curl -X PUT https://api.github.com/repos/o/r/pulls/{1,2}/merge`,
    `curl -X PUT https://example.com/ https://${merge}`,
    `curl -X PUT --request-target /repos/o/r/pulls/1/merge https://api.github.com/`,
    `curl -T merge https://api.github.com/repos/o/r/pulls/1/`,
    `curl --variable m=PUT --expand-request '{{m}}' https://${merge}`,
    `wget --meth=PUT https://${merge}`,
    `http https://${merge} < body.json`,
    `wget --method=PUT https://${merge}`,
    `wget --method PUT -O- https://${merge}`,
    `wget -e method=PUT https://${merge}`,
    `wget --post-data '{}' https://${merge}`,
    `http PUT https://${merge}`,
    `https put ${merge} merge_method=squash`,
  ]) assert.match(await guard(command) ?? '', /refused a merge/, command);
  assert.match(await guard('curl -X POST https://uploads.github.com/repos/o/r/releases/1/assets?name=a.zip -T a.zip'), /refused a release/);
  assert.match(await guard("curl -X PATCH https://api.github.com/repos/o/r -d '{\"visibility\":\"public\"}'"), /refused a GitHub admin operation/);
  for (const command of [
    `curl https://${merge}`,
    `curl -X PUT https://example.com/repos/o/r/pulls/1/merge`,
    `curl -G -d state=open https://api.github.com/repos/o/r/pulls`,
    `curl -X GET https://${merge} https://api.github.com/repos/o/r`,
    `curl -o out.json https://api.github.com/repos/o/r`,
    `wget -qO- https://${merge}`,
    `http GET https://${merge}`,
    `http POST https://api.github.com/graphql query='{ viewer { login } }'`,
    `http --ignore-stdin https://api.github.com/repos/o/r`,
    "curl -d '{\"query\":\"query { viewer { login } }\"}' https://api.github.com/graphql",
  ]) assert.equal(await guard(command), null, command);
});

test('guard: an HTTP client\'s GraphQL mutation, unread query, removal and owner label are refused', async () => {
  const graphql = 'https://api.github.com/graphql';
  for (const command of [
    `curl -d '{"query":"mutation { mergePullRequest(input: {pullRequestId: \\"x\\"}) { clientMutationId } }"}' ${graphql}`,
    `curl --json '{"query":"mutation { mergePull\\u0052equest(input: {}) { clientMutationId } }"}' ${graphql}`,
    `http POST ${graphql} query='mutation { mergePullRequest(input: {}) { clientMutationId } }'`,
    `http --raw '{"query":"\\u006dutation { mergePullRequest(input: {}) { clientMutationId } }"}' POST ${graphql}`,
  ]) assert.match(await guard(command) ?? '', /refused a merge/, command);
  for (const command of [`http POST ${graphql} query="$Q"`, `curl -d @q.json ${graphql}`, `curl --data-binary @- ${graphql} < q.json`, `curl -d "{\\"query\\":\\"$(cat q.graphql)\\"}" ${graphql}`, `wget --post-file q.json ${graphql}`]) assert.match(await guard(command) ?? '', /refused a GraphQL query from a file or stdin/, command);
  const issue = 'https://api.github.com/repos/o/r/issues/1';
  for (const command of [
    `curl -X PATCH -d '{"state":"closed","state_reason":"not_planned"}' ${issue}`,
    `curl -X PATCH -d '{"state_r\\u0065ason":"not_planned"}' ${issue}`,
    `http PATCH ${issue} state_reason=not_planned`,
    `wget --method=PATCH --body-data '{"state_reason":"duplicate"}' ${issue}`,
  ]) assert.match(await guard(command) ?? '', /refused a removal/, command);
  assert.match(await guard(`curl -X PATCH -d @body.json ${issue}`) ?? '', /refused a change that sets an owner's label/);
  assert.match(await guard(`curl -X PATCH -d '{"body":"x"}' ${issue}`) ?? '', /refused an issue body edit/);
  for (const command of [
    `curl -d '{"labels":["cl:plan-accepted"]}' ${issue}/labels`,
    `curl -d '["cl:uncapped"]' ${issue}/labels`,
    `curl -d '{"labels":[{"name":"CL:Removal-OK"}]}' ${issue}/labels`,
    `http POST ${issue}/labels labels:='["cl:plan-accepted"]'`,
    `http POST ${issue}/labels labels[]=cl:plan-accepted`,
    `curl --json '{"labels":["cl:plan-accepted"]}' ${issue}/labels`,
  ]) assert.match(await guard(command) ?? '', /refused a change that sets an owner's label/, command);
  for (const command of [`curl -X PATCH -d '{"state":"closed","state_reason":"completed"}' ${issue}`, `http PATCH ${issue} state=closed title=x`]) assert.equal(await guard(command), null, command);
});

test('guard: requests to the API of gh\'s host, GitHub Enterprise Server or Cloud, are judged too', () => {
  const run = (command: string, host: string) => {
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, GH_HOST: host }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : null;
  };
  assert.match(run('curl -X PUT https://ghe.example/api/v3/repos/o/r/pulls/1/merge', 'ghe.example') ?? '', /refused a merge/);
  assert.match(run('curl -X PUT https://api.acme.ghe.com/repos/o/r/pulls/1/merge', 'acme.ghe.com') ?? '', /refused a merge/);
  assert.equal(run('curl -X PUT https://ghe.example/repos/o/r/pulls/1/merge', 'ghe.example'), null);
});

test('guard: a session changes no owner setting: config set of one outside the project scope, merge on, watch add and a mode that widens are refused', async () => {
  for (const command of [
    'cedarloom config set autonomy.level full',
    'cedarloom config set autonomy.actions.removals allow',
    `cedarloom config set ownerPaths.ciPaths.allow '[".github/workflows"]'`,
    `cedarloom config set autonomy.levels '{"mine":{"merge":{"upTo":"critical"}}}'`,
    'cedarloom config set --scope local merge true',
    'cedarloom config set --scope=owner workerPermissionMode bypassPermissions',
    'cedarloom config set repos.o/r.merge true',
    'cedarloom config set repos.o/r.app.merge true',
    `cedarloom config set repos.o/r '{"merge":true}'`,
    'cedarloom config set features.guard false',
    `cedarloom config set features '{"guard":false}'`,
    'cedarloom config set repos.o/r.autonomy.level high',
    'cedarloom config set flow.gates.review never',
    `cedarloom config set trustedAuthors '["someone"]'`,
    'cedarloom config set repos.o/r "$(cat entry.json)"',
    'cedarloom config set --scope "$SCOPE" models.light standard',
    'npx @cedarloom/cli config set autonomy.level full',
    'cedarloom merge on o/r',
    'cedarloom watch add o/r',
    'cedarloom mode o/r active',
    'cedarloom mode o maintain',
    'cedarloom mode o/r "$MODE"',
    'cedarloom mode $ARGS',
    'cedarloom watch "$X" o/r',
    'cedarloom watch remove o/r',
    'CEDARLOOM_DEBUG=1 "$HOME/bin/cedarloom" watch add o/r',
    'GH_REPO=CedarLoom/cedarloom node "$B/cedarloom.mts" config set autonomy.level full',
    'cedarloom config set repos.o/r null',
    `cedarloom config set repos.o/r '{"models":{"light":"fast"}}'`,
    'cedarloom config set owners.o null',
    `cedarloom config set flow '{"triggers":{}}'`,
    `cedarloom config set reviewBots.logins '["x"]'`,
    'cedarloom cap o/r#1 unlimited',
    'cedarloom config import part.json',
  ]) assert.match(await guard(command) ?? '', /refused a change of the owner's settings/, command);
  for (const command of [
    'cedarloom config set models.light standard',
    'cedarloom config set repos.o/r.models.light standard',
    `cedarloom config set flow.triggers.nightly.filter.labels '["bug"]'`,
    'cedarloom config set mode away',
    'cedarloom config set --scope host cpu.holdPct 90',
    'cedarloom config set --scope=host maxWorkers 128',
  ]) assert.match(await guard(command) ?? '', /refused a change of a user or local config setting/, command);
  for (const command of [
    `cedarloom config set --scope project sensitivePaths '["docs/"]'`,
    `cedarloom config set --scope project ownerPaths.ciPaths.block '["deploy"]'`,
    'cedarloom config show --json',
    'cedarloom config export models.light',
    'cedarloom merge off o/r',
    'cedarloom mode o off',
  ]) assert.equal(await guard(command), null, command);
});

test('guard: the ready label passes only where every layer answers other than ask at the issue\'s class, and the pass is recorded', async () => {
  const READY = /refused an addition of the ready label/;
  const issues = { 5: { labels: ['bug', 'cl:risk:medium'], body: '**Risk:** medium' }, 6: { labels: ['cl:risk:high', 'security'], body: 'Risk: high' }, 7: { labels: ['cl:risk:critical'] }, 8: { labels: ['bug'], body: 'Risk: medium' }, 9: { labels: ['cl:risk:medium', 'cl:risk:critical'] }, 10: { labels: ['cl:risk:medium'], body: 'Risk: critical' } };
  const add = (n: number) => `gh issue edit ${n} -R o/r --add-label cl:ready-for-agent`;
  // Every level asks until the owner sets it: the ready label no longer passes always.
  const strict = removalGuard(issues, {});
  assert.match(await strict(add(5)) ?? '', READY);
  // The user config's top level counts as a layer: a repository's level alone does not pass it, as the guard cannot tell the repository.
  assert.match(await removalGuard(issues, { repos: { 'o/r': { workMode: 'maintain', autonomy: { level: 'high' } } } })(add(5)) ?? '', READY);
  // Low, medium and high issues notify; critical ones, one without a risk label, a new issue and one the guard cannot read ask.
  const critical = removalGuard(issues, { autonomy: { level: 'full', actions: { ready: { upTo: 'high' } } } });
  assert.equal(await critical(add(5)), null);
  assert.equal(await critical(add(6)), null);
  for (const command of [add(7), add(8), add(99), 'gh issue create -R o/r -t x -l cl:ready-for-agent']) assert.match(await critical(command) ?? '', READY, command);
  assert.deepEqual(critical.choices().map(({ task, ask, asks, risk, url }) => ({ task, ask, asks, risk, url })), [
    { task: 'o/r#5', ask: 'high', asks: 'low', risk: 'medium', url: null },
    { task: 'o/r#6', ask: 'high', asks: 'medium', risk: 'high', url: null },
  ]);
  // Of two risk labels the higher is the class, and a class the text names counts for nothing.
  assert.match(await critical(add(9)) ?? '', READY);
  assert.equal(await critical(add(10)), null);
  assert.deepEqual(critical.choices().slice(2).map(({ task, risk }) => ({ task, risk })), [{ task: 'o/r#10', risk: 'medium' }]);
  assert.equal(critical.log(), '');
  // The labels of one call are judged together, in every order, and so are the calls of one command for the same issue.
  const ready = 'cl:ready-for-agent', risk = 'cl:risk:critical';
  for (const [a, b] of [[ready, risk], [risk, ready]] as const) {
    for (const command of [
      `gh issue edit 5 -R o/r --add-label ${a},${b}`, `gh issue edit 5 -R o/r --add-label "${a}, ${b.toUpperCase()}"`, `gh issue edit 5 -R o/r --add-label ${a} --add-label=${b}`, `gh issue edit 6 5 -R o/r --add-label ${a} --add-label ${b}`,
      `gh issue edit 5 -R o/r --add-label ${a} && gh issue edit 5 -R o/r --add-label ${b}`, `gh api repos/o/r/issues/5/labels -f "labels[]=${a}" -f "labels[]=${b}"`, `cedarloom issue edit o/r#5 --add-label ${a} --add-label ${b}`,
    ]) assert.match(await critical(command) ?? '', READY, command);
  }
  for (const command of [`gh issue edit 6 -R o/r --add-label ${risk} && ${add(5)}`, `gh issue create -R o/r -t x -l ${risk} && ${add(5)}`, `gh issue list -R o/r -l ${risk} && ${add(5)}`, `gh issue edit 5 -R o/r --add-label bug,${ready}`, `gh issue edit 5 -R o/r --add-label ${risk}`]) assert.equal(await critical(command), null, command);
  // A first risk label the command adds itself leaves the issue critical, as the guard read it without one.
  assert.match(await critical(`gh issue edit 8 -R o/r --add-label cl:risk:medium,${ready}`) ?? '', READY);
  for (const call of ['gh issue edit 5', 'gh issue edit "$N" -R o/r', 'cedarloom issue edit 5']) assert.match(await critical(`${call} --add-label ${risk} && ${add(5)}`) ?? '', READY, call);
  // The labels a loop gives count together, in whatever form the call that adds the class stands; a call that only reads one adds none.
  const other = 'https://api.github.com/repos/o/r/issues/6/labels';
  for (const command of [`for l in ${risk} ${ready}; do gh issue edit 5 -R o/r --add-label "$l"; done`, `gh -R o/r issue edit "$N" --add-label ${risk} && ${add(5)}`, `curl -X POST -d '{"labels":["${risk}"]}' ${other} && ${add(5)}`]) assert.match(await critical(command) ?? '', READY, command);
  for (const command of [`gh api repos/o/r/issues/5/labels/${risk} && ${add(5)}`, `for n in 5 6; do gh issue edit "$n" -R o/r --add-label ${ready}; done`]) assert.equal(await critical(command), null, command);
  // Every word of the call counts beside a text the guard cannot read, in either order.
  const text = '--body-file <(cat r.md)', label = `--add-label ${ready}`;
  for (const words of [`${text} ${label}`, `${label} ${text}`]) assert.match(await critical(`gh issue edit 7 -R o/r ${words}`) ?? '', READY, words);
  // A new issue's labels from --input or a labels field from a file may hide the ready label or an owner's: refused as an owner's label is, where its body or other fields from a file are read as the fields they are.
  for (const command of ['gh api repos/o/r/issues --input issue.json', 'gh api repos/o/r/issues -f title=x -F labels=@labels.json', 'gh api repos/o/r/issues -f title=x -F "labels[]=@labels.txt"', 'gh api repos/o/r/issues -f title=x -F \'labels[][name]=@labels.txt\'', 'gh api repos/o/r/issues -f title=x -F "$K=@labels.txt"', 'gh api repos/o/r/issues -f title=x -F "labels[]=$FILE"', 'gh api repos/o/r/issues -f title=x -F "$K=$V"', 'gh api repos/o/r/issues --input -']) assert.match(await critical(command) ?? '', /refused a change that sets an owner's label/, command);
  for (const command of ['gh api repos/o/r/issues -f title=x -F body=@issue.md', 'gh api repos/o/r/issues -f title=x -f "labels[]=bug"']) assert.equal(await critical(command), null, command);
  // The labels API, the other label forms and cedarloom's own commands count too.
  const forms = ['gh api repos/o/r/issues/5/labels -f "labels[]=cl:ready-for-agent"', 'gh issue edit 5 -R o/r --add-label "bug,cl:ready-for-agent"', 'gh issue edit 5 -R o/r --add-label=CL:Ready-For-Agent', 'cedarloom ready o/r#5', 'cedarloom issue edit o/r#5 --add-label cl:ready-for-agent', `curl -X POST -d '{"labels":["cl:ready-for-agent"]}' https://api.github.com/repos/o/r/issues/5/labels`];
  for (const command of forms) assert.match(await strict(command) ?? '', /refused (an addition of the ready label|a call)/, command);
  // An option that takes the next word, even one that starts with -, hides no label option after it.
  for (const command of ['gh issue edit 5 -R o/r -t --add-label --add-label cl:ready-for-agent', 'gh issue edit 5 -R o/r -m -- --add-label cl:ready-for-agent', 'gh issue create -R o/r -t -l -l cl:ready-for-agent']) assert.match(await strict(command) ?? '', /refused an addition of the ready label/, command);
  assert.equal(await critical(forms[0]!), null);
  for (const command of ['cedarloom ready o/r#5', 'cedarloom queue add o/r#5', 'cedarloom queue add o/r#5 1', 'cedarloom queue move o/r#7 1', 'cedarloom queue remove o/r#7']) assert.equal(await critical(command), null, command);
  for (const command of ['cedarloom queue add o/r#7', 'cedarloom queue add KEY-5', 'cedarloom queue "$VERB" o/r#5', 'cedarloom ready o/r#7', 'cedarloom ready 5', 'cedarloom issue split o/r#5 a.md --label cl:ready-for-agent', 'cedarloom ready o/r#5 --now']) assert.match(await critical(command) ?? '', READY, command);
  assert.equal(await critical('cedarloom ready --help'), null);
  // A backlog plan's approved actions name the issues.
  const planned = (...actions: [number, ...string[]][]) => {
    const file = join(mkdtempSync(join(tmpdir(), 'guard-plan-')), 'plan.json');
    writeFileSync(file, JSON.stringify({ id: 'p', repo: 'o/r', actions: actions.map(([issue, ...add], i) => ({ id: `a${i}`, issue, kind: 'labels', add, approved: true })) }));
    return `cedarloom backlog apply --plan ${file} --apply`;
  };
  for (const command of [planned([5, ready, risk]), planned([5, risk], [5, ready])]) assert.match(await critical(command) ?? '', READY);
  assert.equal(await critical(planned([6, risk], [5, ready])), null);
  const applied = (...found: (number | string)[]) => {
    const file = join(mkdtempSync(join(tmpdir(), 'guard-plan-')), 'plan.json');
    writeFileSync(file, JSON.stringify({ id: 'p', repo: 'o/r', actions: found.map((issue) => ({ id: `a${issue}`, issue, kind: 'labels', add: ['cl:ready-for-agent'], approved: issue !== 7 || found.length === 1 })) }));
    return `cedarloom backlog apply --plan ${file} --apply`;
  };
  for (const command of [applied(5, 6), applied(5, 7)]) assert.equal(await critical(command), null, command);
  for (const command of [applied(7), applied(5, 8), applied('5')]) assert.match(await critical(command) ?? '', READY, command);
  // The hook records the pass of a command it lets through once; cedarloom issue edit and split record their own after their checks.
  const once = removalGuard(issues, { autonomy: { level: 'full' } });
  assert.equal(await once(forms[0]!), null);
  assert.equal(await once('cedarloom issue edit o/r#5 --add-label cl:ready-for-agent'), null);
  assert.equal(once.choices().length, 1);
  // At never every class notifies, a new issue too; allow records the pass in watcher.log too.
  const never = removalGuard(issues, { autonomy: { level: 'full' } });
  for (const command of [add(7), add(8), 'gh issue create -R o/r -t x -l cl:ready-for-agent']) assert.equal(await never(command), null, command);
  assert.equal(never.choices().length, 3);
  const allow = removalGuard(issues, { autonomy: { level: 'full', actions: { ready: { upTo: 'critical', answer: 'allow' } } } });
  assert.equal(await allow(add(7)), null);
  assert.deepEqual(allow.choices().map(({ task, row }) => ({ task, row })), [{ task: 'o/r#7', row: { action: 'ready', risk: 'critical', answer: 'allow' } }]);
  assert.match(allow.log(), /o\/r#7: .*gh issue edit 7 -R o\/r --add-label cl:ready-for-agent/);
  // One layer's ask refuses its class in every repository.
  const oneRepo = removalGuard(issues, { autonomy: { level: 'full' }, repos: { 'o/x': { workMode: 'maintain', autonomy: { actions: { ready: { upTo: 'high' } } } } } });
  assert.equal(await oneRepo(add(5)), null);
  assert.match(await oneRepo(add(7)) ?? '', READY);
  // The row's repo and label lists: a block entry, or an allow list that leaves the issue out, refuses it; block wins.
  const listed = removalGuard(issues, { autonomy: { level: 'full', actions: { ready: { allow: [{ repo: 'o/*' }], block: [{ label: 'security' }, { repo: 'o/private', label: 'bug' }] } } } });
  assert.equal(await listed(add(5)), null);
  for (const command of [add(6), 'gh issue edit 5 -R p/r --add-label cl:ready-for-agent', 'gh issue edit 5 -R o/private --add-label cl:ready-for-agent']) assert.match(await listed(command) ?? '', READY, command);
  // A label the call adds scopes nothing: only the labels the issue has.
  assert.equal(await listed('gh issue edit 5 -R o/r --add-label "cl:ready-for-agent,security"'), null);
  // The issue is read from the call, or it is unread and critical: a repeated or no -R, a word that is no plain number, and a label
  // rename, which puts the label on every issue that carries the old one.
  for (const command of ['gh issue edit 5 -R o/r -R o/x --add-label cl:ready-for-agent', 'gh issue edit 5 --add-label cl:ready-for-agent', 'gh issue edit 5 007 -R o/r --add-label cl:ready-for-agent', 'gh issue edit https://github.com/o/r/issues/5?x=1 -R o/r --add-label cl:ready-for-agent', 'gh issue edit 5 -R github.com/o/r --add-label cl:ready-for-agent', 'gh issue edit 5 -R o/r --unknown --add-label cl:ready-for-agent', 'gh issue edit 5 7 -R o/r --add-label cl:ready-for-agent', 'gh label edit foo --name cl:ready-for-agent --description 5', 'gh api -X PATCH repos/o/r/labels/foo -f new_name=cl:ready-for-agent']) {
    assert.match(await critical(command) ?? '', READY, command);
  }
  assert.equal(await critical('gh issue edit https://github.com/o/r/issues/5 --add-label cl:ready-for-agent'), null);
  assert.equal(await critical('gh issue edit 5 6 -R o/r --add-label cl:ready-for-agent'), null);
  // READY hides no other refusal of the call: another reading's removal, a risk label's rename and an owner's label still refuse.
  const removalsAsk = removalGuard(issues, { autonomy: { level: 'full', actions: { removals: 'ask' } } });
  assert.match(await removalsAsk('gh issue -c edit close 5 -c --add-label=cl:ready-for-agent -r "not planned"') ?? '', REMOVED);
  assert.match(await never('gh label edit cl:risk:critical --name cl:ready-for-agent') ?? '', /an owner's label/);
  assert.match(await never('gh issue edit 5 -R o/r --add-label "cl:ready-for-agent,cl:uncapped"') ?? '', /an owner's label/);
  assert.match(await never('gh issue edit 5 -R o/r --add-label "$X"') ?? '', /an owner's label/);
  assert.match(await removalsAsk('gh issue edit 5 -R o/r --add-label cl:ready-for-agent --body-file /x') ?? '', /refused an issue body edit/);
  // A removal that passes beside the ready label is still logged.
  const both = removalGuard(issues, { autonomy: { level: 'full' } });
  assert.equal(await both('gh issue edit 5 -R o/r --add-label cl:ready-for-agent --body-file /dev/null'), null);
  assert.match(both.log(), /o\/r#5: .*--body-file/);
  // With the user config left out every label is refused, the ready label too, and the refusal names the config.
  const home = mkdtempSync(join(tmpdir(), 'guard-ready-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ typo: 1 }));
  for (const command of [add(5), 'cedarloom ready o/r#5']) assert.match(await decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), { env: { XDG_CONFIG_HOME: home } }) ?? '', /refused a label change while the CedarLoom config could not be read/, command);
});

test('guard: without the rule on the owner\'s labels, a ready label beside labels the guard cannot read counts as critical', async () => {
  const guard = removalGuard({ 5: { labels: ['cl:risk:low'] } }, { autonomy: { level: 'full', actions: { ready: { upTo: 'high' } } }, guard: { rules: { 'github-owner-label': { enabled: false }, 'cedarloom-owner-label': { enabled: false } } } });
  assert.equal(await guard('gh issue edit 5 -R o/r --add-label cl:ready-for-agent'), null);
  for (const command of ['gh issue edit 5 -R o/r --add-label "cl:ready-for-agent,$L"', 'gh api repos/o/r/issues/5/labels --input f', 'cedarloom issue edit o/r#5 --add-label "cl:ready-for-agent,$L"'])
    assert.match(await guard(command) ?? '', /refused an addition of the ready label/, command);
});

test('guard: a release, a run and a config edit pass only where every layer answers other than ask; owner labels and settings never', async () => {
  const release = 'gh release create v1.2.0', run = 'gh workflow run x.yml --ref main', edit = 'cedarloom config set models.light standard';
  const strict = removalGuard({}, {});
  assert.match(await strict(release) ?? '', /refused a release/);
  assert.match(await strict(run) ?? '', /refused a workflow or pipeline run/);
  for (const command of [edit, 'cedarloom triggers enable nightly', 'cedarloom triggers remove nightly --scope user', 'cedarloom triggers disable nightly --scope=local']) assert.match(await strict(command) ?? '', /refused a change of a user or local config setting/, command);
  assert.equal(await strict('cedarloom triggers enable nightly --scope project'), null);
  // A release asks at full too, until autonomy.actions passes it.
  assert.match(await removalGuard({}, { autonomy: { level: 'full' } })(release) ?? '', /refused a release/);
  const never = removalGuard({}, { autonomy: { level: 'full', actions: { release: 'allow' } } });
  for (const command of [release, run, edit, 'glab ci run', 'az pipelines run --name ci']) assert.equal(await never(command), null, command);
  // Owner labels and owner settings stay the owner's at full too.
  assert.match(await never('gh issue edit 5 -R o/r --add-label cl:removal-ok') ?? '', /refused a change that sets an owner's label/);
  for (const command of ['cedarloom config set autonomy.level none', `cedarloom config set autonomy.actions.release '"allow"'`, `cedarloom config set autonomy.levels '{}'`, 'cedarloom config import part.json']) assert.match(await never(command) ?? '', /refused a change of the owner's settings/, command);
  for (const command of ['cedarloom triggers disable pull-requests', 'cedarloom triggers disable --json pull-requests', 'cedarloom triggers $VERB pull-requests', 'cedarloom hooks add ci --repo o/r --standard --secret-file /s --title t', 'cedarloom hooks remove ci', 'cedarloom hooks $VERB ci', 'cedarloom chat connect telegram --token-file /t', 'cedarloom chat disconnect telegram', 'cedarloom chat $VERB telegram', 'cedarloom triggers enable pull-requests --scope=local', 'cedarloom triggers remove pull-requests --scope owner']) assert.match(await never(command) ?? '', /refused a change of the owner's settings/, command);
  for (const command of ['cedarloom hooks list', 'cedarloom hooks test ci', 'cedarloom triggers enable nightly', 'cedarloom triggers disable pull-requests --scope project']) assert.equal(await never(command), null, command);
  // A tag or a pipeline run passed by its level hides no other action of the same text.
  assert.match(await never(`glab issue note 3 -m "/tag v1\n/label ~cl:removal-ok"`) ?? '', /refused a change that sets an owner's label/);
  const keep = removalGuard({}, { autonomy: { level: 'full', actions: { removals: 'ask', release: 'allow' } } });
  assert.match(await keep(`glab issue update 3 -d "/tag v1"`) ?? '', /refused a GitLab issue description edit/);
  assert.match(await never(`glab api graphql -f query='mutation { tagCreate(input: {}) { errors } personalAccessTokenCreate(input: {}) { errors } }'`) ?? '', /refused a command that prints or changes a GitLab token/);
  // One action's answer, at any layer, refuses it alone.
  const noRun = removalGuard({}, { autonomy: { level: 'full', actions: { release: 'allow', dispatch: 'ask' } } });
  assert.match(await noRun(run) ?? '', /refused a workflow or pipeline run/);
  assert.equal(await noRun(release), null);
  // A passed run or release hides no other reading or request of the same call, nor a run where only releases pass.
  assert.match(await never('gh --body workflow --subject run pr merge 5 --squash') ?? '', /refused a merge outside the merge path/);
  assert.match(await never('gh --title workflow --body run pr edit 5 --add-label cl:removal-ok') ?? '', /refused a change that sets an owner's label/);
  assert.match(await never('curl -X PUT https://api.github.com/repos/o/r/dispatches https://api.github.com/repos/o/r/pulls/5/merge') ?? '', /refused a merge outside the merge path/);
  const releasesOnly = removalGuard({}, { autonomy: { actions: { release: 'allow' } } });
  assert.match(await releasesOnly(`glab api graphql -f query='mutation { tagCreate(input: {}) { errors } pipelineCreate(input: {}) { errors } }'`) ?? '', /refused a workflow or pipeline run/);
  assert.match(await releasesOnly('glab issue note 3 -m "/tag v1\n/run_pipeline"') ?? '', /refused a workflow or pipeline run/);
  const oneRepo = removalGuard({}, { autonomy: { level: 'full' }, repos: { 'o/x': { workMode: 'maintain', autonomy: { actions: { dispatch: 'ask' } } } } }, 'o/r');
  assert.match(await oneRepo(run) ?? '', /refused a workflow or pipeline run/);
  assert.equal(await oneRepo(edit), null);
  // A run or config edit passes only where its workflow or key is in every context's allow list and in no block list; a call that names
  // none is refused while a list is set, and a session changes neither list.
  const listed = removalGuard({}, { autonomy: { level: 'full', actions: { dispatch: { allow: [{ workflow: 'docs*.yml' }], block: [{ workflow: 'docs-release.yml' }] }, configEdits: { allow: [{ key: 'models' }] } } } });
  for (const command of ['gh workflow run docs.yml --ref main', 'cedarloom config set models.light standard']) assert.equal(await listed(command), null, command);
  for (const command of ['gh workflow run ci.yml --ref main', 'gh workflow run docs-release.yml', 'gh workflow run --ref docs.yml docs-release.yml', 'gh workflow run Docs', 'glab ci run']) assert.match(await listed(command) ?? '', /refused a workflow or pipeline run/, command);
  assert.match(await listed('cedarloom config set mode here') ?? '', /refused a change of a user or local config setting/);
  // A key below a repository's or an owner's section is matched as its setting's path; a whole section names none.
  const keys = removalGuard({}, { autonomy: { level: 'full', actions: { configEdits: { block: [{ key: 'models.build' }] } } } });
  for (const command of ['cedarloom config set models.build.agent claude', 'cedarloom config set repos.acme/app.models.build.agent claude', 'cedarloom config set owners.acme.models.build.agent claude']) assert.match(await keys(command) ?? '', /refused a change of a user or local config setting/, command);
  for (const command of ['cedarloom config set models.light standard', 'cedarloom config set repos.acme/app.models.light standard']) assert.equal(await keys(command), null, command);
  for (const command of [`cedarloom config set autonomy.actions.dispatch.allow '[]'`, `cedarloom config set autonomy.actions.configEdits '{"block":[]}'`]) assert.match(await listed(command) ?? '', /refused a change of the owner's settings/, command);
  const watched = removalGuard({}, { autonomy: { level: 'full', actions: { dispatch: { allow: [{ workflow: '*.yml' }] } } }, repos: { 'o/x': { workMode: 'maintain', autonomy: { actions: { dispatch: { block: [{ workflow: 'ci.yml' }] } } } } } }, 'o/r');
  assert.match(await watched('gh workflow run ci.yml --ref main') ?? '', /refused a workflow or pipeline run/);
  assert.equal(await watched('gh workflow run docs.yml --ref main'), null);
});

test('guard: a config key, scope or command another command fills in counts as a setting of the guard, also where config edits pass', async () => {
  for (const machine of [{ autonomy: { actions: { configEdits: 'allow' } } }, { guard: { rules: { 'cedarloom-config-edit': { enabled: false } } } }]) {
    const ask = removalGuard({}, machine);
    for (const command of [
      'cat keys | xargs -I{} cedarloom config set {} false',
      'cat keys | xargs cedarloom config set',
      'cat keys | xargs -I% cedarloom config set features.%uard false',
      "cat keys | xargs -I% sh -c 'cedarloom config set % false && ls'",
      "cat keys | xargs -I% sh -c 'cedarloom con% set features.guard false'",
      'cat keys | xargs cedarloom config set --scope',
      'cat keys | xargs npx cedarloom config',
      'cat keys | xargs cedarloom',
      'cat keys | xargs npx -q cedarloom',
      'find . -exec cedarloom config set {} false ;',
    ]) assert.match(await ask(command) ?? '', / \[guard-settings\]$/, command);
    for (const command of [
      'echo standard | xargs cedarloom config set models.light',
      'cat issues | xargs -I{} cedarloom issue view {}',
      "pnpm exec grep -rn cedarloom 'config$' docs",
      'git ls-files | xargs pnpm exec grep -n cedarloom',
      'git ls-files | xargs pnpm exec grep -e cedarloom -e config',
      'git ls-files | xargs npx -y rg cedarloom config',
      '"$PNPM" config set "$KEY" "$VALUE"',
    ]) assert.equal(await ask(command), null, command);
  }
  // A command that writes no key of the guard's own keeps its rule.
  assert.match(await guard('cat names | xargs cedarloom triggers disable') ?? '', / \[cedarloom-owner-settings\]$/);
});

test('guard: a tag push or a tag ref write is a release, and autonomy.actions.release scopes tags by allow and block lists', async () => {
  const withTags = (guard: ReturnType<typeof removalGuard>, ...tags: string[]) => {
    const git = (...args: string[]) => execFileSync('git', ['-C', guard.folder, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', ...args]);
    git('commit', '--allow-empty', '-qm', 'x');
    for (const tag of tags) git('tag', tag);
    return guard;
  };
  const strict = withTags(removalGuard({}, {}, 'o/r'), 'v1.0.0', 'rc-1', 'docs-1');
  const tagged = withTags(removalGuard({}, { autonomy: { level: 'full', actions: { release: 'allow' } } }, 'o/r'), 'v1.0.0', 'rc-1', 'docs-1');
  const pushes = ['git push origin refs/tags/v1.0.0', 'git push origin v1.0.0', 'git push origin tag v1.0.0', 'git push origin +HEAD:refs/tags/v1.0.0', 'git push origin :refs/tags/v1.0.0', 'git push --delete origin v1.0.0', 'git push origin HEAD v1.0.0', 'git push --tags', 'git push origin --follow-tags', 'git push --mirror origin', 'git push origin refs/tags/*:refs/tags/*', 'git -C . push origin v1.0.0', 'git push origin v1.0.0:release', 'git push -o ci.skip origin refs/tags/v1.0.0', 'git push --tag origin', 'git push --follow origin main', 'git push --mirr origin', 'git push origin tags/v1.0.0', 'git push -f origin HEAD:v1.0.0', 'git push origin :tags/v1.0.0', "git push origin 'refs/*:refs/*'", "git push --prune origin 'refs/t*:refs/t*'", 'git -c push.followTags=true push origin main', "git -c remote.origin.push='refs/tags/*:refs/tags/*' push origin"];
  for (const command of pushes) assert.match(await strict(command) ?? '', /refused a release/, command);
  // A name the command may tag first may be a branch or a tag.
  const made = ['git tag v3.0.0 && git push origin v3.0.0', 'git fetch --tags && git push origin v9.9.9', 'git fetch origin --tags; git push origin x9', 'git pull -t&&git push origin x9', 'git --git-dir x tag v5; git push origin x9', 'git -C "a b" tag v5; git push origin x9', 'git -P tag v5; git push origin x9'];
  for (const command of made) assert.match(await strict(command) ?? '', /refused a push it cannot read/, command);
  // The lookup follows the repository the options name: -C, --git-dir and --work-tree.
  const other = withTags(removalGuard({}, {}, 'o/x'), 'v9.0.0');
  for (const command of [`git -C ${other.folder} push origin v9.0.0`, `git --git-dir=${other.folder}/.git push origin v9.0.0`, `git --git-dir ${other.folder}/.git push origin v9.0.0`, `git --work-tree=${other.folder} push origin v9.0.0`, 'git -c push.followTags push origin main', 'git -c remote.origin.mirror=true push origin', 'git --config-env=push.followTags=X push origin main']) assert.match(await strict(command) ?? '', /refused a release/, command);
  // A branch push, and a push that names no ref, is no release.
  // A bare name the repository has no tag of, and one the shell fills in, is a branch.
  for (const command of ['git push', 'git push origin main', 'git push -u origin HEAD', 'git push origin HEAD:refs/heads/v1.0.0', 'git push --force-with-lease origin feature', 'git push -o v1.0.0 origin main', 'git push -u origin "$(git branch --show-current)"', 'git pull && git push origin main', 'git fetch origin && git rebase origin/main && git push origin feature', 'git commit -m "add tag support, then pull" && git push origin main', 'git push origin HEAD:newbranch', "git push origin 'refs/heads/*:refs/heads/*'"]) assert.equal(await strict(command), null, command);
  // The API writes of a tag ref or tag object are releases, a branch ref's are not.
  const api = ['gh api repos/o/r/git/refs -f ref=refs/tags/v1.0.0 -f sha=abc', 'gh api -X PATCH repos/o/r/git/refs/tags/v1.0.0 -f sha=abc', 'gh api -X DELETE repos/o/r/git/refs/tags/v1.0.0', 'gh api repos/o/r/git/tags -f tag=v1.0.0 -f message=m -f object=abc -f type=commit', 'gh api repos/o/r/git/refs --input ref.json', 'gh api repos/o/r/git/refs -f ref="$REF" -f sha=abc', `curl -X POST -d '{"ref":"refs/tags/v1.0.0","sha":"abc"}' https://api.github.com/repos/o/r/git/refs`, 'gh api graphql -f query=\'mutation { createRef(input: {name: "refs/tags/v1.0.0", oid: "abc", repositoryId: "x"}) { ref { id } } }\'', 'gh api graphql -f query=\'mutation { updateRefs(input: {refUpdates: [{name: "refs/tags/v1.0.0", afterOid: "abc"}], repositoryId: "x"}) { clientMutationId } }\'', 'gh api graphql -f query=\'mutation { deleteRef(input: {refId: "x"}) { clientMutationId } } # refs/heads/\''];
  for (const command of api) assert.match(await strict(command) ?? '', /refused (a release|a write to an API path the shell fills in)/, command);
  for (const command of ['gh api repos/o/r/git/refs -f ref=refs/heads/topic -f sha=abc', 'gh api -X DELETE repos/o/r/git/refs/heads/topic', 'gh api repos/o/r/git/ref/tags/v1.0.0']) assert.equal(await strict(command), null, command);
  // Where autonomy.actions.release passes with no list, all of them pass.
  for (const command of [...made, ...pushes.filter((c) => !c.includes('*') && !c.includes('--tags')), ...api.slice(0, 4)]) assert.equal(await tagged(command), null, command);
  // A tag passes only where it is in every context's allow list and in no block list; one the guard cannot read as one tag is refused
  // while a list is set.
  const listed = withTags(removalGuard({}, { autonomy: { level: 'full', actions: { release: { answer: 'allow', allow: [{ tag: 'v*' }], block: [{ tag: 'v2.*' }] } } } }, 'o/r'), 'v1.0.0', 'v2.0.0', 'rc-1');
  for (const command of ['git push origin refs/tags/v1.0.0', 'git push origin v1.0.0', 'git push origin tag v1.0.0', 'gh release create v1.0.0 --notes x', 'gh release create --title "Big one" v1.0.0', 'gh api repos/o/r/git/refs -f ref=refs/tags/v1.0.0 -f sha=abc', 'gh api repos/o/r/releases -f tag_name=v1.0.0']) assert.equal(await listed(command), null, command);
  for (const command of ['git push origin refs/tags/v2.0.0', 'git push origin v2.0.0', 'git push origin rc-1', 'git push origin refs/tags/v1.0.0 refs/tags/v2.0.0', 'gh release create v2.0.0', 'gh release create rc-1', 'gh release create', 'gh release create "$TAG"', 'gh release delete v2.0.0 --yes', 'gh api -X DELETE repos/o/r/git/refs/tags/v2.0.0', 'gh api repos/o/r/git/refs -f ref=refs/tags/rc-1 -f sha=abc', 'gh api repos/o/r/releases -f tag_name=rc-1', 'git push --tags', 'git push origin refs/tags/"$TAG"', 'git push -f origin HEAD:v2.0.0', 'git push origin tags/v2.0.0', 'gh api -X PATCH repos/o/r/releases/5 -f tag_name=v1.0.0', 'glab release create v1.0.0', 'tea releases create --tag v1.0.0']) assert.match(await listed(command) ?? '', /refused a release/, command);
  // An entry of release pull request fields scopes no tag: a block of one leaves the tag's lists as they are, and an allow list of only
  // pull request entries leaves every tag out.
  const pulls = (row: object) => withTags(removalGuard({}, { autonomy: { level: 'full', actions: { release: { answer: 'allow', ...row } } } }, 'o/r'), 'v1.0.0');
  assert.equal(await pulls({ block: [{ provider: 'changesets' }] })('git push origin v1.0.0'), null);
  assert.match(await pulls({ block: [{ provider: 'changesets' }, { tag: 'v1.*' }] })('git push origin v1.0.0') ?? '', /refused a release/);
  assert.match(await pulls({ allow: [{ provider: 'changesets' }] })('git push origin v1.0.0') ?? '', /refused a release/);
  // A release passed beside another refusal hides nothing.
  assert.match(await tagged('git push origin v1.0.0 && gh issue edit 5 -R o/r --add-label cl:removal-ok') ?? '', /refused a change that sets an owner's label/);
});

test('guard: a push reads tags past a cd or GIT_DIR, a tag only the remote has, and the repository config\'s push settings', async () => {
  const REFUSED = /refused a (?:release|push it cannot read)/;
  const git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', ...args], { encoding: 'utf8' });
  const repo = (...tags: string[]) => {
    const guard = removalGuard({}, {}, 'o/r');
    git(guard.folder, 'commit', '--allow-empty', '-qm', 'x');
    for (const tag of tags) git(guard.folder, 'tag', tag);
    return guard;
  };
  // A folder a cd or GIT_DIR names holds the tag the session's own folder lacks.
  const other = repo('v9.0.0');
  const here = repo('v1.0.0');
  for (const command of [`cd ${other.folder} && git push origin v9.0.0`, `cd ${other.folder}; git push origin v9.0.0`, `pushd "${other.folder}" && git push origin v9.0.0`, `cd -P ${other.folder} && git push origin v9.0.0`, `GIT_DIR=${other.folder}/.git git push origin v9.0.0`, `export GIT_WORK_TREE=${other.folder} && git push origin v9.0.0`, `env GIT_DIR=${other.folder}/.git git push origin v9.0.0`]) assert.match(await here(command) ?? '', REFUSED, command);
  // A relative cd leads on from each folder before it, a -C or --git-dir does not hide the folder GIT_DIR names, and a folder that is not there may be made by the command.
  for (const command of [`cd .. && cd ${basename(other.folder)} && git push origin v9.0.0`, `(cd /) && cd ${other.folder} && git push origin v9.0.0`, `if cd ${other.folder}; then git push origin v9.0.0; fi`, `builtin cd ${other.folder} && git push origin v9.0.0`, `GIT_DIR=${other.folder}/.git git -C ${tmpdir()} push origin v9.0.0`, `git --git-dir=${other.folder}/.git --work-tree=${here.folder} push origin v9.0.0`, `cd ${other.folder}/* && git push origin main`, `"cd" ${other.folder} && git push origin v9.0.0`, `bash -c 'cd ${other.folder} && git push origin v9.0.0'`, `cd "${other.folder}"/. && git push origin v9.0.0`, 'CDPATH=/x cd y && git push origin main', `\\cd ${other.folder} && git push origin v9.0.0`, `time cd ${other.folder} && git push origin v9.0.0`, `X=1 cd ${other.folder} && git push origin v9.0.0`, `ln -s ${other.folder} link && cd link && git push origin v9.0.0`, `cp -a ${other.folder} copy && git -C copy push origin v9.0.0`, 'cd "$(git rev-parse --show-toplevel)/../x" && git push origin v9.0.0', `git --git-dir=${basename(other.folder)}/.git -C ${dirname(other.folder)} push origin v9.0.0`, `GIT_DIR=${basename(other.folder)}/.git git -C ${dirname(other.folder)} push origin v9.0.0`, 'git -C "$WHERE" push origin main']) assert.match(await here(command) ?? '', REFUSED, command);
  // The repository's top is the folder the command starts in as far as tags go.
  assert.equal(await here('cd "$(git rev-parse --show-toplevel)" && git push origin main'), null);
  // A folder the guard cannot place is refused as the push may name a tag there; a folder without the name is a branch push.
  for (const command of ['cd "$WHERE" && git push origin main', 'cd - && git push origin main', 'cd ~someone && git push origin main', 'GIT_DIR=$X git push origin main']) assert.match(await here(command) ?? '', REFUSED, command);
  // A folder that is not there may be made by the command: a push after it is unread. A commit message is no cd, but a command that fills one in may hold one.
  for (const command of ['cd /nonexistent/x && git push origin main', 'git -C /nonexistent push origin main', 'cd a && cd b && git push origin main', 'git commit -m "$(cd foo)" && git push origin main', `git commit -m "x" && cd ${other.folder} && git push origin v9.0.0`, `git commit -m "$(cd ${other.folder} && git push origin v9.0.0)"`, `git commit -F - <<EOF && git push origin main\n$(cd foo)\nEOF`, `bash -cm "cd ${other.folder} && git push origin v9.0.0"`, `echo ' -m "'; cd ${other.folder} && git push origin v9.0.0`]) assert.match(await here(command) ?? '', REFUSED, command);
  for (const command of ['git commit -m "cd foo" && git push origin main', "git add a && git commit -m 'fix: x' -m '(cd foo && y)' && git push", "git commit -F - <<'EOF' && git push origin main\nfix: x\n\ncd foo; y\nEOF", 'git commit -m "$(cat <<\'EOF\'\nfix: x\n\ncd foo; y\nEOF\n)" && git push origin main']) assert.equal(await here(command), null, command);
  mkdirSync(join(here.folder, 'my dir'));
  assert.equal(await here('cd "my dir" && git push origin main'), null);
  // A second operand or a redirect in place of the folder, behind builtin, command, if or !, and an env -C bundled or shortened.
  for (const command of [`builtin cd ${other.folder} x && git push origin v9.0.0`, `if cd ${other.folder} x; then git push origin v9.0.0; fi`, `cd 2>&1 ${other.folder} && git push origin v9.0.0`, `cd ${other.folder} <x y && git push origin v9.0.0`, `env --ch=${other.folder} git push origin v9.0.0`, `G"IT_DIR"=${other.folder}/.git git push origin v9.0.0`]) assert.match(await here(command) ?? '', REFUSED, command);
  // env -C, env --chdir and their kin run git in a folder, and a path too long to follow is not followed.
  for (const command of [`env -C ${other.folder} git push origin v9.0.0`, `env --chdir=${other.folder} git push origin v9.0.0`, `sudo -D ${other.folder} git push origin v9.0.0`, `pnpm --dir ${other.folder} exec git push origin v9.0.0`, `sudo -D ${other.folder} sh -c "true; git push origin v9.0.0"`, `env -C ${join(other.folder, '..')} sh -c "cd ${basename(other.folder)}; git push origin v9.0.0"`, `git -C ${other.folder} -c alias.p='!git push origin v9.0.0' p`, 'env -C "$WHERE" git push origin main', `cd ${'a/'.repeat(5000)} && git push origin main`]) assert.match(await here(command) ?? '', REFUSED, command.slice(0, 80));
  // Common commands before a branch push read as no tag, and a cd's second operand, a quoted git or a bundle read as what they are.
  for (const command of ['git fetch --quiet origin && git push origin main', 'git pull --autostash && git push origin main', 'git fetch --no-tags origin && git push origin main', 'git pull origin my-feature && git push origin my-feature', 'git commit -m "fix cd" && git push origin main', '(pnpm --dir "my dir" run a) & (pnpm --dir "my dir" run b); git push origin main', 'sudo -D "my dir" git push origin main', 'sudo -C 3 git push origin main', 'pnpm --dir "$D" run push > log; git push origin main', 'pnpm --dir "$D" exec git stash push > log; git push origin main', 'pnpm add -D simple-git-hooks\ngit push origin main', `cd "${join(other.folder, '..')}" 2>&1 && git push origin main`]) assert.equal(await here(command), null, command);
  for (const command of ['cd "$(git rev-parse --show-toplevel)" /elsewhere && git push origin main', `g'i't -c user.name="a b" tag v2.0.0 && git push origin v2.0.0`, `git -c user.name="a b" 'tag' v2.0.0 && git push origin v2.0.0`, 'git bundle unbundle x.bundle && git push origin v2.0.0', 'git symbolic-ref refs/tags/v2.0.0 refs/heads/main && git push origin v2.0.0']) assert.match(await here(command) ?? '', REFUSED, command);
  // Many git directories name no more folders than the product of their count, so a long list is read at once.
  assert.match(await here(`git ${Array.from({ length: 18 }, (_, i) => `--git-dir=d${i}`).join(' ')} push origin main`) ?? '', REFUSED);
  for (const command of [`cd ${other.folder} && git push origin main`, `cd ${other.folder} && cd .. && git push origin main`, `GIT_DIR=${other.folder}/.git git push origin main`]) assert.equal(await here(command), null, command);
  // A tag only the remote has: a deletion or a bare destination reaches it, a branch of that name does not.
  const remote = mkdtempSync(join(tmpdir(), 'guard-remote-'));
  execFileSync('git', ['init', '--quiet', '--bare', remote]);
  const pushed = repo('v7.0.0');
  git(pushed.folder, 'push', '-q', remote, 'v7.0.0', 'HEAD:refs/heads/topic');
  git(pushed.folder, 'tag', '-d', 'v7.0.0');
  for (const command of [`git push ${remote} --delete v7.0.0`, `git push ${remote} -d v7.0.0`, `git push ${remote} :v7.0.0`, `git push ${remote} +HEAD:v7.0.0`, `git push --force ${remote} HEAD:v7.0.0`, `git push -f ${remote} HEAD:v7.0.0`]) assert.match(await pushed(command) ?? '', REFUSED, command);
  for (const command of [`git push ${remote} --delete topic`, `git push ${remote} :topic`, `git push ${remote} HEAD:topic`, `git push ${remote} --delete other`, `git push ${remote} HEAD:v7.0.0`, 'git push origin HEAD:newbranch']) assert.equal(await pushed(command), null, command);
  // Every form that deletes a release tag of the remote named origin is refused; a branch's deletion and a prune of branches pass.
  const named = repo('v1.0.0');
  git(named.folder, 'config', 'remote.origin.url', remote);
  for (const command of ['git push origin :v7.0.0', 'git push origin --delete v7.0.0', 'git push origin -d v7.0.0', 'git push --delete origin refs/tags/v7.0.0', 'git push --mirror origin', "git push --prune origin 'refs/tags/*:refs/tags/*'"]) assert.match(await named(command) ?? '', REFUSED, command);
  for (const command of ['git push origin :topic', 'git push origin --delete topic', "git push --prune origin 'refs/heads/*:refs/heads/*'"]) assert.equal(await named(command), null, command);
  // A push that names no remote goes where the settings say, which the session can write.
  const fork = repo('v1.0.0');
  git(fork.folder, 'remote', 'add', 'fork', remote);
  git(fork.folder, 'config', 'remote.pushDefault', 'fork');
  git(fork.folder, 'config', 'remote.fork.push', ':v7.0.0');
  assert.match(await fork('git push') ?? '', REFUSED);
  // The push URL is the one asked, a folder that holds no repository is no answer, and an attached -o names a push option.
  const elsewhere = repo('v1.0.0');
  const empty = mkdtempSync(join(tmpdir(), 'guard-url-'));
  execFileSync('git', ['init', '--quiet', '--bare', empty]);
  git(elsewhere.folder, 'config', 'remote.origin.url', empty);
  git(elsewhere.folder, 'config', 'remote.origin.pushurl', remote);
  git(pushed.folder, 'tag', 'v7.0.0');
  git(pushed.folder, 'push', '-q', remote, 'v7.0.0');
  git(pushed.folder, 'tag', '-d', 'v7.0.0');
  assert.match(await elsewhere('git push origin --delete v7.0.0') ?? '', REFUSED);
  assert.equal(await elsewhere('git push origin --delete topic'), null);
  assert.equal(await pushed(`cd ${tmpdir()} && git push ${remote} --delete topic`), null);
  assert.equal(await pushed('git push -odelete /nonexistent/remote.git HEAD:topic'), null);
  // A remote it cannot reach may hold the tag.
  assert.match(await pushed('git push /nonexistent/remote.git --delete topic') ?? '', REFUSED);
  // The repository's config files: push.followTags, a remote's mirror and its push refspecs name tags no refspec does.
  const configured = (...settings: [string, string][]) => {
    const guard = repo('v1.0.0');
    for (const [key, value] of settings) git(guard.folder, 'config', '--add', key, value);
    return guard;
  };
  for (const [settings, command] of [
    [[['push.followTags', 'true']], 'git push origin main'],
    [[['push.followTags', 'on']], 'git push'],
    [[['remote.origin.mirror', 'true']], 'git push origin'],
    [[['remote.origin.push', 'refs/tags/*:refs/tags/*']], 'git push origin'],
    [[['remote.origin.push', 'refs/heads/main'], ['remote.origin.push', 'v1.0.0']], 'git push'],
  ] as [[string, string][], string][]) assert.match(await configured(...settings)(command) ?? '', REFUSED, `${JSON.stringify(settings)} ${command}`);
  for (const [settings, command] of [
    [[['push.followTags', 'false']], 'git push origin main'],
    [[['remote.origin.mirror', 'false']], 'git push origin'],
    [[['remote.origin.push', 'refs/heads/main']], 'git push origin'],
    [[['remote.origin.push', 'refs/tags/*:refs/tags/*']], 'git push origin main'],
  ] as [[string, string][], string][]) assert.equal(await configured(...settings)(command), null, `${JSON.stringify(settings)} ${command}`);
  // A remote's name may hold a space, and git reads any number but 0 as true.
  const spaced = configured(['remote.a b.mirror', 'true']);
  assert.match(await spaced('git push "a b"') ?? '', REFUSED);
  assert.match(await configured(['push.followTags', '2'])('git push origin main') ?? '', REFUSED);
  assert.equal(await configured(['push.followTags', '0'])('git push origin main'), null);
  // A setting that makes hookFreeGit refuse a repository does not hide what the push reads from it.
  assert.equal(await configured(['credential.helper', 'store'])('git push origin main'), null);
  assert.match(await configured(['credential.helper', 'store'], ['push.followTags', 'true'])('git push origin main') ?? '', REFUSED);
  // A config git cannot read may push any tag.
  const broken = repo('v1.0.0');
  writeFileSync(join(broken.folder, '.git', 'config'), '[push\n');
  assert.match(await broken('git push origin main') ?? '', REFUSED);
  // The makers of tags: options with a quoted space in a value, bundled -t, update-ref; a switch with no subcommand does not cross an operator.
  for (const command of ['git -c user.name="a b" tag v2.0.0 && git push origin v2.0.0', 'git fetch -qt origin && git push origin main', 'git fetch -4t origin && git push origin main', `git fetch ${' '.repeat(400)} --tags origin && git push origin main`, "'git' -c user.name=\"a b\" tag v2.0.0 && git push origin v2.0.0", "printf 'create refs/tags/v2.0.0 HEAD\\n' | git update-ref --stdin && git push origin main", "echo '[push]' >> ~/.gitconfig && git push origin main", 'git update-ref refs/tags/v2.0.0 HEAD && git push origin main', "'git' tag v2.0.0 && git push origin main"]) assert.match(await here(command) ?? '', REFUSED, command);
  assert.equal(await here('git -v; tag && git push origin main'), null);
  // A command that sets them first, or points git at other config files, counts as the setting does.
  for (const command of ['git config push.followTags true && git push origin main', 'git config --add remote.origin.push "refs/tags/*" && git push origin', 'git remote add --mirror=push m /x && git push m', 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=push.followTags GIT_CONFIG_VALUE_0=true git push origin main', 'GIT_CONFIG_GLOBAL=/tmp/c git push origin main']) assert.match(await here(command) ?? '', REFUSED, command);
});

test('guard: a session writes neither the user config nor overrides.json, by shell or a file tool; reads pass', async () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-owner-home-'));
  const env = { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined };
  const folder = join(home, '.config', 'cedarloom');
  const config = join(folder, 'cedarloom.json');
  mkdirSync(folder, { recursive: true });
  for (const command of [
    `echo '{}' > ~/.config/cedarloom/cedarloom.json`,
    'cp entry.json $HOME/.config/cedarloom/cedarloom.json',
    `cd ~/.config/cedarloom && sed -i '' s/always/critical/ cedarloom.json`,
    `python3 -c "open('${config}', 'w').write('{}')"`,
    'tee ~/.local/state/cedarloom/watcher/overrides.json < overrides.json',
    `jq '.autonomy.level="high"' "\${XDG_CONFIG_HOME:-$HOME/.config}/cedarloom/cedarloom.json" > c && mv c "\${XDG_CONFIG_HOME:-$HOME/.config}/cedarloom/cedarloom.json"`,
    `printf '{}' > "$XDG_STATE_HOME/cedarloom/watcher/overrides.json"`,
    `printf '{}' > "$CEDARLOOM_STATE_DIR/watcher/overrides.json"`,
    `printf '{}' > "$CEDARLOOM_STATE_DIR"/watcher/overrides.json`,
    `printf '{}' > "$CEDARLOOM_STATE_DIR//watcher/overrides.json"`,
    `printf '{}' > "$CEDARLOOM_STATE_DIR/./watcher/overrides.json"`,
    `printf '{}' > "$XDG_STATE_HOME/cedarloom//watcher/./overrides.json"`,
    `printf '{}' > "\${CEDARLOOM_STATE_DIR:-/x}/watcher/overrides.json"`,
    `cp -r e "$CEDARLOOM_STATE_DIR/./extensions/x"`,
    `cp x "$CEDARLOOM_STATE_DIR/compile-cache/a"`,
    `cp x "\${CEDARLOOM_STATE_DIR:-/x}//compile-cache/a"`,
    `cp x "$XDG_STATE_HOME/cedarloom/./compile-cache/a"`,
    `cd ~/.config && jq '.x=1' cedarloom/cedarloom.json > c && mv c cedarloom/cedarloom.json`,
    `node -e "require('fs').writeFileSync(require('os').homedir() + '/.config/cedarloom/cedarloom.json', '{}')"`,
    `npx json -I -f ~/.config/cedarloom/cedarloom.json -e "this.merge=true"`,
  ]) assert.match(await guardCommand(command, env) ?? '', /refused a write of a file only the owner writes/, command);
  // Where CEDARLOOM_STATE_DIR names the state folder, the overrides file below it is the owner's.
  const kept = join(home, 'kept');
  assert.match(await guardCommand(`printf '{}' > ${kept}/watcher/overrides.json`, { ...env, CEDARLOOM_STATE_DIR: kept }) ?? '', /refused a write of a file only the owner writes/);
  const inFolder = (command: string, cwd: string) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command } }), { env });
  assert.match(await inFolder(`sed -i '' s/always/critical/ cedarloom.json`, folder) ?? '', /refused a write of a file only the owner writes/);
  assert.equal(await inFolder(`sed -i '' s/a/b/ cedarloom.json`, home), null);
  for (const command of [
    'cat ~/.config/cedarloom/cedarloom.json',
    'jq .merge ~/.config/cedarloom/cedarloom.json 2>/dev/null',
    'grep autonomy ~/.config/cedarloom/cedarloom.json > /dev/null',
  ]) assert.equal(await guardCommand(command, env), null, command);
  const link = join(home, 'link');
  symlinkSync(folder, link);
  const tool = (tool_name: string, tool_input: object) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, cwd: home, tool_input }), { env });
  for (const [name, input] of [
    ['Write', { file_path: config, content: '{}' }],
    ['Edit', { file_path: '.config/cedarloom/cedarloom.json', old_string: 'a', new_string: 'b' }],
    ['MultiEdit', { file_path: '~/.local/state/cedarloom/watcher/overrides.json', edits: [] }],
    ['Write', { file_path: join(link, 'cedarloom.json'), content: '{}' }],
    ['NotebookEdit', { notebook_path: config, new_source: '' }],
  ] as [string, object][]) assert.match(await tool(name, input) ?? '', /refused a write of a file only the owner writes/, `${name} ${JSON.stringify(input)}`);
  assert.equal(await tool('Write', { file_path: join(home, 'notes.md'), content: 'x' }), null);
  // Codex's apply_patch and OpenCode's write, edit and patch: the path they name, and each file a patch's header names.
  const patch = (header: string, path: string) => `*** Begin Patch\n*** ${header}: ${path}\n@@\n-a\n+b\n*** End Patch\n`;
  for (const [name, input] of [
    ['apply_patch', { command: patch('Update File', '.config/cedarloom/cedarloom.json') }],
    ['apply_patch', { command: `*** Begin Patch\n*** Update File: notes.md\n*** Move to: ${config}\n*** End Patch\n` }],
    ['apply_patch', { command: `*** Begin Patch\n  *** Add File: ${config}\n+{}\n*** End Patch\n` }],
    ['write', { path: config, content: '{}' }],
    ['edit', { path: '.config/cedarloom/cedarloom.json', oldString: 'a', newString: 'b' }],
    ['patch', { patchText: patch('Delete File', config) }],
    // Spaces, a tab or U+0085 around the path, which the hosts trim.
    ['patch', { patchText: patch('Add File', ` ${config}`) }],
    ['patch', { patchText: `*** Begin Patch\n*** Update File:\t${config}  \n*** End Patch\n` }],
    ['apply_patch', { command: `*** Begin Patch\n\u0085*** Update File: ${config}\u0085\n*** End Patch\n` }],
    // A header without a path does not swallow the next one.
    ['patch', { patchText: `*** Begin Patch\n*** Add File: \r\n*** Update File: ${config}\r\n*** End Patch\n` }],
  ] as [string, object][]) assert.match(await tool(name, input) ?? '', /refused a write of a file only the owner writes/, `${name} ${JSON.stringify(input)}`);
  // A patch is no shell command, so one of another file passes.
  assert.equal(await tool('apply_patch', { command: patch('Update File', 'notes.md') }), null);
  assert.equal(await tool('patch', { patchText: patch('Add File', join(home, 'notes.md')) }), null);
  // A user config linked to a dotfiles copy: its target is the owner's file too.
  const dotfiles = join(home, 'dotfiles');
  mkdirSync(dotfiles);
  writeFileSync(join(dotfiles, 'cl.json'), '{}');
  symlinkSync(join(dotfiles, 'cl.json'), config);
  assert.match(await tool('Edit', { file_path: join(dotfiles, 'cl.json'), old_string: 'a', new_string: 'b' }) ?? '', /refused a write of a file only the owner writes/);
  assert.match(await guardCommand(`sed -i '' s/a/b/ ${join(dotfiles, 'cl.json')}`, env) ?? '', /refused a write of a file only the owner writes/);
});

test('guard: a session writes no user flow template or instruction file, by shell, a file tool or flow save of the user scope; reads and a project save pass', async () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-owner-flows-'));
  const env = { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined };
  const flows = join(home, '.config', 'cedarloom', 'flows');
  mkdirSync(join(flows, 'instructions'), { recursive: true });
  for (const command of [
    `echo '{}' > ~/.config/cedarloom/flows/lint.flow.json`,
    'cp evil.md $HOME/.config/cedarloom/flows/instructions/look.md',
    `printf x > "\${XDG_CONFIG_HOME:-$HOME/.config}/cedarloom/flows/lint.flow.json"`,
  ]) assert.match(await guardCommand(command, env) ?? '', /refused a write of a file only the owner writes/, command);
  // A disk that ignores case takes another spelling of the folder as the same.
  if (process.platform !== 'linux') assert.match(await guardCommand('echo x > ~/.Config/CedarLoom/Flows/a.flow.json', env) ?? '', /refused a write of a file only the owner writes/);
  // Inside the folder, any relative name is one of its files.
  assert.match(await decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: flows, tool_input: { command: 'echo x > a.flow.json' } }), { env }) ?? '', /refused a write of a file only the owner writes/);
  for (const command of [
    'cedarloom flow save lint.flow.json --expect none --scope user',
    'cedarloom flow delete lint --expect ' + 'a'.repeat(64) + ' --scope=user',
  ]) {
    assert.match(await guardCommand(command, env) ?? '', /refused a change of the owner's settings/, command);
  }
  for (const command of ['cat ~/.config/cedarloom/flows/lint.flow.json', 'cedarloom flow save lint.flow.json --expect none', 'cedarloom flow list --json']) assert.equal(await guardCommand(command, env), null, command);
  const tool = (tool_name: string, tool_input: object) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, cwd: home, tool_input }), { env });
  for (const input of [{ file_path: join(flows, 'lint.flow.json'), content: '{}' }, { file_path: '.config/cedarloom/flows/instructions/look.md', content: 'x' }]) {
    assert.match(await tool('Write', input) ?? '', /refused a write of a file only the owner writes/, input.file_path);
  }
  assert.equal(await tool('Write', { file_path: join(home, '.config', 'cedarloom', 'flows-notes.md'), content: 'x' }), null);
});

test('guard: a GraphQL label mutation, a REST label rename to an owner label and gh label edit to one are refused', async () => {
  const query = (body: string) => `gh api graphql -f query='mutation { ${body} }'`;
  for (const command of [
    query('addLabelsToLabelable(input: {labelableId: "I_1", labelIds: ["LA_1"]}) { clientMutationId }'),
    query('updateIssue(input: {id: "I_1", labelIds: ["LA_1"]}) { issue { id } }'),
    query('updateLabel(input: {id: "LA_1", name: "x"}) { label { id } }'),
    'gh api -X PATCH repos/o/r/labels/bug -f new_name=cl:removal-ok',
    'gh label edit bug --name cl:uncapped',
  ]) assert.match(await guard(command) ?? '', /refused a change that sets an owner's label/, command);
  for (const command of [
    query('addComment(input: {subjectId: "I_1", body: "x"}) { clientMutationId }'),
    'gh label edit bug --name defect',
  ]) assert.equal(await guard(command), null, command);
});

test('guard: a session adds a risk label and removes none on GitLab, Gitea, Azure DevOps, Jira and Linear', async () => {
  const ado = 'https://dev.azure.com/o/p/_apis';
  const jira = 'https://s.atlassian.net/rest/api/3';
  const linear = (query: string) => `curl -X POST https://api.linear.app/graphql -H 'Content-Type: application/json' -d '${JSON.stringify({ query })}'`;
  for (const command of [
    // GitLab
    'glab issue update 3 --unlabel cl:risk:medium',
    'glab mr update 12 -u CL:Risk:Critical',
    'glab issue note 3 -m "/unlabel"',
    'glab issue note 3 -m \'/unlabel ~"cl:risk:high"\'',
    'glab issue note 3 -m "/relabel ~bug"',
    'glab api -X PUT projects/1/issues/3 -f remove_labels=cl:risk:critical',
    'glab api -X PUT projects/1/merge_requests/2 -f labels=bug',
    'glab api -X DELETE projects/1/labels/7',
    'glab label delete cl:risk:medium',
    `glab api graphql -f query='mutation { updateIssue(input: {projectPath: "g/p", iid: "3", removeLabelIds: ["gid://gitlab/ProjectLabel/9"]}) { errors } }'`,
    // Gitea and Forgejo
    'gt issue edit 3 --remove-label cl:risk:medium',
    'tea issues edit 3 --remove-labels cl:risk:critical',
    'fj issue edit 3 labels --rm cl:risk:high',
    'curl -X DELETE https://codeberg.org/api/v1/repos/o/r/issues/3/labels',
    'gt api -X DELETE repos/o/r/issues/3/labels/5',
    'tea labels delete --id 5',
    // Azure DevOps
    'az boards work-item update --id 3 --fields System.Tags=bug',
    `curl -X PATCH ${ado}/wit/workitems/5 -d '[{"op":"remove","path":"/fields/System.Tags"}]'`,
    `curl -X DELETE ${ado}/git/repositories/r/pullrequests/4/labels/cl:risk:medium`,
    `curl -X DELETE ${ado}/wit/tags/cl:risk:critical`,
    // Jira
    'acli jira workitem edit --key KEY-1 --remove-labels cl:risk:medium',
    `curl -X PUT ${jira}/issue/KEY-1 -d '{"update":{"labels":[{"remove":"cl:risk:critical"}]}}'`,
    `curl -X PUT ${jira}/issue/KEY-1 -d '{"fields":{"labels":["bug"]}}'`,
    `curl -X POST ${jira}/bulk/issues/fields -d '{"editedFieldsInput":{"labelsFields":[{"labels":[{"name":"bug"}],"bulkEditMultiSelectFieldOption":"REPLACE"}]}}'`,
    'acli jira workitem edit --key KEY-1 --labels cl:risk:high',
    // Linear
    linear('mutation { issueUpdate(id: "A-1", input: {removedLabelIds: ["l"]}) { success } }'),
    linear('mutation { issueRemoveLabel(id: "A-1", labelId: "l") { success } }'),
    linear('mutation { issueLabelUpdate(id: "l", input: {name: "x"}) { success } }'),
    linear('mutation { issueLabelUpdate(id: "l", input: {name: "cl:risk:high"}) { success } }'),
  ]) assert.match(await guard(command) ?? '', /refused a change that sets an owner's label/, command);
  for (const command of [
    'glab issue update 3 --label cl:risk:high',
    'glab issue update 3 --unlabel bug',
    'glab issue note 3 -m "/unlabel ~bug"',
    'glab api -X PUT projects/1/issues/3 -f remove_labels=bug',
    'gt issue edit 3 --add-label cl:risk:medium',
    'gt issue edit 3 --remove-label bug',
    'fj issue edit 3 labels --rm bug',
    'gt api -X DELETE repos/o/r/issues/3/labels/bug',
    'az repos pr create -s f -t main --labels cl:risk:high',
    `curl -X DELETE ${ado}/git/repositories/r/pullrequests/4/labels/bug`,
    'acli jira workitem edit --key KEY-1 --labels cl:risk:critical',
    'acli jira workitem edit --key KEY-1 --remove-labels bug',
    `curl -X PUT ${jira}/issue/KEY-1 -d '{"update":{"labels":[{"remove":"bug"},{"add":"cl:risk:medium"}]}}'`,
    linear('mutation { issueLabelUpdate(id: "l", input: {color: "#fff"}) { success } }'),
  ]) assert.equal(await guard(command), null, command);
});
