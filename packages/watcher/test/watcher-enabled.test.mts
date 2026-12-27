import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';
import { memory } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-enabled-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
// acme is off but acme/api is not, beta is watched but beta/off is off, and o/off is off.
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: {
  owners: { acme: { workMode: 'off', repos: { 'acme/api': { workMode: 'build' } } }, beta: { repos: { 'beta/off': { workMode: 'off' } } } },
  repos: { 'o/off': { workMode: 'off' }, 'o/on': {} },
} }));

// gh: o/off has no open pull request and its #7 merged, with no runs, texts or labels; every other call fails, so no polled repository gets past its login read.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "pr list -R o/off --state open"*) echo '[]' ;;
  "pr view 7 -R o/off --json number,"*) echo '{"number":7,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/5-x","headRefOid":"a1","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"UNKNOWN","autoMergeRequest":null,"createdAt":"2026-12-09T01:00:00Z","closedAt":"2026-12-09T03:00:00Z","mergedAt":"2026-12-09T03:00:00Z","mergeCommit":null}' ;;
  "api --paginate repos/o/off/pulls/7/commits"*) : ;;
  "api --paginate repos/o/off/actions/runs"*|"api -i repos/o/off/issues/7/"*|"api -i repos/o/off/pulls/7/"*) ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
linkGit(bin);
process.env['PATH'] = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data'), CLAUDE_CODE_TMPDIR: join(root, 'scratch') });

// A session provider that logs each call; every job has ended and each cleanup removes its job.
const calls = join(root, 'calls.log');
const providerScript = installSessionProvider(`import { appendFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, cmd + ' ' + id + '\\n');
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'done', result: null } : { job: id, removed: true }));
`);
const { cycle } = await import('../src/poll/cycle.mts');

test('watcher poll: a repository of work mode off is not polled, one with another mode under an owner of work mode off is, and the off one\'s merged pull request frees its job', async () => {
  writeFileSync(calls, '');
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'j', sessionProvider: providerScript, repo: 'o/off', branch: 'feat/5-x', issue: 5, pr: 7, started: '2026-12-09T00:00:00Z', handled: true }]));
  const listed = (name: string) => ({ nameWithOwner: name, isArchived: false, isFork: false, viewerPermission: 'WRITE' });
  const { repos } = await cycle({ ...memory(), discovered: new Map([['beta', { at: Date.now(), listed: [listed('beta/app'), listed('beta/off')] }]]) });
  assert.deepEqual(repos.map(([repo]) => repo).sort(), ['acme/api', 'beta/app', 'o/on']);
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').filter((line) => line.startsWith('cleanup ')), ['cleanup j']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), []);
});
