import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-enabled-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
// acme is switched off but acme/api switched back on, beta is on but beta/off switched off, and o/off is a switched-off repository.
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: {
  owners: { acme: { enabled: false, repos: { 'acme/api': { enabled: true } } }, beta: { repos: { 'beta/off': { enabled: false } } } },
  repos: { 'o/off': { enabled: false }, 'o/on': {} },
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
process.env.PATH = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data'), CLAUDE_CODE_TMPDIR: join(root, 'scratch') });

// A session provider that logs each call; every job has ended and each cleanup removes its job.
const calls = join(root, 'calls.log');
const providerScript = installSessionProvider(`import { appendFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, cmd + ' ' + id + '\\n');
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'done', result: null } : { job: id, removed: true }));
`);
const { cycle } = await import('../src/poll/cycle.mts');

test('watcher poll: a switched-off repository is not polled, a switched-on one under a switched-off owner is, and the switched-off one\'s merged pull request frees its job', () => {
  writeFileSync(calls, '');
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'j', sessionProvider: providerScript, repo: 'o/off', branch: 'feat/5-x', issue: 5, pr: 7, started: '2026-12-09T00:00:00Z', handled: true }]));
  const listed = (name) => ({ nameWithOwner: name, isArchived: false, isFork: false, viewerPermission: 'WRITE' });
  const memory = { machine: { incident: null }, scoped: new Map(), refused: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(),
    discovered: new Map([['beta', { at: Date.now(), listed: [listed('beta/app'), listed('beta/off')] }]]) };
  const { repos } = cycle(memory);
  assert.deepEqual(repos.map(([repo]) => repo).sort(), ['acme/api', 'beta/app', 'o/on']);
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').filter((line) => line.startsWith('cleanup ')), ['cleanup j']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), []);
});
