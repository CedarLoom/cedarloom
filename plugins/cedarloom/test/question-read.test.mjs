import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNKNOWN_EDITOR } from '../providers/tracker/contract.mts';
import { azureViewer } from '../providers/tracker/azure/viewer.mts';
import { giteaIssues } from '../providers/tracker/gitea/issues.mts';
import { gitlabIssues } from '../providers/tracker/gitlab/issues.mts';
import { jiraIssues } from '../providers/tracker/jira/issues.mts';
import { linearIssues } from '../providers/tracker/linear/issues.mts';
import { questionReadOf } from '../providers/tracker/question-read.mts';

const AGENT = '<!-- cedarloom: agent -->';
const post = (author, body, at, editors = []) => ({ author, association: 'NONE', editors, body, at, url: `https://host/${at}` });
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

test('a post edited by anyone but the viewer names no author and, with the agent marker, no body', () => {
  const comments = [
    post('bot', `${AGENT}\nq`, '2026-01-03T00:00:00Z', [{ author: 'mallory', association: 'NONE' }]),
    post('bot', `${AGENT}\nq2`, '2026-01-04T00:00:00Z', [UNKNOWN_EDITOR]),
    post('bot', `${AGENT}\nq3`, '2026-01-05T00:00:00Z', [{ author: 'BOT', association: 'NONE' }]),
    post('mallory', 'mine', '2026-01-06T00:00:00Z', [UNKNOWN_EDITOR]),
  ];
  const read = questionReadOf(fake({ comments: () => comments }))('o/r', 3, 'needs-human');
  assert.deepEqual(read.comments.map((c) => [c.author, c.body === '']), [[null, true], [null, true], ['bot', false], [null, false]]);
});

const withEnv = (vars, fn) => {
  const prev = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return fn(); } finally { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const replying = (...bodies) => {
  const urls = [];
  return { urls, run: (args) => { urls.push(args[1]); return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify(bodies[urls.length - 1]) }); } };
};

test('gitlab names its login and the higher of the project and group access level', () => withEnv({ GITLAB_HOST: 'https://gl.test', GITLAB_TOKEN: 't' }, () => {
  const { run, urls } = replying({ username: 'raymond' }, { permissions: { project_access: { access_level: 30 }, group_access: { access_level: 40 } } }, { permissions: { project_access: null, group_access: null } });
  const p = gitlabIssues(run);
  assert.equal(p.login(), 'raymond');
  assert.equal(p.viewerPermission('g/p'), 'MAINTAIN');
  assert.equal(p.viewerPermission('g/p'), '');
  assert.deepEqual(urls, ['https://gl.test/api/v4/user', 'https://gl.test/api/v4/projects/g%2Fp', 'https://gl.test/api/v4/projects/g%2Fp']);
}));

test('gitea names its login and maps the repository permissions', () => withEnv({ GITEA_HOST: 'https://gt.test', GITEA_TOKEN: 't' }, () => {
  const { run } = replying({ login: 'eve' }, { permissions: { admin: false, push: true, pull: true } }, { permissions: { admin: false, push: false, pull: true } });
  const p = giteaIssues(run);
  assert.equal(p.login(), 'eve');
  assert.equal(p.viewerPermission('o/r'), 'WRITE');
  assert.equal(p.viewerPermission('o/r'), 'READ');
}));

test('jira names its login and maps the project permissions', () => withEnv({ JIRA_HOST: 'https://jira.test', JIRA_TOKEN: 't', JIRA_EMAIL: 'a@b.c' }, () => {
  const { run, urls } = replying({ accountId: 'acc-1', emailAddress: 'a@b.c' }, { permissions: { ADMINISTER_PROJECTS: { havePermission: false }, EDIT_ISSUES: { havePermission: true }, ADD_COMMENTS: { havePermission: true } } }, { permissions: { BROWSE_PROJECTS: { havePermission: true }, EDIT_ISSUES: { havePermission: false } } });
  const p = jiraIssues(run);
  assert.equal(p.login(), 'a@b.c');
  assert.equal(p.viewerPermission('PROJ'), 'WRITE');
  assert.equal(p.viewerPermission('PROJ'), 'READ');
  assert.match(urls[1], /\/mypermissions\?projectKey=PROJ&permissions=ADMINISTER_PROJECTS,EDIT_ISSUES,ADD_COMMENTS,BROWSE_PROJECTS$/);
}));

test('linear names its login and gives a team member write, an admin admin, a guest read', () => withEnv({ LINEAR_API_KEY: 'k' }, () => {
  const viewer = (v) => ({ data: { viewer: v } });
  const { run } = replying(viewer({ email: 'l@x.y' }), viewer({ admin: false, guest: false, teams: { nodes: [{ key: 'ENG' }] } }), viewer({ admin: false, guest: false, teams: { nodes: [{ key: 'OPS' }] } }), viewer({ admin: true, guest: false, teams: { nodes: [] } }), viewer({ admin: false, guest: true, teams: { nodes: [{ key: 'ENG' }] } }));
  const p = linearIssues(run);
  assert.equal(p.login(), 'l@x.y');
  assert.deepEqual(['ENG', 'ENG', 'ENG', 'ENG'].map((k) => p.viewerPermission(k)), ['WRITE', 'READ', 'ADMIN', 'READ']);
}));

test('azure names the login of an organization, else of the profile, and the team role', () => {
  const urls = [];
  const replies = [
    { authenticatedUser: { properties: { Account: { $value: 'a@b.c' } } } },
    { emailAddress: 'p@q.r' },
    { authenticatedUser: { properties: { Account: { $value: 'a@b.c' } } } },
    { value: [{ id: 't1' }, { id: 't2' }] },
    { value: [{ identity: { uniqueName: 'x@y.z' } }] },
    { value: [{ identity: { uniqueName: 'A@b.c' } }] },
  ];
  const get = (url) => { urls.push(url); return replies[urls.length - 1]; };
  const v = azureViewer(get, (repo) => ({ base: `https://dev.azure.com/${repo.split('/')[0]}`, project: repo.split('/')[1] }), (id) => id?.uniqueName ?? null, () => ({}));
  assert.equal(v.login('org/proj'), 'a@b.c');
  assert.equal(v.login(), 'p@q.r');
  assert.equal(v.viewerPermission('org/proj'), 'WRITE');
  assert.equal(urls[0], 'https://dev.azure.com/org/_apis/connectionData');
  assert.match(urls[1], /^https:\/\/app\.vssps\.visualstudio\.com\/_apis\/profile\/profiles\/me/);
});
