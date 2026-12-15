import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/guard/guard.mts', import.meta.url));

// The hook's deny reason for one Bash command, or null when it lets the call through.
const guard = (command, env = {}) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, 'deny', command);
  return out.permissionDecisionReason;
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
  refuses(MERGE, ['glab mr merge 12', 'glab mr accept 12 --sha abc', 'glab -R g/p mr merge 12', 'glab mr approve 12', 'glab mr revoke 12', 'glab mr unapprove 12', 'glab mr create -t x -d y --auto-merge']);
  refuses(RELEASE, ['glab release create v1.0.0', 'glab release delete v1.0.0', 'glab release upload v1 a.tgz', 'glab ci run -b main', 'glab ci create -b main', 'glab pipe run', 'glab ci run-trig -t x', 'glab ci trigger 55', 'glab schedule run 3', 'glab skd run 3']);
  refuses(TOKEN, ['glab auth status --show-token', 'glab auth status -t', 'glab auth login --hostname gitlab.example.com', 'glab auth logout', 'glab config get token', 'glab config get token --host gitlab.example.com', 'glab config set --host gitlab.example.com token x', 'glab conf get GITLAB_TOKEN', 'glab config get job_token', 'glab token create t --scope api', 'glab token new t', 'glab token rotate t', 'glab token rm t', 'glab variable get SECRET', 'glab var ex', 'glab variable list -F json']);
  refuses(ADMIN, ['glab repo delete g/p', 'glab project delete g/p', 'glab repo update --archive', 'glab repo transfer g/p --target-namespace other', 'glab repo members add -u bob', 'glab variable set KEY v', 'glab var new KEY v', 'glab deploy-key add k.pub', 'glab ssh-key add k.pub', 'glab runner delete 4', 'glab schedule create --cron "0 * * * *"']);
});

test('guard gitlab: glab reads and ordinary calls pass', () => {
  passes(['glab mr view 12', 'glab mr list --label bug', 'glab issue view 3', 'glab ci status', 'glab ci retry 55', 'glab auth status', 'glab auth status --show-token=false', 'glab config get host', 'glab release list', 'glab release view v1', 'glab repo view', 'glab repo archive g/p', 'glab ssh-key list', 'glab mr merge --help', 'glab mr merge -h', 'glab mr note list 12', 'glab issue close 3', 'glab mr create -t x -d "Closes #3" -l bug', 'glab issue note 3 -m "looks good, see /docs/x"', 'glab api projects/1/issues', "glab api graphql -f query='query { currentUser { username } }'"]);
});

test('guard gitlab: glab issue removals, description edits and owner labels are refused', () => {
  refuses(REMOVAL, ['glab issue delete 3', 'glab issue del 3', 'glab mr delete 12', 'glab work-items delete 4', 'glab work-items update 4 --status wont-do']);
  refuses(BODY, ['glab issue update 3 -d "new text"', 'glab issue update 3 --description=x']);
  refuses(LABEL, ['glab issue update 3 --label cl:plan-accepted', 'glab issue create -t x -l bug,cl:uncapped', 'glab issue new -t x -l cl:uncapped', 'glab mr update 12 -l cl:removal-ok', 'glab mr create -t x --label=CL:Plan-Accepted', 'glab mr create -t x -d y --copy-issue-labels']);
});

