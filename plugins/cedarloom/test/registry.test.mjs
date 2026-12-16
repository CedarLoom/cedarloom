import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hosted, links, originRepository, provider, status, unguarded } from '../core/registry.mts';

test('registry: a capability refuses a provider name it does not know, and returns the provider of one it knows', () => {
  assert.throws(() => provider('session', 'tmux'));
  assert.deepEqual(provider('session', 'orca'), [process.execPath, [fileURLToPath(new URL('../providers/session/orca.mts', import.meta.url))]]);
});

test('registry: a repository or issue provider name the capability does not list is refused, an inherited key too', () => {
  assert.throws(() => status('issues', 'toString'), /issues: must be one of github/);
});

test('registry: gitlab is experimental and guarded, routes hosted calls through run.of("glab"), and parses origins', () => {
  assert.equal(status('repository', 'gitlab').experimental, true);
  assert.equal(status('repository', 'gitlab').guarded, true);
  assert.equal(unguarded({ repository: 'gitlab', issues: 'github' }), null);
  assert.equal(links('gitlab').closingLine('g/p', 4), 'Closes g/p#4');
  const seen = [];
  const baseRun = Object.assign((args) => { seen.push(['gh', args]); return '{}'; }, {
    of: (tool) => (args) => { seen.push([tool, args]); return JSON.stringify({ username: 'bot' }); },
  });
  assert.equal(hosted({ repository: 'gitlab', issues: 'github' }, baseRun).repository.login(), 'bot');
  assert.equal(seen[0][0], 'glab');
  const prev = process.env.GITLAB_HOST;
  try {
    process.env.GITLAB_HOST = 'gitlab.example.com';
    assert.equal(originRepository('git@gitlab.example.com:marcel.amirault/test_project.git'), 'marcel.amirault/test_project');
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
    // Malformed GITLAB_HOST must not break GitHub origin detection.
    process.env.GITLAB_HOST = 'bad host';
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
  } finally {
    if (prev === undefined) delete process.env.GITLAB_HOST; else process.env.GITLAB_HOST = prev;
  }
});

test('registry: gitea and forgejo are experimental and guarded, ignore bare gh runners, and resolve origins', () => {
  for (const name of ['gitea', 'forgejo']) {
    assert.equal(status('repository', name).experimental, true);
    assert.equal(status('repository', name).guarded, true);
    assert.equal(unguarded({ repository: name, issues: name }), null);
    assert.equal(links(name).closingLine('acme/app', 4), 'Closes acme/app#4');
  }
  const seen = [];
  const customRun = (args) => { seen.push(args); return JSON.stringify({ status: 200, headers: {}, body: JSON.stringify({ login: 'bot' }) }); };
  assert.equal(hosted({ repository: 'gitea', issues: 'gitea' }, { repository: customRun }).repository.login(), 'bot');
  assert.equal(seen[0][0], 'GET');
  // Bare Run functions are forwarded only to CLI repository providers (github, gitlab) and GitHub issues, never into HTTP providers.
  const ghRun = () => { throw new Error('gh runner must not reach HTTP providers'); };
  const both = hosted({ repository: 'gitea', issues: 'gitea' }, ghRun);
  assert.equal(typeof both.repository.login, 'function');
  assert.equal(typeof both.issues.id, 'function');
  const prevGitea = process.env.GITEA_HOST;
  const prevForgejo = process.env.FORGEJO_HOST;
  try {
    process.env.GITEA_HOST = 'gitea.example.com';
    process.env.FORGEJO_HOST = 'codeberg.org';
    assert.equal(originRepository('git@gitea.example.com:acme/app.git'), 'acme/app');
    assert.equal(originRepository('https://codeberg.org/acme/app.git'), 'acme/app');
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
    process.env.GITEA_HOST = 'bad host';
    process.env.FORGEJO_HOST = 'bad host';
    assert.equal(originRepository('https://github.com/owner/repo.git'), 'owner/repo');
  } finally {
    if (prevGitea === undefined) delete process.env.GITEA_HOST; else process.env.GITEA_HOST = prevGitea;
    if (prevForgejo === undefined) delete process.env.FORGEJO_HOST; else process.env.FORGEJO_HOST = prevForgejo;
  }
});
