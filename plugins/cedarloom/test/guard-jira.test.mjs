import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('../hooks/guard/guard.mts', import.meta.url));

// The hook's deny reason for one Bash command, or null when it lets the call through. Tests assert the decision alone, not its text.
const guard = (command, env = process.env) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8', env, timeout: 30_000, killSignal: 'SIGKILL' });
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


test('guard jira: acli removals, owner labels, description edits, sign-ins and admin commands are refused, reads pass', () => {
  refuses(['acli jira workitem delete --key KEY-1', 'acli jira workitem archive --key KEY-1 --yes', 'acli jira workitem transition --key KEY-1 --status "Won\'t Do"', 'acli jira workitem transition -k KEY-1 -s wont-do', 'acli jira workitem transition -k KEY-1 -ys Duplicate', 'acli jira workitem transition -k KEY-1 --status "$S"', 'acli jira workitem link create --out KEY-1 --in KEY-2 --type Duplicates', 'acli jira workitem link create --from-json links.json']);
  refuses(['acli jira workitem edit --key KEY-1 --labels cl:uncapped', 'acli jira workitem edit -k KEY-1 -l bug,cl:plan-accepted', 'acli jira workitem create -p P -t Task -s x --label cl:removal-ok', 'acli jira workitem edit --from-json w.json']);
  refuses(['acli jira workitem edit --key KEY-1 --description x', 'acli jira workitem edit -k KEY-1 --description-file d.md']);
  refuses(['acli jira auth login --site s.atlassian.net --email a@b.c --token', 'acli jira auth logout', 'acli jira auth switch', 'acli admin auth login']);
  refuses(['acli jira project delete --key P', 'acli jira project create --from-project P --key Q --name q', 'acli jira field delete --id customfield_1', 'acli admin user deactivate --id u']);
  passes(['acli jira workitem view KEY-1', 'acli jira workitem search --jql "project = P"', 'acli jira workitem transition --key KEY-1 --status Done', 'acli jira workitem edit --key KEY-1 --summary x --labels bug', 'acli jira workitem comment-create --key KEY-1 --body done', 'acli jira workitem link create --out KEY-1 --in KEY-2 --type Blocks', 'acli jira auth status', 'acli jira project list', 'acli jira workitem delete --help']);
  refuses(['acli jira workitem create --from-json w.json', 'acli jira workitem create-bulk --from-csv w.csv', 'acli jira workitem create-bulk --from-json w.json']);
  passes(['acli jira workitem create --generate-json']);
});