test('guard gitlab: quick actions that merge, remove or set an owner label are refused in any description or note', () => {
  refuses(MERGE, ['glab mr note 12 -m "/merge"', 'glab mr comment 12 -m "/MERGE"', "glab mr note 12 -m $'thanks\\n/approve'", 'glab mr note 12 -m "/submit_review approve"', 'glab mr create -t x -d "/merge"']);
  refuses(RELEASE, ['glab mr note 12 -m "/run_pipeline"']);
  refuses(REMOVAL, ['glab issue note 3 -m "/duplicate #2"', "glab issue note 3 --message=$'moving\\n  /move g/other'", 'glab issue create -t x -d "/promote"', 'glab issue note 3 -m "/status Won\'t do"']);
  refuses(LABEL, ['glab issue note 3 -m \'/label ~"cl:plan-accepted"\'', 'glab issue note 3 -m "/relabel ~bug ~cl:uncapped"', 'glab issue note 3 -m "/labels cl:uncapped"', 'glab issue note 3 -m "/label ~123"', 'glab issue note 3 -m "/copy_metadata #2"']);
  refuses(UNREAD, ['glab mr note 12 -m "$(cat note.md)"', 'glab issue note 3 -m "$TEXT"', 'glab mr note 12', 'glab mr note create 12', 'glab issue create -t x -d -', 'glab issue create -t x --description-file d.md', 'glab mr create -t x --template bug', 'glab mr create --fill', 'glab mr update 12 --fill', 'glab mr create -f --fill-commit-body']);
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
  refuses(UNREAD, ['glab api -X POST projects/1/issues/3/notes --input note.json', 'glab api -X POST projects/1/issues/3/notes -F body=@note.md', 'glab api -X POST projects/1/issues/3/notes -f body="$(cat n.md)"', 'glab api -X PUT projects/1/merge_requests/2/:x --placeholder x=merge']);
  refuses(TOKEN, ['glab api projects/1', 'glab api "projects/g%2Fp"', 'glab api projects/1/pipeline_schedules/3']);
  refuses(RELEASE, ['glab api -X POST projects/1/merge_requests/2/pipelines', 'glab api -X POST projects/1/ref/feat/x/trigger/pipeline -f token=t']);
  refuses(MERGE, ['glab api -X POST projects/1/repository/commits/abc/comments -f note=/merge', 'glab api -X PUT projects/1/merge_requests/2/merge.json']);
  refuses(REMOVAL, ['glab api -X POST "projects/1/issues/3?_method=DELETE"']);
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
  refuses(MERGE, ['curl -X PUT https://gitlab.example.com/gitlab/api/v4/projects/1/merge_requests/2/merge', 'curl -X PUT https://code.example.org/api/v4/projects/1/merge_requests/2/merge']);
  passes(['curl https://gitlab.com/api/v4/projects/1/issues', 'curl -X PUT https://example.org/v4/projects/1/merge_requests/2/merge', 'curl -X POST https://gitlab.com/api/graphql --json \'{"query":"query { currentUser { username } }"}\'']);
  // A host that serves GitHub's API is judged by GitHub's rules alone, which read no label ids.
  passes(['curl -X POST https://ghe.example/api/graphql --json \'{"query":"mutation { addLabelsToLabelable(input: {labelableId: \\"x\\", labelIds: [\\"y\\"]}) { clientMutationId } }"}\''], { GH_HOST: 'ghe.example' });
  refuses(LABEL, ['curl -X POST https://gitlab.example.com/api/graphql --json \'{"query":"mutation { mergeRequestSetLabels(input: {projectPath: \\"g/p\\", iid: \\"2\\", labelIds: [\\"y\\"]}) { errors } }"}\''], { GH_HOST: 'ghe.example' });
});

test('guard gitlab: bundled, escaped, suffixed, squeezed and query-string forms of a refused call are refused', () => {
  refuses(MERGE, [
    'curl -X POST https://gitlab.com/api/graphql.json --json \'{"query":"mutation{mergeRequestAccept(input:{projectPath:\\"g/p\\",iid:\\"2\\"}){errors}}"}\'',
    'curl -L -X PUT https://gitlab.com//api//v4//projects/1/merge_requests/2/merge',
    'curl -X POST \'https://gitlab.com/api/graphql?query=mutation%7BmergeRequestAccept(input:%7BprojectPath:%22g/p%22,iid:%222%22%7D)%7Berrors%7D%7D\'',
    'glab api -iX PUT projects/1/merge_requests/2/merge',
    'glab api -X POST projects/1/merge_requests/2/notes -if body=/merge',
    'glab api graphql -f query=\'mutation { createNote(input: {noteableId: "gid://gitlab/MergeRequest/1", body: "\\/merge"}) { errors } }\'',
    'glab api graphql -f query=\'mutation { createNote(input: {noteableId: "gid://gitlab/MergeRequest/1", body: "x\\u000a/merge"}) { errors } }\'',
    'glab mr create -t x -yd "/merge"',
    'glab api -X PUT projects/merge_requests%2Fx/merge_requests/2/merge',
  ]);
  refuses(ADMIN, ['curl -X DELETE https://gitlab.com/api/v4/projects/acme%2Fpackages%2Fcore', 'glab api graphql -f query=\'mutation { groupSecretCreate(input: {groupPath: "g", name: "X", value: "v"}) { errors } }\'', 'glab api -X POST applications -f name=x']);
  refuses(TOKEN, ['glab api graphql -f query=\'query { project(fullPath: "g/p") { ciVariables { nodes { key value } } } }\'', 'glab ci get -p 123 --with-variables']);
  refuses(LABEL, ['glab mr update 12 -yl cl:plan-accepted', 'glab issue note 3 -m \'/label ~bug,~"cl:uncapped"\'', 'http -I PUT gitlab.com/api/v4/projects/1/issues/3 add_labels==cl:uncapped', 'curl -X PUT --url-query add_labels=cl:uncapped https://gitlab.com/api/v4/projects/1/issues/3', 'glab label edit --label-id 5 --new-name cl:plan-accepted']);
  refuses(BODY, ['glab issue update 3 -cd "new text"']);
  refuses(REMOVAL, ['glab api graphql -f query=\'mutation { promoteToEpic(input: {projectPath: "g/p", iid: "3"}) { errors } }\'', 'glab api -X DELETE groups/7/epics/3']);
  refuses(UNREAD, ['glab mr create -yf', 'glab mr create -t x --recover']);
  passes(['glab api "groups/1/projects?simple=true"', 'glab api groups/1/subgroups', 'glab api "projects/team%2Fvariables%2Fdemo/issues"', 'glab api projects/1/repository/files/variables%2Fa.yml/raw', 'glab mr note draft list 12', 'glab mr note reopen 12 abc', 'glab cluster agent list', 'glab api -X POST projects/1/ci/lint -f content=x', "glab api graphql -f 'query=query ($fullPath: ID!) { project(fullPath: $fullPath) { name } }' -f fullPath=team/example", 'http POST https://gitlab.com/api/graphql \'query:="query { currentUser { username } }"\'']);
});

