import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ENTRY = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));

test('a list with a malformed repository name is refused whole', () => {
  const run = spawnSync(process.execPath, [ENTRY, 'clones', '["o/r","../../x"]'], { encoding: 'utf8' });
  assert.deepEqual([run.status, run.stdout, run.stderr], [2, '', '../../x: must name a repository as owner/repo\n']);
});

test('pages names each repository and outside tracker on its own host, and null where no address is known', () => {
  const root = mkdtempSync(join(tmpdir(), 'entry-pages-'));
  mkdirSync(join(root, 'cedarloom'));
  const on = (repository: string, issues = repository) => ({ providers: { repository, issues } });
  writeFileSync(join(root, 'cedarloom', 'cedarloom.json'), JSON.stringify({
    providers: { issueMap: { PROJ: { issues: 'jira', repo: 'o/hub' }, ENG: { issues: 'linear', repo: 'o/lab' } } },
    repos: { 'o/lab': on('gitlab'), 'o/tea': on('gitea'), 'o/both': on('gitea', 'gitlab') },
  }));
  const env = { ...process.env, XDG_CONFIG_HOME: root, XDG_STATE_HOME: join(root, 'state'), GH_HOST: 'ghe.example.com', GITLAB_HOST: 'lab.example.com', GITEA_HOST: 'https://tea.example.com/git', JIRA_URL: 'jira.example.com' };
  const run = spawnSync(process.execPath, [ENTRY, 'pages', '["o/hub","o/lab","o/tea","o/both"]'], { env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const found = JSON.parse(run.stdout);
  const picked = (name: string) => ['repository', 'issue', 'pullRequest', 'item'].map((page) => found[name][page]);
  assert.deepEqual(picked('o/hub'), ['https://ghe.example.com/o/hub', 'https://ghe.example.com/o/hub/issues/{number}', 'https://ghe.example.com/o/hub/pull/{number}', 'https://ghe.example.com/o/hub/issues/{number}']);
  assert.deepEqual(picked('o/lab'), ['https://lab.example.com/o/lab', 'https://lab.example.com/o/lab/-/issues/{number}', 'https://lab.example.com/o/lab/-/merge_requests/{number}', null]);
  assert.deepEqual(picked('o/tea'), ['https://tea.example.com/git/o/tea', 'https://tea.example.com/git/o/tea/issues/{number}', 'https://tea.example.com/git/o/tea/pulls/{number}', 'https://tea.example.com/git/o/tea/issues/{number}']);
  assert.deepEqual(picked('o/both'), ['https://tea.example.com/git/o/both', 'https://lab.example.com/o/both/-/issues/{number}', 'https://tea.example.com/git/o/both/pulls/{number}', null]);
  assert.equal(found.PROJ.issue, 'https://jira.example.com/browse/PROJ-{number}');
  assert.equal(found.ENG.issue, null);
});
