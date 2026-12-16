import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/guard/guard.mts', import.meta.url));

// The hook's deny reason for one Bash command, or null when it lets the call through. Tests assert the decision alone, not its text.
const guard = (command, env = {}) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, ...env }, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, 'deny', command);
  return out.permissionDecisionReason;
};
const refuses = (commands) => {
  for (const command of commands) assert.notEqual(guard(command), null, command);
};
const passes = (commands) => {
  for (const command of commands) assert.equal(guard(command), null, command);
};


test('guard gitea: gt merges, releases, workflow runs, tokens and admin calls are refused, reads pass', () => {
  refuses(['gt pr merge 12', 'gt pr merge 12 --auto', 'gt -R o/r pr merge 12 --admin', 'gt --host code.example.org pr merge 3', 'gt pr review dismiss 12 7']);
  refuses(['gt release create v1', 'gt release new v1', 'gt release publish v1', 'gt release rm v1', 'gt release asset upload v1 a.tgz', 'gt tag create v1', 'gt tag rm v1', 'gt workflow run ci.yml']);
  refuses(['gt auth token', 'gt auth login --host code.example.org', 'gt auth logout', 'gt auth switch', 'gt auth refresh', 'gt runner token']);
  refuses(['gt repo edit --private', 'gt repo delete o/r', 'gt repo unarchive', 'gt repo transfer org', 'gt repo deploy-key add k.pub', 'gt repo deploy-key rm 4', 'gt ssh-key add k.pub', 'gt gpg-key delete 3', 'gt secret set TOKEN', 'gt variable rm X', 'gt branch protect main', 'gt tag unprotect v*', 'gt webhook rm 3', 'gt runner disable 2', 'gt org member publicize o', 'gt team create devs', 'gt admin user delete bob', 'gt package unlink p', 'gt issue list --sudo bob']);
  passes(['gt pr view 12', 'gt pr list', 'gt issue view 3', 'gt release list', 'gt release download v1', 'gt auth status', 'gt run rerun 5', 'gt webhook list', 'gt team member list devs', 'gt admin user list', 'gt pr merge --help', 'gt pr review submit 12 --approve', 'gt api repos/{owner}/{repo}/issues']);
  refuses(['gt runner enable 2']);
});

test('guard gitea: gt issue removals, body edits and owner labels are refused', () => {
  refuses(['gt issue delete 3', 'gt issue rm 3', 'gt pr delete 12']);
  refuses(['gt issue edit 3 --body x', 'gt issue edit 3 -b x', 'gt issue edit 3 -F b.md', 'gt issue edit 3 --editor', 'gt issue edit 3 -ye']);
  refuses(['gt issue create -t x -l bug,cl:uncapped', 'gt pr create -t x --label cl:plan-accepted', 'gt pr create -t x -dl cl:plan-accepted', 'gt issue edit 3 --add-label cl:removal-ok', 'gt issue edit 3 --add-label \'"cl:plan-accepted"\'', 'gt issue edit 3 --set-labels repo:cl:uncapped', 'gt issue edit 3 --add-label "$L"', 'gt label edit bug -n cl:plan-accepted', 'gt project workflow create --add-label cl:uncapped']);
  passes(['gt issue create -t x -l bug', 'gt issue edit 3 --title x', 'gt issue edit 3 --add-label bug', 'gt issue close 3']);
});

test('guard gitea: fj and tea merges, releases, tokens, admin calls, body edits and labels are refused', () => {
  refuses(['fj pr merge 3', 'fj -H code.example.org pr merge 3', 'tea pulls merge 3', 'tea pr m 3', 'tea -login work pr merge 3']);
  refuses(['fj release create v1', 'fj release asset create v1 a.tgz', 'fj tag delete v1', 'fj actions dispatch ci.yml', 'tea releases create --tag v1', 'tea r rm v1', 'tea releases assets create v1 a.tgz', 'tea actions workflows dispatch ci.yml', 'tea releases -login x delete v1']);
  refuses(['fj auth login', 'fj auth add-key code.example.org x', 'tea logins add --token x', 'tea login rm work', 'tea login git-credential', 'tea logout']);
  refuses(['fj repo delete o/r', 'fj repo units o/r', 'fj actions secrets create X', 'fj user key upload k.pub', 'fj org visibility o --set public', 'tea repos edit --private', 'tea branches U main', 'tea actions secrets set X', 'tea actions variables update X', 'tea ssh-keys t k.pub', 'tea admin users create', 'tea webhooks create']);
  refuses(['fj issue edit 3 body "new"', 'tea issues edit 3 --description x', 'tea issues edit 3 -description x', 'tea issue edit 3']);
  refuses(['fj issue edit 3 labels --add cl:uncapped', 'fj pr edit labels -a cl:plan-accepted', 'fj repo labels o/r edit 5 -n cl:plan-accepted', 'tea issues create -t x -L cl:uncapped', 'tea pulls edit 3 --add-labels cl:plan-accepted', 'tea issues edit 3 -add-labels cl:uncapped', 'tea labels update --id 5 --name cl:plan-accepted']);
  passes(['fj pr view 3', 'fj auth list', 'fj issue edit 3 labels --add bug', 'tea pulls list', 'tea issues list', 'tea login list', 'tea releases list', 'tea issues edit 3 --title x']);
});

