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


test('guard azure: az merges, runs, tokens and admin commands are refused, reads pass', () => {
  refuses(['az repos pr update --id 5 --status completed', 'az repos pr update --id 5 --stat Completed', 'az repos pr update --id 5 --status=@s.txt', 'az repos pr update --id 5 --auto-complete', 'az repos pr update --id 5 --auto-complete true', 'az repos pr update --id 5 --bypass-policy --bypass-policy-reason x', 'az repos pr create -s f -t main --auto-complete']);
  refuses(['az pipelines run --name ci', 'az pipelines build queue --definition-id 3', 'az pipelines release create --definition-name r', 'az artifacts universal publish --feed f --name p --version 1.0.0 --path .']);
  refuses(['az login', 'az devops login --organization https://dev.azure.com/o', 'az account get-access-token', 'az account set -s sub', 'az devops logout']);
  refuses(['az repos delete --id r', 'az repos update --id r --default-branch dev', 'az repos policy approver-count create --minimum-approver-count 0', 'az repos policy delete --id 3', 'az repos ref lock --name heads/main', 'az devops security group membership add --group-id g --member-id m', 'az devops security permission update --id n --subject s --token t --allow-bit 1', 'az devops project delete --id p', 'az devops user add --email-id a@b.c --license-type express', 'az devops extension install --extension-id e --publisher-id p', 'az devops service-endpoint github create --name g --github-url u', 'az pipelines variable-group variable update --group-id 1 --name X --value y', 'az pipelines variable create --name X --pipeline-name ci']);
  passes(['az repos pr list', 'az repos pr show --id 5', 'az repos pr update --id 5 --status abandoned', 'az repos pr update --id 5 --auto-complete false', 'az repos pr update --id 5 --title x', 'az repos pr set-vote --id 5 --vote approve', 'az repos pr policy queue --id 5 --evaluation-id e', 'az pipelines build cancel --build-id 9', 'az pipelines runs list', 'az repos ref create --name heads/f --object-id 0', 'az account show', 'az devops configure --defaults project=p', 'az repos pr update --help']);
  refuses(['az devops team create --name t', 'az devops admin banner add --message m', 'az devops migrations create --repository-id 00000000-0000-0000-0000-000000000001 --target-repository https://github.com/o/r']);
});

test('guard azure: work item removals, description edits, unread values and owner labels are refused', () => {
  refuses(['az boards work-item delete --id 3', 'az boards work-item delete --id 3 --destroy --yes', 'az boards work-item update --id 3 --state Removed', 'az boards work-item update --id 3 -f System.State=removed', 'az boards work-item update --id 3 --fields Title=x State=Removed']);
  refuses(['az boards work-item update --id 3 --description x', 'az boards work-item update --id 3 -d x', 'az boards work-item update --id 3 --fields System.Description=x']);
  refuses(['az boards work-item update --id 3 --fields @f.json', 'az boards work-item update --id 3 --state "$S"']);
  refuses(['az boards work-item create --type Bug --title x --fields "System.Tags=bug; cl:uncapped"', 'az boards work-item update --id 3 -f Tags=cl:plan-accepted', 'az boards work-item update --id 3 --fields "Tags=$T"', 'az repos pr create -s f -t main --labels "bug cl:plan-accepted"']);
  passes(['az boards work-item show --id 3', 'az boards work-item update --id 3 --discussion done', 'az boards work-item update --id 3 --state Closed --title y', 'az boards work-item create --type Bug --title x --description y --fields System.Tags=bug', 'az boards query --wiql "select [System.Id] from WorkItems"']);
});

