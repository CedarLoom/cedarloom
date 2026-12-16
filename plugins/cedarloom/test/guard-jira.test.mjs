import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/guard/guard.mts', import.meta.url));

// The hook's deny reason for one Bash command, or null when it lets the call through.
const guard = (command) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, 'deny', command);
  return out.permissionDecisionReason;
};
const refuses = (pattern, commands) => {
  for (const command of commands) assert.match(guard(command) ?? 'passed', pattern, command);
};
const passes = (commands) => {
  for (const command of commands) assert.equal(guard(command), null, command);
};

const ADMIN = /refused a Jira admin operation/;
const TOKEN = /refused a command that changes an Atlassian sign-in/;
const REMOVAL = /refused a removal of a Jira work item/;
const BODY = /refused a Jira work item description edit/;
const LABEL = /refused a change that sets an owner's label/;

test('guard jira: acli removals, owner labels, description edits, sign-ins and admin commands are refused, reads pass', () => {
  refuses(REMOVAL, ['acli jira workitem delete --key KEY-1', 'acli jira workitem archive --key KEY-1 --yes', 'acli jira workitem transition --key KEY-1 --status "Won\'t Do"', 'acli jira workitem transition -k KEY-1 -s wont-do', 'acli jira workitem transition -k KEY-1 -ys Duplicate', 'acli jira workitem transition -k KEY-1 --status "$S"', 'acli jira workitem link create --out KEY-1 --in KEY-2 --type Duplicates', 'acli jira workitem link create --from-json links.json']);
  refuses(LABEL, ['acli jira workitem edit --key KEY-1 --labels cl:uncapped', 'acli jira workitem edit -k KEY-1 -l bug,cl:plan-accepted', 'acli jira workitem create -p P -t Task -s x --label cl:removal-ok', 'acli jira workitem edit --from-json w.json']);
  refuses(BODY, ['acli jira workitem edit --key KEY-1 --description x', 'acli jira workitem edit -k KEY-1 --description-file d.md']);
  refuses(TOKEN, ['acli jira auth login --site s.atlassian.net --email a@b.c --token', 'acli jira auth logout', 'acli jira auth switch', 'acli admin auth login']);
  refuses(ADMIN, ['acli jira project delete --key P', 'acli jira project create --from-project P --key Q --name q', 'acli jira field delete --id customfield_1', 'acli admin user deactivate --id u']);
  passes(['acli jira workitem view KEY-1', 'acli jira workitem search --jql "project = P"', 'acli jira workitem transition --key KEY-1 --status Done', 'acli jira workitem edit --key KEY-1 --summary x --labels bug', 'acli jira workitem comment-create --key KEY-1 --body done', 'acli jira workitem link create --out KEY-1 --in KEY-2 --type Blocks', 'acli jira auth status', 'acli jira project list', 'acli jira workitem delete --help']);
});

test('guard jira: REST requests below rest/api/2 or 3 are judged by method and resource', () => {
  refuses(REMOVAL, ['curl -X DELETE https://s.atlassian.net/rest/api/3/issue/KEY-1', 'curl -X POST https://s.atlassian.net/rest/api/3/issue/KEY-1/transitions -d \'{"transition":{"id":"31"}}\'', 'curl -X PUT https://jira.example.org/jira/rest/api/2/issue/archive -d \'{"issueIdsOrKeys":["KEY-1"]}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/issueLink -d \'{"type":{"name":"Duplicate"},"inwardIssue":{"key":"KEY-1"},"outwardIssue":{"key":"KEY-2"}}\'']);
  refuses(LABEL, ['curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"update":{"labels":[{"add":"cl:uncapped"}]}}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/issue -d \'{"fields":{"labels":["cl:plan-accepted"]}}\'', 'curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d @f.json', 'http PUT https://jira.example.org/rest/api/2/issue/KEY-1 fields:=\'{"labels":["CL:UNCAPPED"]}\'']);
  refuses(BODY, ['curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"fields":{"description":"x"}}\'']);
  refuses(ADMIN, ['curl -X PUT https://s.atlassian.net/rest/api/3/project/P -d \'{"lead":"u"}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/permissionscheme -d \'{}\'', 'wget --method=DELETE https://jira.example.org/rest/api/2/group?groupname=devs', 'curl -X POST https://s.atlassian.net/rest/api/3/webhook -d \'{}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/role -d \'{"name":"r"}\'']);
  passes(['curl https://s.atlassian.net/rest/api/3/issue/KEY-1', 'curl https://s.atlassian.net/rest/api/3/issue/KEY-1/transitions', 'curl -X POST https://s.atlassian.net/rest/api/3/search/jql -d \'{"jql":"project = P"}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/issue/KEY-1/comment -d \'{"body":"cl:uncapped is the owner\'"\'"\'s"}\'', 'curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"fields":{"summary":"x","labels":["bug"]}}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/issueLink -d \'{"type":{"name":"Blocks"},"inwardIssue":{"key":"KEY-1"},"outwardIssue":{"key":"KEY-2"}}\'']);
});