test('guard gitea: gt api, tea api and curl, wget and HTTPie requests to /api/v1 are judged by method and endpoint', () => {
  refuses(['gt api -X POST repos/o/r/pulls/3/merge -f Do=merge', 'gt api -iX POST repos/{owner}/{repo}/pulls/3/merge', 'tea api -X POST /api/v1/repos/o/r/pulls/3/merge', 'curl -X POST https://codeberg.org/api/v1/repos/o/r/pulls/3/merge -d \'{"Do":"merge"}\'', 'curl -X POST https://git.example.org/gitea/api/v1/repos/o/r/pulls/3/merge', 'curl -X POST https://git.example.org/api/v1/repos/o/r/pulls/3/reviews/4/dismissals']);
  refuses(['gt api -X POST repos/o/r/releases -f tag_name=v1', 'gt api -X DELETE repos/o/r/tags/v1', 'gt api -X POST repos/o/r/actions/workflows/ci.yml/dispatches -f ref=main', 'wget --method=POST https://gitea.com/api/v1/repos/o/r/actions/runs/5/approve']);
  refuses(['gt api repos/o/r/actions/runners/registration-token', 'gt api -X POST users/me/tokens -f name=t', 'curl https://gitea.com/api/v1/token']);
  refuses(['gt api -X PATCH repos/o/r -f private=true', 'gt api -X POST repos/o/r/branch_protections -f branch_name=main', 'gt api -X PUT repos/o/r/collaborators/bob', 'gt api -X PUT repos/o/r/actions/secrets/X -f data=v', 'gt api -X DELETE orgs/o/repos', 'gt api -X POST admin/users -f username=x', 'gt api -X POST user/keys -f key=x', 'http PUT https://codeberg.org/api/v1/orgs/o/members/bob', 'gt api "repos/o/r/issues?sudo=bob"']);
  refuses(['gt api -X DELETE repos/o/r/issues/3', 'curl -X DELETE https://codeberg.org/api/v1/repos/o/r/issues/3']);
  refuses(['gt api -X PATCH repos/o/r/issues/3 -f body=x', 'gt api -X PATCH repos/o/r/issues/3 --input i.json']);
  refuses(['gt api -X POST repos/o/r/issues/3/labels -F labels=\'["cl:uncapped"]\'', 'gt api -X POST repos/o/r/issues -f title=x -F labels=\'[3]\'', 'tea api -X POST /api/v1/repos/o/r/issues/3/labels -d \'{"labels":["cl:plan-accepted"]}\'', 'curl -X PUT https://codeberg.org/api/v1/repos/o/r/issues/3/labels --json \'{"labels":[5]}\'', 'gt api -X PATCH repos/o/r/labels/5 -f name=cl:plan-accepted', 'gt api -X POST repos/o/r/projects/2/workflows -f event=item_opened']);
  // A Gitea name that decodes to /api/v4/ is judged by Gitea's rules too.
  refuses(['curl -X DELETE https://git.example.org/api/v1/repos/o/r/tags/api%2Fv4%2Fx']);
  passes(['gt api repos/o/r/issues', 'gt api -X POST repos/o/r/issues -f title=x -f body=y', 'gt api -X POST repos/o/r/issues/3/comments -f body=thanks', 'gt api -X POST repos/o/r/actions/runs/5/rerun', 'curl https://codeberg.org/api/v1/repos/o/r/pulls/3', 'gt api -X POST repos/o/r/labels -f name=cl:plan-accepted -f color=fff']);
  refuses(['gt api repos/o/r/actions/runners/registration-token', 'gt api -X POST repos/o/r/projects/2/workflows -f event=x', 'gt api -X PATCH repos/o/r/labels/3 --input l.json', 'gt api -X PATCH orgs/o/labels/3 --input l.json', 'gt api -X PATCH orgs/o/labels/3 -f name=cl:uncapped']);
  passes(['gt api repos/acme/registration-token/issues', 'gt api -X POST repos/projects/workflows/issues/3/comments -f body=thanks']);
  refuses(['tea api -X PATCH repos/o/r/labels/3 -F name=cl:uncapped', 'tea api -X PATCH repos/o/r/labels/3 -d @l.json', 'gt api admin/runners/registration-token', 'gt api orgs/o/actions/runners/registration-token']);
  passes(['gt api repos/runners/registration-token']);
});
