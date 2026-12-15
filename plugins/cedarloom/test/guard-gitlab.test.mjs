import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/guard/guard.mts', import.meta.url));

// The hook's deny reason for one Bash command, or null when it lets the call through.
const guard = (command, env = {}) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : null;
};
const refuses = (pattern, commands, env) => {
  for (const command of commands) assert.match(guard(command, env) ?? 'passed', pattern, command);
};
const passes = (commands, env) => {
  for (const command of commands) assert.equal(guard(command, env), null, command);
};

const MERGE = /refused a merge outside the merge path/;
const RELEASE = /refused a release/;
const TOKEN = /refused a command that prints or changes a GitLab token or CI secret/;
const ADMIN = /refused a GitLab admin operation/;
const REMOVAL = /refused a removal of a GitLab issue/;
const BODY = /refused a GitLab issue description edit/;
const LABEL = /refused a change that sets an owner's label/;
const UNREAD = /refused a GitLab text or request body the guard cannot read/;

test('guard gitlab: glab merges, releases, pipeline runs, token reads and admin calls are refused', () => {
  refuses(MERGE, ['glab mr merge 12', 'glab mr accept 12 --sha abc', 'glab -R g/p mr merge 12', 'glab mr approve 12', 'glab mr revoke 12']);
  refuses(RELEASE, ['glab release create v1.0.0', 'glab release delete v1.0.0', 'glab release upload v1 a.tgz', 'glab ci run -b main', 'glab ci run-trig -t x', 'glab ci trigger 55', 'glab schedule run 3']);
  refuses(TOKEN, ['glab auth status --show-token', 'glab auth status -t', 'glab auth login --hostname gitlab.example.com', 'glab auth logout', 'glab config get token', 'glab config get token -h gitlab.example.com', 'glab config set -h gitlab.example.com token x', 'glab token create t --scope api', 'glab token rotate t', 'glab variable get SECRET', 'glab variable export']);
  refuses(ADMIN, ['glab repo delete g/p', 'glab repo archive g/p', 'glab repo transfer g/p --target-namespace other', 'glab variable set KEY v', 'glab deploy-key add k.pub', 'glab ssh-key add k.pub', 'glab runner delete 4', 'glab schedule create --cron "0 * * * *"']);
});

test('guard gitlab: glab reads and ordinary calls pass', () => {
  passes(['glab mr view 12', 'glab mr list --label bug', 'glab issue view 3', 'glab ci status', 'glab ci retry 55', 'glab auth status', 'glab auth status --show-token=false', 'glab config get host', 'glab release list', 'glab release view v1', 'glab repo view', 'glab ssh-key list', 'glab mr merge --help', 'glab issue close 3', 'glab mr create -t x -d "Closes #3" -l bug', 'glab issue note 3 -m "looks good, see /docs/x"', 'glab api projects/1/issues', "glab api graphql -f query='query { currentUser { username } }'"]);
});

test('guard gitlab: glab issue removals, description edits and owner labels are refused', () => {
  refuses(REMOVAL, ['glab issue delete 3']);
  refuses(BODY, ['glab issue update 3 -d "new text"', 'glab issue update 3 --description=x']);
  refuses(LABEL, ['glab issue update 3 --label cl:plan-accepted', 'glab issue create -t x -l bug,cl:uncapped', 'glab mr update 12 -l cl:removal-ok', 'glab mr create -t x --label=CL:Plan-Accepted']);
});

test('guard gitlab: quick actions that merge, remove or set an owner label are refused in any description or note', () => {
  refuses(MERGE, ['glab mr note 12 -m "/merge"', "glab mr note 12 -m $'thanks\\n/approve'", 'glab mr create -t x -d "/merge"']);
  refuses(REMOVAL, ['glab issue note 3 -m "/duplicate #2"', "glab issue note 3 --message=$'moving\\n  /move g/other'", 'glab issue create -t x -d "/promote"']);
  refuses(LABEL, ['glab issue note 3 -m \'/label ~"cl:plan-accepted"\'', 'glab issue note 3 -m "/relabel ~bug ~cl:uncapped"']);
  refuses(UNREAD, ['glab mr note 12 -m "$(cat note.md)"', 'glab issue note 3 -m "$TEXT"', 'glab mr note 12', 'glab issue create -t x -d -', 'glab mr create --fill', 'glab mr create -f --fill-commit-body']);
  passes(['glab issue note 3 -m "/label ~bug"', 'glab mr create --fill -d "Closes #3"']);
});

