import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hosted, hostProgram, links, posting, unguarded } from '../src/registry.mts';
import { originRepository, REPO_NAME, status, supportsEvent } from '@cedarloom/contracts/names';

test('registry: supportedEvents: an event of the other capability, an unknown event and an unknown name fail closed', () => {
  for (const [capability, name, event] of [['issues', 'github', 'pr.merged'], ['repository', 'github', 'issue.labeled'], ['issues', 'github', 'schedule'], ['issues', 'github', 'toString'], ['issues', 'toString', 'issue.labeled'], ['repository', 'bitbucket', 'pr.merged']] as const) {
    assert.equal(supportsEvent(capability, name, event), false, `${capability} ${name} ${event}`);
  }
});

test('registry: gitlab is guarded, routes hosted calls through run.of("glab"), and parses origins', () => {
  assert.equal(status('repository', 'gitlab').guarded, true);
  assert.equal(unguarded({ repository: 'gitlab', issues: 'github' }), null);
  assert.equal(links('gitlab').closingLine('g/p', 4), 'Closes g/p#4');
  const seen: [string, string[]][] = [];
  const baseRun = Object.assign((args: string[]) => { seen.push(['gh', args]); return '{}'; }, {
    of: (tool: string) => (args: string[]) => { seen.push([tool, args]); return JSON.stringify({ username: 'bot' }); },
  });
  assert.equal(hosted({ repository: 'gitlab', issues: 'github' }, baseRun).repository.login(), 'bot');
  assert.equal(seen[0]?.[0], 'glab');
  const prev = process.env['GITLAB_HOST'];
  try {
    process.env['GITLAB_HOST'] = 'gitlab.example.com';
    assert.equal(originRepository('git@gitlab.example.com:marcel.amirault/test_project.git'), 'marcel.amirault/test_project');
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
    // Malformed GITLAB_HOST must not break GitHub origin detection.
    process.env['GITLAB_HOST'] = 'bad host';
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
  } finally {
    if (prev === undefined) delete process.env['GITLAB_HOST']; else process.env['GITLAB_HOST'] = prev;
  }
});

test('registry: gitea and forgejo are guarded, ignore bare gh runners, and resolve origins', () => {
  for (const name of ['gitea', 'forgejo']) {
    assert.equal(status('repository', name).guarded, true);
    assert.equal(unguarded({ repository: name, issues: name }), null);
    assert.equal(links(name).closingLine('acme/app', 4), 'Closes acme/app#4');
  }
  const seen: string[][] = [];
  const customRun = (args: string[]) => { seen.push(args); return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ login: 'bot' }) }); };
  assert.equal(hosted({ repository: 'gitea', issues: 'gitea' }, { repository: customRun }).repository.login(), 'bot');
  assert.equal(seen[0]?.[0], 'GET');
  // Bare Run functions are forwarded only to CLI repository providers (github, gitlab) and GitHub issues, never into HTTP providers.
  const ghRun = () => { throw new Error('gh runner must not reach HTTP providers'); };
  hosted({ repository: 'gitea', issues: 'gitea' }, ghRun);
  const prevGitea = process.env['GITEA_HOST'];
  const prevForgejo = process.env['FORGEJO_HOST'];
  try {
    process.env['GITEA_HOST'] = 'gitea.example.com';
    process.env['FORGEJO_HOST'] = 'codeberg.org';
    assert.equal(originRepository('git@gitea.example.com:acme/app.git'), 'acme/app');
    assert.equal(originRepository('https://codeberg.org/acme/app.git'), 'acme/app');
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
    process.env['GITEA_HOST'] = 'bad host';
    process.env['FORGEJO_HOST'] = 'bad host';
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
  } finally {
    if (prevGitea === undefined) delete process.env['GITEA_HOST']; else process.env['GITEA_HOST'] = prevGitea;
    if (prevForgejo === undefined) delete process.env['FORGEJO_HOST']; else process.env['FORGEJO_HOST'] = prevForgejo;
  }
});

test('registry: azure is guarded, ignores bare gh runners, resolves origins, and REPO_NAME accepts 2 or 3 safe segments', () => {
  assert.equal(status('repository', 'azure').guarded, true);
  assert.equal(unguarded({ repository: 'azure', issues: 'azure' }), null);
  assert.equal(hostProgram('repository', 'azure'), process.execPath);
  assert.equal(links('azure').closingLine('acme/web/app', 4), 'Fixes #4');

  // Bare Run functions must not reach HTTP repository providers.
  const ghRun = () => { throw new Error('gh runner must not reach HTTP providers'); };
  hosted({ repository: 'azure', issues: 'azure' }, ghRun);

  for (const ok of ['owner/repo', 'owner/.github', 'acme/web/app', 'acme/my.proj/my_repo-1']) assert.equal(REPO_NAME.test(ok), true, ok);
  for (const bad of ['owner', 'a/b/c/d', '../repo', 'owner/..', 'acme/../app', 'acme/web/..', 'acme/./app', '-bad/repo', 'owner/repo.git', 'acme/web/app.GIT']) assert.equal(REPO_NAME.test(bad), false, bad);

  const prev = process.env['AZURE_DEVOPS_ORG_URL'];
  try {
    delete process.env['AZURE_DEVOPS_ORG_URL'];
    assert.equal(originRepository('https://dev.azure.com/acme/web/_git/app'), 'acme/web/app');
    assert.equal(originRepository('git@ssh.dev.azure.com:v3/acme/web/app'), 'acme/web/app');
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
    process.env['AZURE_DEVOPS_ORG_URL'] = 'http://[::bad';
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
  } finally {
    if (prev === undefined) delete process.env['AZURE_DEVOPS_ORG_URL']; else process.env['AZURE_DEVOPS_ORG_URL'] = prev;
  }
});

test('registry: posting escapes a line that starts with a quick action in each issue text GitLab gets, not the action the provider writes, and changes no text for GitHub', () => {
  const bodies = (issues: string, answer: (args: string[]) => string) => {
    const sent: string[] = [];
    const run = (args: string[], input?: string) => { if (input) sent.push(input); return answer(args); };
    const tracker = posting({ repository: 'github', issues }, { issues: run }).issues;
    tracker.create('o/r', 'T', [], 'a\n/merge');
    tracker.edit('o/r', 1, { body: '/label ~x' });
    tracker.comment('o/r', 1, 'b\n  /close');
    tracker.close('o/r', 1, { duplicateOf: 2, comment: '/tag v1' });
    return sent;
  };
  const gitlab = bodies('gitlab', () => JSON.stringify({ status: 200, headers: {}, body: '{}' })).map((input) => JSON.parse(JSON.parse(input).body ?? '{}'));
  assert.deepEqual(gitlab.map((b) => b.description ?? b.body).filter((b) => b !== undefined), ['a\n\\/merge', '\\/label ~x', 'b\n  \\/close', '\\/tag v1', '/duplicate #2']);
  assert.deepEqual(bodies('github', () => '').slice(0, 3), ['a\n/merge', '/label ~x', 'b\n  /close']);
});
