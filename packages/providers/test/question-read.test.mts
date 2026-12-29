import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Editor, type IssueProvider, UNKNOWN_EDITOR } from '@cedarloom/contracts/tracker';
import { azureViewer } from '@cedarloom/tracker-azure/viewer';
import { giteaIssues } from '@cedarloom/tracker-gitea/issues';
import { gitlabIssues } from '@cedarloom/tracker-gitlab/issues';
import { jiraIssues } from '@cedarloom/tracker-jira/issues';
import { linearIssues } from '@cedarloom/tracker-linear/issues';
import { questionReadOf } from '../src/tracker/question-read.mts';

const AGENT = '<!-- cedarloom: agent -->';
const post = (author: string, body: string, at: string, editors: Editor[] = []) => ({ author, association: 'NONE', editors, body, at, url: `https://host/${at}` });
const fake = (over = {}) => ({
  login: () => 'bot',
  viewerPermission: () => 'WRITE',
  read: () => ({ ...post('bot', 'body', '2026-01-01T00:00:00Z'), number: 3, title: 't', state: 'OPEN', labels: [{ name: 'needs-human' }], repo: 'o/r', pullRequest: false }),
  comments: () => [],
  events: () => [
    { event: 'labeled', label: 'Needs-Human', actor: 'bot', at: '2026-01-02T00:00:00Z' },
    { event: 'unlabeled', label: 'needs-human', actor: 'bot', at: '2026-01-01T12:00:00Z' },
    { event: 'labeled', label: 'other', actor: 'bot', at: '2026-01-05T00:00:00Z' },
  ],
  ...over,
});

test('questionRead gives the label times, the viewer and its permission', () => {
  const read = questionReadOf(fake())('o/r', 3, 'needs-human');
  assert.deepEqual(read.needsHuman, { label: 'needs-human', labelled: '2026-01-02T00:00:00Z', unlabelled: '2026-01-01T12:00:00Z' });
  assert.equal(read.viewer, 'bot');
  assert.equal(read.viewerPermission, 'WRITE');
  assert.equal(read.kind, 'Issue');
  assert.equal(read.issue.author, 'bot');
});

test('an edited post names no author and, with the agent marker, no body', () => {
  const comments = [
    post('bot', `${AGENT}\nq`, '2026-01-03T00:00:00Z', [{ author: 'mallory', association: 'NONE' }]),
    post('bot', `${AGENT}\nq2`, '2026-01-04T00:00:00Z', [UNKNOWN_EDITOR]),
    post('bot', `${AGENT}\nq3`, '2026-01-05T00:00:00Z', [{ author: 'bot', association: 'NONE' }]),
    post('bot', `${AGENT}\nq4`, '2026-01-06T00:00:00Z'),
    post('mallory', 'mine', '2026-01-07T00:00:00Z', [UNKNOWN_EDITOR]),
  ];
  const read = questionReadOf(fake({ comments: () => comments }))('o/r', 3, 'needs-human');
  assert.deepEqual(read.comments.map((c) => [c.author, c.body === '']), [[null, true], [null, true], [null, true], ['bot', false], [null, false]]);
});

test('a pull request is refused', () => {
  const pr = fake({ read: () => ({ ...fake().read(), pullRequest: true }) });
  assert.throws(() => questionReadOf(pr)('o/r', 3, 'needs-human'), /pull request/);
});

const withEnv = <T,>(vars: Record<string, string>, fn: () => T): T => {
  const prev = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return fn(); } finally { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const replying = (...bodies: unknown[]) => {
  const urls: string[] = [];
  return { urls, run: (args: string[]) => { urls.push(args[1]!); return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(bodies[urls.length - 1]) }); } };
};

test('gitlab names its login and the higher of the project and group access level', () => withEnv({ GITLAB_HOST: 'https://gl.test', GITLAB_TOKEN: 't' }, () => {
  const { run } = replying({ username: 'raymond' }, { permissions: { project_access: { access_level: 30 }, group_access: { access_level: 40 } } }, { permissions: { project_access: null, group_access: null } });
  const p = gitlabIssues(run);
  assert.equal(p.login(), 'raymond');
  assert.equal(p.viewerPermission('g/p'), 'MAINTAIN');
  assert.equal(p.viewerPermission('g/p'), '');
}));

test('gitea names its login and maps the repository permissions', () => withEnv({ GITEA_HOST: 'https://gt.test', GITEA_TOKEN: 't' }, () => {
  const { run } = replying({ login: 'eve' }, { permissions: { admin: false, push: true, pull: true } }, { permissions: { admin: false, push: false, pull: true } });
  const p = giteaIssues(run);
  assert.equal(p.login(), 'eve');
  assert.equal(p.viewerPermission('o/r'), 'WRITE');
  assert.equal(p.viewerPermission('o/r'), 'READ');
}));

test('jira names its login and maps the project permissions', () => withEnv({ JIRA_URL: 'https://jira.test', JIRA_API_TOKEN: 't', JIRA_EMAIL: 'a@b.c' }, () => {
  const { run } = replying({ accountId: 'acc-1', emailAddress: 'a@b.c' }, { permissions: { ADMINISTER_PROJECTS: { havePermission: false }, EDIT_ISSUES: { havePermission: true }, ADD_COMMENTS: { havePermission: true } } }, { permissions: { BROWSE_PROJECTS: { havePermission: true }, EDIT_ISSUES: { havePermission: false } } });
  const p = jiraIssues(run);
  assert.equal(p.login(), 'acc-1');
  assert.equal(p.viewerPermission('PROJ'), 'WRITE');
  assert.equal(p.viewerPermission('PROJ'), 'READ');
}));

test('linear names its login and gives a team member write, an admin admin, a guest read', () => withEnv({ LINEAR_API_KEY: 'k' }, () => {
  const viewer = (v: object) => ({ data: { viewer: v } });
  const { run } = replying(viewer({ email: 'l@x.y' }), viewer({ admin: false, guest: false, teams: { nodes: [{ key: 'ENG' }] } }), viewer({ admin: false, guest: false, teams: { nodes: [{ key: 'OPS' }] } }), viewer({ admin: true, guest: false, teams: { nodes: [] } }), viewer({ admin: false, guest: true, teams: { nodes: [{ key: 'ENG' }] } }));
  const p = linearIssues(run);
  assert.equal(p.login(), 'l@x.y');
  assert.deepEqual(['ENG', 'ENG', 'ENG', 'ENG'].map((k) => p.viewerPermission(k)), ['WRITE', 'READ', 'ADMIN', 'READ']);
}));

test('azure names the login of an organization, else of the profile, and the team role', () => {
  const urls: string[] = [];
  const replies: unknown[] = [
    { authenticatedUser: { properties: { Account: { $value: 'a@b.c' } } } },
    { emailAddress: 'p@q.r' },
    { authenticatedUser: { properties: { Account: { $value: 'a@b.c' } } } },
    { value: [{ id: 't1' }, { id: 't2' }] },
    { value: [{ identity: { uniqueName: 'x@y.z' } }] },
    { value: [{ identity: { uniqueName: 'A@b.c' } }] },
  ];
  const get = <T,>(url: string) => { urls.push(url); return replies[urls.length - 1] as T; };
  const v = azureViewer(get, (repo) => ({ base: `https://dev.azure.com/${repo.split('/')[0]}`, project: repo.split('/')[1]! }), (id) => id?.uniqueName ?? null, () => ({}) as IssueProvider);
  assert.equal(v.login('org/proj'), 'a@b.c');
  assert.equal(v.login(), 'p@q.r');
  assert.equal(v.viewerPermission('org/proj'), 'WRITE');
});
