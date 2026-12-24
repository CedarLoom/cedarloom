import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-retire-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/r': { path: join(root, 'clone') } } } }));

// gh: the repository's config query fails as a refused config does. Of o/r's branches run/open has an open pull request, run/fork one of a fork; o/gone is no repository to the login, and o/down cannot be read.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$1 $2 $3" >> "${join(root, 'gh.log')}"
case "$*" in
  "api user --jq .login") echo me ;;
  "pr view 7 "*) echo '{"state":"MERGED","labels":[]}' ;;
  "pr list -R o/r "*"--head run/open "*) echo '[{"number":8,"headRefName":"run/open","isCrossRepository":false,"labels":[]}]' ;;
  "pr list -R o/r "*"--head run/fork "*) echo '[{"number":9,"headRefName":"run/fork","isCrossRepository":true,"labels":[]}]' ;;
  "pr list -R o/r "*"--head run/"*) echo '[]' ;;
  *" o/gone "*) echo "GraphQL: Could not resolve to a Repository with the name 'o/gone'. (repository)" >&2; exit 1 ;;
  *) echo "cedarloom.json: refused" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
// Only gh and git (for extension verification) are on PATH, so no lsof or container engine of this machine runs; home, data and scratch folders are temporary.
linkGit(bin);
process.env['PATH'] = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data'), CLAUDE_CODE_TMPDIR: join(root, 'scratch') });

// A session provider that logs each call: every job has ended, and each cleanup removes its job.
const calls = join(root, 'calls.log');
const providerScript = installSessionProvider(`import { appendFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, cmd + ' ' + id + '\\n');
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'done', result: null } : cmd === 'stop' ? { job: id, stopped: true } : id === 'held' ? { job: id, removed: false, reason: 'uncommitted changes in 1 paths' } : { job: id, removed: true }));
`);

const jobs = (list: object[]) => writeFileSync(join(dir, 'jobs.json'), JSON.stringify(list));
const left = () => JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
// The jobs the provider was asked to clean up.
const asked = (cmd: string) => readFileSync(calls, 'utf8').trim().split('\n').filter((line) => line.startsWith(`${cmd} `)).map((line) => line.slice(cmd.length + 1)).sort();
const { cleanup } = await import('../src/poll/daily-cleanup.mts');
const { retireClosed } = await import('../src/records/closed.mts');
const { pollOf } = await import('./poll-memory.mts');
const { appendEvent } = await import('@cedarloom/flow/journal');

test('watcher daily cleanup: a refused repository config still retires an ended worker older than daysKept, but not one whose merged pull request has no closed event yet', async () => {
  writeFileSync(calls, '');
  const merged = { job: 'pr7', sessionProvider: providerScript, repo: 'o/r', branch: 'feat/5-x', issue: 5, pr: 7, started: '2026-11-01T00:00:00Z', handled: true };
  jobs([{ job: 'old', sessionProvider: providerScript, repo: 'o/r', branch: 'fix/1-x', issue: 1, started: '2026-11-01T00:00:00Z', handled: true }, merged]);
  await cleanup([['o/r', undefined]], 7, false, null, 'daily');
  assert.deepEqual(asked('cleanup'), ['old']);
  assert.deepEqual(left(), [merged]);
});

test('watcher: a closed job whose cleanup was refused is not read or cleaned again on the next rounds', () => {
  writeFileSync(calls, '');
  writeFileSync(join(root, 'gh.log'), '');
  const poll = pollOf({ watch: { logDays: 30 } } as never, { jobs: [{ job: 'held', sessionProvider: providerScript, repo: 'o/r', pr: 7, closed: true, handled: true, branch: 'held', started: new Date().toISOString() }] });
  for (let round = 0; round < 3; round += 1) retireClosed('o/r', [], poll);
  assert.deepEqual(asked('cleanup'), ['held']);
  assert.equal(readFileSync(join(root, 'gh.log'), 'utf8').split('\n').filter((line) => line.startsWith('pr view')).length, 1);
  assert.equal(poll.jobs.length, 1);
});

test('watcher daily cleanup: the journal of an ended flow run without a recorded pull request stays while its branch has an open one or that cannot be read, and goes where its repository is gone', async () => {
  writeFileSync(calls, '');
  jobs([]);
  for (const [run, repo] of [['open', 'o/r'], ['fork', 'o/r'], ['none', 'o/r'], ['gone', 'o/gone'], ['down', 'o/down']] as const) {
    appendEvent(`flow-${run}`, { event: 'run.started', repo, template: 't', risk: 'routine', issue: 1, branch: `run/${run}`, taskKeys: [`${repo}#1`] }, { at: '2026-11-01T00:00:00.000Z' });
    appendEvent(`flow-${run}`, { event: 'run.ended', outcome: 'failed' }, { at: '2026-11-01T00:00:00.000Z' });
  }
  await cleanup([], 7, false, null, 'daily');
  assert.deepEqual(readdirSync(join(dir, 'runs')).filter((run) => run.startsWith('flow-')).sort(), ['flow-down', 'flow-open']);
});
