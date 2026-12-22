import { test } from 'node:test';
import { passesAll as passes, refusesAll as refuses } from '../../guard/test/guard-helper.mts';

// A curl call that posts a GraphQL body to Linear's API.
const post = (body) => `curl -X POST https://api.linear.app/graphql -H 'Content-Type: application/json' -d '${JSON.stringify(body)}'`;

test('guard linear: GraphQL mutations that remove, own labels, edit descriptions or change admin settings are refused', async () => {
  await refuses([
    post({ query: 'mutation { issueDelete(id: "A-1") { success } }' }),
    post({ query: 'mutation { issueArchive(id: "A-1") { success } }' }),
    post({ query: 'mutation($i: IssueRelationCreateInput!) { issueRelationCreate(input: $i) { success } }', variables: { i: { issueId: 'a', relatedIssueId: 'b', type: 'duplicate' } } }),
    post({ query: 'mutation($i: IssueUpdateInput!) { issueUpdate(id: "A-1", input: $i) { success } }', variables: { i: { stateId: 's' } } }),
    post({ query: 'mutation { issueUpdate(id: "A-1", input: {st\\u0061teId: "s"}) { success } }' }),
  ]);
  await refuses([post({ query: 'mutation { issueUpdate(id: "A-1", input: {description: "x"}) { success } }' })]);
  await refuses([
    post({ query: 'mutation { issueAddLabel(id: "A-1", labelId: "l") { success } }' }),
    post({ query: 'mutation { issueCreate(input: {teamId: "t", title: "x", labelIds: ["l"]}) { success } }' }),
    post({ query: 'mutation($i: IssueUpdateInput!) { issueUpdate(id: "A-1", input: $i) { success } }', variables: { i: { addedLabelIds: ['l'] } } }),
    post({ query: 'mutation { issueLabelUpdate(id: "l", input: {name: "cl:plan-accepted"}) { success } }' }),
    post({ query: 'mutation { # 5" wide\n issueLabelUpdate(id: "l", input: {name: "cl:plan-accepted"}) { success } }' }),
    post({ query: 'mutation { # 5" wide\n issueLabelUpdate(id: "l", input: {name: "cl:plan\\u002Daccepted"}) { success } }' }),
    post({ query: 'mutation { # 5" wide\n issueLabelUpdate(id: "l", input: {name: "cl:plan\\u{2D}accepted"}) { success } }' }),
    post({ query: 'mutation { # 5" wide\n issueLabelUpdate(id: "l", input: {name: "cl:plan\\u{0000002D}accepted"}) { success } }' }),
  ]);
  await refuses([
    post({ query: 'mutation { webhookCreate(input: {url: "https://x", teamId: "t"}) { success } }' }),
    post({ query: 'mutation { teamMembershipCreate(input: {teamId: "t", userId: "u"}) { success } }' }),
    post({ query: 'mutation { workflowStateArchive(id: "s") { success } }' }),
    post({ query: 'mutation { apiKeyCreate(input: {label: "k"}) { success } }' }),
    'curl -X POST https://api.linear.app/oauth/token -d grant_type=refresh_token',
  ]);
  await refuses(['curl -X POST https://api.linear.app/graphql -d @q.json', 'http POST https://api.linear.app/graphql query=@q.graphql']);
  await passes([
    post({ query: '{ issues(first: 5) { nodes { id title state { name } } } }' }),
    post({ query: 'query { issue(id: "A-1") { description labels { nodes { name } } } }' }),
    post({ query: 'mutation { commentCreate(input: {issueId: "A-1", body: "done"}) { success } }' }),
    post({ query: 'mutation { issueCreate(input: {teamId: "t", title: "x", description: "y"}) { success } }' }),
    'http POST https://api.linear.app/graphql query="{ viewer { id } }"',
  ]);
  // GraphQL's ignored tokens (a comment, commas) before the arguments, and the batch and relation forms.
  await refuses([
    post({ query: 'mutation { webhookCreate # note\n , (input: {url: "https://x"}) { success } }' }),
    post({ query: 'mutation { workflowStateArchive,(id: "s") { success } }' }),
    post({ query: 'mutation { integrationDelete(id: "i") { success } }' }),
    post({ query: 'mutation { issueRelationUpdate(id: "r", input: {type: duplicate}) { success } }' }),
    post({ query: 'mutation { issueBatchUpdate(ids: ["a"], input: {description: "x"}) { success } }' }),
    'wget --post-data \'{"query":"mutation { issueDelete(id: \\"A-1\\") { success } }"}\' https://api.linear.app/graphql',
  ]);
  await passes([post({ query: 'mutation { commentCreate(input: {issueId: "A-1", body: "The stateId is missing"}) { success } }' })]);
  await refuses([post({ query: 'mutation { webhookCreate(input: {url: "https://x", label: "stateId: x"}) { success } }' }), 'http POST https://api.linear.app/graphql query=\'mutation($i: IssueUpdateInput!) { issueUpdate(id: "A-1", input: $i) { success } }\' variables:=\'{"i":{"stateId":"s"}}\'']);
  await refuses(['http POST https://api.linear.app/graphql query=\'mutation($i: IssueUpdateInput!) { issueUpdate(id: "A-1", input: $i) { success } }\' variables[i][stateId]=s']);
  // String text is read too: a decoded escape or an escaped block quote does not hide what follows.
  await refuses([post({ query: 'mutation { commentCreate(input: {issueId: "A-1", body: "\\u005c"}) { success } issueDelete(id: "A-1") { success } }' }), post({ query: 'mutation { commentCreate(input: {issueId: "A-1", body: """a \\""" b"""}) { success } issueDelete(id: "A-1") { success } c: commentCreate(input: {issueId: "A-1", body: """c"""}) { success } }' })]);
});
