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