test('guard azure: REST requests below _apis from az devops invoke, az rest, curl, wget and HTTPie are judged', () => {
  refuses(['curl -X PATCH https://dev.azure.com/o/p/_apis/git/repositories/r/pullrequests/4?api-version=7.1 -d \'{"status":"completed","lastMergeSourceCommit":{"commitId":"c"}}\'', 'curl -X PATCH https://dev.azure.com/o/p/_apis/git/repositories/r/pullRequests/4 --json \'{"status":3}\'', 'curl -X PATCH https://o.visualstudio.com/p/_apis/git/repositories/r/pullrequests/4 -d \'{"autoCompleteSetBy":{"id":"u"}}\'', 'curl -X PATCH https://tfs.example.org/tfs/DefaultCollection/p/_apis/git/repositories/r/pullrequests/4 -d @pr.json', 'az rest -m patch -u https://dev.azure.com/o/p/_apis/git/repositories/r/pullrequests/4 -b \'{"status":"completed"}\'', 'az devops invoke --area git --resource pullRequests --http-method PATCH --in-file pr.json']);
  refuses(['curl -X POST https://dev.azure.com/o/p/_apis/pipelines/3/runs -d \'{}\'', 'curl -X POST https://dev.azure.com/o/p/_apis/build/builds -d \'{"definition":{"id":3}}\'', 'http POST https://vsrm.dev.azure.com/o/p/_apis/release/releases definitionId:=3', 'az devops invoke --area release --resource releases --http-method POST --in-file r.json']);
  refuses(['curl https://vssps.dev.azure.com/o/_apis/tokens/pats?api-version=7.1-preview.1', 'curl -X POST https://vssps.dev.azure.com/o/_apis/Tokens/Pats -d \'{"displayName":"t"}\'', 'az devops invoke --area tokens --resource pats']);
  refuses(['curl -X POST https://dev.azure.com/o/p/_apis/policy/configurations -d \'{}\'', 'curl -X DELETE https://dev.azure.com/o/p/_apis/git/repositories/r', 'curl -X PATCH https://dev.azure.com/o/p/_apis/git/repositories/r/refs?filter=heads/main -d \'{"isLocked":true}\'', 'wget --method=PUT https://vssps.dev.azure.com/o/_apis/graph/memberships/a/b', 'curl -X POST https://dev.azure.com/o/p/_apis/distributedtask/variablegroups -d \'{}\'', 'curl -X DELETE https://dev.azure.com/o/_apis/projects/p', 'az devops invoke --area policy --resource configurations --http-method POST --in-file p.json']);
  refuses(['curl -X DELETE https://dev.azure.com/o/p/_apis/wit/workitems/5', 'curl -X DELETE https://dev.azure.com/o/p/_apis/wit/recyclebin/5', 'curl -X PATCH https://dev.azure.com/o/_apis/wit/workitems/5 -H "Content-Type: application/json-patch+json" -d \'[{"op":"add","path":"/fields/System.State","value":"Removed"}]\'', 'az devops invoke --area wit --resource workItems --http-method DELETE --route-parameters id=5']);
  refuses(['curl -X PATCH https://dev.azure.com/o/_apis/wit/workitems/5 -d \'[{"op":"replace","path":"/fields/System.Description","value":"x"}]\'']);
  refuses(['curl -X PATCH https://dev.azure.com/o/_apis/wit/workitems/5 -d @patch.json', 'az devops invoke --area wit --resource workItems --http-method PATCH --in-file w.json', 'curl -X POST https://dev.azure.com/o/_apis/wit/$batch -d @b.json']);
  refuses(['curl -X POST \'https://dev.azure.com/o/p/_apis/wit/workitems/$Bug\' -d \'[{"op":"add","path":"/fields/System.Tags","value":"x; cl:uncapped"}]\'', 'curl -X POST https://dev.azure.com/o/p/_apis/git/repositories/r/pullrequests/4/labels -d \'{"name":"cl:plan-accepted"}\'', 'curl -X PATCH https://dev.azure.com/o/p/_apis/wit/tags/7 -d \'{"name":"cl:uncapped"}\'']);
  passes(['curl https://dev.azure.com/o/p/_apis/git/repositories/r/pullrequests/4', 'az rest -u https://dev.azure.com/o/_apis/projects', 'curl -X PATCH https://dev.azure.com/o/p/_apis/git/repositories/r/pullrequests/4 -d \'{"status":"abandoned"}\'', 'curl -X POST https://dev.azure.com/o/p/_apis/git/repositories/r/pullrequests/4/threads -d \'{"comments":[{"content":"ok"}]}\'', 'curl -X POST \'https://dev.azure.com/o/p/_apis/wit/workitems/$Bug\' -d \'[{"op":"add","path":"/fields/System.Description","value":"x"}]\'', 'az devops invoke --area wit --resource workItems --route-parameters id=5']);
  refuses(['az devops invoke --area git --resource pullRequests --http-method PATCH --in-file pr.json', 'az devops invoke --area git --resource pullRequestLabels --http-method POST --in-file l.json', 'az devops invoke --area git --resource refs --http-method PATCH --in-file lock.json']);
  passes(['az devops invoke --area git --resource pullRequestThreads --http-method POST --in-file comment.json --route-parameters project=Demo repositoryId=Repo pullRequestId=4', 'az devops invoke --area git --resource refs --http-method POST --in-file refs.json']);
});

