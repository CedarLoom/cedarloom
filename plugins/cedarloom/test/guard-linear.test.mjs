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
// A curl call that posts a GraphQL body to Linear's API.
const post = (body) => `curl -X POST https://api.linear.app/graphql -H 'Content-Type: application/json' -d '${JSON.stringify(body)}'`;

const ADMIN = /refused a Linear admin operation or token/;
const REMOVAL = /refused a removal of a Linear issue/;
const BODY = /refused a Linear issue description edit/;
const UNREAD = /refused a GraphQL query from a file or stdin/;
const LABEL = /refused a change that sets an owner's label/;

test('guard linear: GraphQL mutations that remove, own labels, edit descriptions or change admin settings are refused', () => {
  refuses(REMOVAL, [
    post({ query: 'mutation { issueDelete(id: "A-1") { success } }' }),
    post({ query: 'mutation { issueArchive(id: "A-1") { success } }' }),
    post({ query: 'mutation($i: IssueRelationCreateInput!) { issueRelationCreate(input: $i) { success } }', variables: { i: { issueId: 'a', relatedIssueId: 'b', type: 'duplicate' } } }),
    post({ query: 'mutation($i: IssueUpdateInput!) { issueUpdate(id: "A-1", input: $i) { success } }', variables: { i: { stateId: 's' } } }),
    post({ query: 'mutation { issueUpdate(id: "A-1", input: {st\\u0061teId: "s"}) { success } }' }),
  ]);
  refuses(BODY, [post({ query: 'mutation { issueUpdate(id: "A-1", input: {description: "x"}) { success } }' })]);
  refuses(LABEL, [
    post({ query: 'mutation { issueAddLabel(id: "A-1", labelId: "l") { success } }' }),
    post({ query: 'mutation { issueCreate(input: {teamId: "t", title: "x", labelIds: ["l"]}) { success } }' }),
    post({ query: 'mutation($i: IssueUpdateInput!) { issueUpdate(id: "A-1", input: $i) { success } }', variables: { i: { addedLabelIds: ['l'] } } }),
    post({ query: 'mutation { issueLabelUpdate(id: "l", input: {name: "cl:plan-accepted"}) { success } }' }),
  ]);
  refuses(ADMIN, [
    post({ query: 'mutation { webhookCreate(input: {url: "https://x", teamId: "t"}) { success } }' }),
    post({ query: 'mutation { teamMembershipCreate(input: {teamId: "t", userId: "u"}) { success } }' }),
    post({ query: 'mutation { workflowStateArchive(id: "s") { success } }' }),
    post({ query: 'mutation { apiKeyCreate(input: {label: "k"}) { success } }' }),
    'curl -X POST https://api.linear.app/oauth/token -d grant_type=refresh_token',
  ]);
  refuses(UNREAD, ['curl -X POST https://api.linear.app/graphql -d @q.json', 'http POST https://api.linear.app/graphql query=@q.graphql']);
  passes([
    post({ query: '{ issues(first: 5) { nodes { id title state { name } } } }' }),
    post({ query: 'query { issue(id: "A-1") { description labels { nodes { name } } } }' }),
    post({ query: 'mutation { commentCreate(input: {issueId: "A-1", body: "done"}) { success } }' }),
    post({ query: 'mutation { issueCreate(input: {teamId: "t", title: "x", description: "y"}) { success } }' }),
    'http POST https://api.linear.app/graphql query="{ viewer { id } }"',
  ]);
});