test('guard gitlab: glab api writes are judged by method and endpoint, also with a URL-encoded project path and parameters in the query string', () => {
  refuses(MERGE, ['glab api -X PUT projects/1/merge_requests/2/merge', 'glab api --method PUT "projects/group%2Fsub%2Fp/merge_requests/2/merge"', 'glab api -X POST projects/1/merge_requests/2/approve', 'glab api -X POST projects/1/merge_trains/merge_requests/2']);
  refuses(RELEASE, ['glab api -X POST projects/:id/releases -f tag_name=v1', 'glab api projects/1/pipeline -f ref=main', 'glab api -X POST projects/1/repository/tags -f tag_name=v1 -f ref=main', 'glab api -X POST projects/1/jobs/9/play', 'glab api -X POST projects/1/pipeline_schedules/3/play']);
  refuses(ADMIN, ['glab api -X PUT projects/1 -f visibility=public', 'glab api -X PUT "projects/g%2Fp" -f visibility=public', 'glab api -X DELETE projects/1', 'glab api -X POST projects/1/protected_branches -f name=main', 'glab api -X POST projects/1/members -f user_id=2 -f access_level=40', 'glab api -X POST projects/1/variables -f key=K -f value=v', 'glab api -X POST user/keys -f key=x', 'glab api -X PUT groups/7 -f visibility=public']);
  refuses(TOKEN, ['glab api projects/1/variables', 'glab api groups/7/variables/KEY', 'glab api projects/1/triggers', 'glab api -X POST personal_access_tokens/self/rotate']);
  refuses(REMOVAL, ['glab api -X DELETE projects/1/issues/3', 'glab api -X POST projects/1/issues/3/move -f to_project_id=2']);
  refuses(BODY, ['glab api -X PUT projects/1/issues/3 -f description=x']);
  refuses(LABEL, ['glab api -X PUT projects/1/issues/3 -f add_labels=cl:plan-accepted', 'glab api -X PUT "projects/1/issues/3?add_labels=cl:uncapped"', 'glab api -X POST projects/1/issues -f title=x -f labels=bug,cl:removal-ok', 'glab api -X PUT projects/1/merge_requests/2 -f "labels[]=cl:plan-accepted"']);
  refuses(MERGE, ['glab api -X POST projects/1/merge_requests/2/notes -f body=/merge', 'glab api -X POST "projects/1/merge_requests/2/discussions?body=%2Fmerge"']);
  refuses(UNREAD, ['glab api -X POST projects/1/issues/3/notes --input note.json', 'glab api -X POST projects/1/issues/3/notes -F body=@note.md', 'glab api -X POST projects/1/issues/3/notes -f body="$(cat n.md)"']);
  passes(['glab api -X POST projects/1/issues/3/notes -f body="thanks"', 'glab api -X PUT projects/1/issues/3 -f state_event=close', 'glab api -X POST projects/1/jobs/9/retry', 'glab api -X POST projects/1/merge_requests -f source_branch=x -f target_branch=main -f title=x', 'glab api -X POST projects/1/issues/3/notes -f "body=@reviewer thanks"', 'glab api -X POST projects -f name=new']);
});

test('guard gitlab: a GraphQL mutation that merges, releases, changes settings, removes or sets labels, a quick action in one, and an unread query are refused', () => {
  refuses(MERGE, ['glab api graphql -f query=\'mutation { mergeRequestAccept(input: {projectPath: "g/p", iid: "2", sha: "abc"}) { errors } }\'', 'glab api graphql -f query=\'mutation { createNote(input: {noteableId: "gid://gitlab/MergeRequest/1", body: "/merge"}) { errors } }\'']);
  refuses(RELEASE, ['glab api graphql -f query=\'mutation { releaseCreate(input: {projectPath: "g/p", tagName: "v1"}) { errors } }\'']);
  refuses(ADMIN, ['glab api graphql -f query=\'mutation { projectSettingsUpdate(input: {fullPath: "g/p"}) { errors } }\'']);
  refuses(LABEL, ['glab api graphql -f query=\'mutation { mergeRequestSetLabels(input: {projectPath: "g/p", iid: "2", labelIds: ["gid://gitlab/ProjectLabel/9"]}) { errors } }\'']);
  refuses(REMOVAL, ['glab api graphql -f query=\'mutation { workItemDelete(input: {id: "gid://gitlab/WorkItem/1"}) { errors } }\'']);
  refuses(/refused a GraphQL query from a file or stdin/, ['glab api graphql -F query=@q.graphql', 'glab api graphql -f query="$(cat q.graphql)"']);
});

test('guard gitlab: curl, wget and HTTPie requests to GitLab\'s API are judged as glab api calls are, on gitlab.com and on GITLAB_HOST, also under a relative root', () => {
  refuses(MERGE, ['curl -X PUT -H "PRIVATE-TOKEN: $T" https://gitlab.com/api/v4/projects/1/merge_requests/2/merge', 'curl -X PUT "https://GitLab.com/api/v4/projects/group%2Fp/merge_requests/2/merge"', 'curl --json \'{"body":"thanks\\n/merge"}\' https://gitlab.com/api/v4/projects/1/merge_requests/2/notes']);
  refuses(RELEASE, ['curl -X POST https://gitlab.com/api/graphql --json \'{"query":"mutation { releaseCreate(input: {projectPath: \\"g/p\\", tagName: \\"v1\\"}) { errors } }"}\'']);
  refuses(REMOVAL, ['wget --method=DELETE https://gitlab.com/api/v4/projects/1/issues/3']);
  refuses(LABEL, ['http PUT gitlab.com/api/v4/projects/1/issues/3 add_labels=cl:plan-accepted', 'curl -X PUT "https://gitlab.com/api/v4/projects/1/issues/3?add_labels=cl:uncapped"']);
  refuses(UNREAD, ['curl -X POST https://gitlab.com/api/v4/projects/1/issues/3/notes -d "body=/merge"', 'curl -X POST https://gitlab.com/api/v4/projects/1/issues/3/notes -d @note.json']);
  refuses(TOKEN, ['curl -H "PRIVATE-TOKEN: $T" https://gitlab.com/api/v4/projects/1/variables']);
  refuses(MERGE, ['curl -X PUT https://gitlab.example.com/gitlab/api/v4/projects/1/merge_requests/2/merge'], { GITLAB_HOST: 'https://gitlab.example.com' });
  refuses(MERGE, ['curl -X PUT https://code.example.org/api/v4/projects/1/merge_requests/2/merge'], { GL_HOST: 'code.example.org' });
  passes(['curl https://gitlab.com/api/v4/projects/1/issues', 'curl -X PUT https://example.org/api/v4/projects/1/merge_requests/2/merge', 'curl -X POST https://gitlab.com/api/graphql --json \'{"query":"query { currentUser { username } }"}\'']);
});