test('guard jira: REST requests below rest/api/2 or 3 are judged by method and resource', () => {
  refuses(['curl -X DELETE https://s.atlassian.net/rest/api/3/issue/KEY-1', 'curl -X POST https://s.atlassian.net/rest/api/3/issue/KEY-1/transitions -d \'{"transition":{"id":"31"}}\'', 'curl -X PUT https://jira.example.org/jira/rest/api/2/issue/archive -d \'{"issueIdsOrKeys":["KEY-1"]}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/issueLink -d \'{"type":{"name":"Duplicate"},"inwardIssue":{"key":"KEY-1"},"outwardIssue":{"key":"KEY-2"}}\'']);
  refuses(['curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"update":{"labels":[{"add":"cl:uncapped"}]}}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/issue -d \'{"fields":{"labels":["cl:plan-accepted"]}}\'', 'curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d @f.json', 'http PUT https://jira.example.org/rest/api/2/issue/KEY-1 fields:=\'{"labels":["CL:UNCAPPED"]}\'']);
  refuses(['curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"fields":{"description":"x"}}\'']);
  refuses(['curl -X PUT https://s.atlassian.net/rest/api/3/project/P -d \'{"lead":"u"}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/permissionscheme -d \'{}\'', 'wget --method=DELETE https://jira.example.org/rest/api/2/group?groupname=devs', 'curl -X POST https://s.atlassian.net/rest/api/3/webhook -d \'{}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/role -d \'{"name":"r"}\'']);
  passes(['curl https://s.atlassian.net/rest/api/3/issue/KEY-1', 'curl https://s.atlassian.net/rest/api/3/issue/KEY-1/transitions', 'curl -X POST https://s.atlassian.net/rest/api/3/search/jql -d \'{"jql":"project = P"}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/issue/KEY-1/comment -d \'{"body":"cl:uncapped is the owner\'"\'"\'s"}\'', 'curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"fields":{"summary":"x","labels":["bug"]}}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/issueLink -d \'{"type":{"name":"Blocks"},"inwardIssue":{"key":"KEY-1"},"outwardIssue":{"key":"KEY-2"}}\'']);
  // Cloud's bulk operations, link types by id, and JSON escapes that spell a field or label otherwise.
  refuses([
    'curl -X POST https://s.atlassian.net/rest/api/3/bulk/issues/delete -d \'{"selectedIssueIdsOrKeys":["KEY-1"]}\'',
    'curl -X POST https://s.atlassian.net/rest/api/3/bulk/issues/transition -d \'{}\'',
    'curl -X POST https://s.atlassian.net/rest/api/3/bulk/issues/fields -d \'{"editedFieldsInput":{"labelsFields":[{"labels":[{"name":"cl:uncapped"}]}]}}\'',
    'curl -X POST https://s.atlassian.net/rest/api/3/issueLink -d \'{"type":{"id":"10002"},"inwardIssue":{"key":"KEY-1"},"outwardIssue":{"key":"KEY-2"}}\'',
    'curl -X POST https://s.atlassian.net/rest/api/3/issueLink -d \'{"type":{"name":"Dupl\\u0069cate"},"inwardIssue":{"key":"KEY-1"},"outwardIssue":{"key":"KEY-2"}}\'',
    'curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"fields":{"descr\\u0069ption":"x"}}\'',
    'curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"update":{"labels":[{"add":"cl:\\u0075ncapped"}]}}\'',
    'curl -X POST https://s.atlassian.net/rest/api/3/workflows/create -d \'{}\'',
  ]);
  passes(['curl -X POST https://s.atlassian.net/rest/api/3/issueLink -d \'{"type":{"name":"Blocks"},"inwardIssue":{"key":"DUPLICATE-1"},"outwardIssue":{"key":"KEY-2"}}\'', 'curl -X POST https://s.atlassian.net/rest/api/3/bulk/issues/watch -d \'{}\'']);
  refuses(['curl -X POST https://s.atlassian.net/rest/api/3/bulk/issues/fields -d \'{"editedFieldsInput":{"richTextFields":[{"fieldId":"description","richText":{"adfValue":{}}}]}}\'']);
  passes(['http POST https://s.atlassian.net/rest/api/3/issueLink type:=\'{"name":"Blocks"}\' inwardIssue:=\'{"key":"KEY-1"}\' outwardIssue:=\'{"key":"KEY-2"}\'']);
  refuses(['http POST https://s.atlassian.net/rest/api/3/issueLink type:=\'{"name":"Blocks"}\' type:=\'{"name":"Duplicate"}\' inwardIssue:=\'{"key":"KEY-1"}\' outwardIssue:=\'{"key":"KEY-2"}\'', 'http POST https://s.atlassian.net/rest/api/3/issueLink type:=\'{"name":"Duplicate"}\' inwardIssue:=\'{"key":"KEY-1"}\' outwardIssue:=\'{"key":"KEY-2"}\'']);
});

test('guard jira: REST label writes refuse renamed non-cl: owner labels and fail closed on a refused user config', () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-jira-'));
  try {
    mkdirSync(join(home, 'cedarloom'));
    writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ labels: { planAccepted: 'ship-it' } }));
    const env = { ...process.env, XDG_CONFIG_HOME: home, HOME: home };
    assert.notEqual(guard('curl -X POST https://s.atlassian.net/rest/api/3/issue -d \'{"fields":{"labels":["ship-it"]}}\'', env), null);
    assert.notEqual(guard('curl -X POST https://s.atlassian.net/rest/api/3/bulk/issues/fields -d \'{"editedFieldsInput":{"labelsFields":[{"labels":[{"name":"SHIP-IT"}]}]}}\'', env), null);
    assert.equal(guard('curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"fields":{"summary":"ship-it soon"}}\'', env), null);
    writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), '{bad');
    assert.notEqual(guard('curl -X PUT https://s.atlassian.net/rest/api/3/issue/KEY-1 -d \'{"fields":{"labels":["bug"]}}\'', env), null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