test('guard gitlab: shell-filled HTTPie queries, published drafts, project lists, schedule variables and unread renames are refused', () => {
  refuses(/refused a GraphQL query from a file or stdin/, ['http POST https://gitlab.com/api/graphql \'query:="query { project(fullPath: \\"g/p\\") { \'"$FIELD"\' } }"\'', 'curl -G --url-query query@q.graphql https://gitlab.com/api/graphql']);
  refuses(UNREAD, ['glab mr note draft publish 12 --yes', 'glab api -X POST projects/1/merge_requests/2/draft_notes/bulk_publish', 'glab mr create -yft Example']);
  refuses(/refused a GraphQL query from a file or stdin/, ['curl -X POST "https://gitlab.com/api/graphql?query=$(cat q.txt)"', 'curl -X POST --url-query "query=$(cat q.txt)" https://gitlab.com/api/graphql']);
  refuses(TOKEN, ['glab api users/1/starred_projects', 'glab api "projects?simple=true&simple=false"', 'glab api graphql -f query=\'query { project(fullPath: "g/p") { pipelineSchedules { nodes { variables @include(if: true) { nodes { value } } } } } }\'']);
  refuses(ADMIN, ['glab api graphql -f query=\'mutation { runnerBulkPause(input: {ids: ["gid://gitlab/Ci::Runner/1"], paused: true}) { errors } }\'']);
  refuses(TOKEN, ['glab api projects', 'glab api groups/1/projects', 'glab ci stats -p 123 --with-variables', 'glab api graphql -f query=\'query { project(fullPath: "g/p") { pipelineSchedules { nodes { variables { nodes { key value } } } } } }\'', 'glab api graphql -f query=\'query { project(fullPath: "g/p") { pipeline(iid: "5") { manualVariables { nodes { value } } } } }\'']);
  refuses(LABEL, ['glab label edit --label-id 5 --new-name "$NAME"', 'glab api -X PUT projects/1/labels/5 --input l.json']);
  refuses(REMOVAL, ['curl -X POST https://gitlab.com/api/graphql --json \'{"variables":{"input":{"statusWidget":{"status":"x"}}},"query":"mutation($input: WorkItemUpdateInput!) { workItemUpdate(input: $input) { errors } }"}\'']);
  passes(['glab api "projects?simple=true"', 'glab api groups/pipeline_schedules/issues', 'glab mr note 3 -m "-f is the flag"', 'glab mr create -t x -yf=false', 'curl --url-query per_page@n.txt https://gitlab.com/api/v4/projects/1/issues', 'glab api graphql -f query=\'mutation { createNote(input: {noteableId: "gid://gitlab/Issue/1", body: "the runner is down"}) { errors } }\'']);
});
