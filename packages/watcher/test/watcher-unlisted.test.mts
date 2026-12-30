import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Job } from '../src/common.mts';
import { memory } from './poll-memory.mts';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-unlisted-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
// acme/entry has an entry; acme/gone and acme/kept come from acme's listing.
// A session provider that records each stop, which fails while the file stuck exists, and for g3, whose job folder is gone. Each worker
// runs, but g1 is done while the file done exists.
const stops = join(root, 'stops.log'), stuck = join(root, 'stuck'), done = join(root, 'done');
const providerScript = installSessionProvider(`import { appendFileSync, existsSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
if (args[0] === 'stop' && args[1] === 'g3') { console.error("ENOENT: no such file or directory, open '/jobs/g3/job.json'"); process.exit(2); }
if (args[0] === 'stop' && existsSync(${JSON.stringify(stuck)})) { console.error('a process still runs'); process.exit(4); }
if (args[0] === 'stop') appendFileSync(${JSON.stringify(stops)}, args[1] + '\\n');
console.log(JSON.stringify(args[0] === 'status' ? { job: args[1], status: args[1] === 'g1' && existsSync(${JSON.stringify(done)}) ? 'done' : 'running', result: null, worktree: '/w/' + args[1] } : args[0] === 'stop' ? { job: args[1], stopped: true } : { job: args[1], removed: true, kept: [] }));
`);
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: providerScript, owners: { acme: { workMode: 'maintain' } }, repos: { 'acme/entry': { workMode: 'maintain' } } }));

// gh: acme's listing now holds acme/kept alone; every other call fails, so each repository's poll fails.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "api graphql"*"owner=acme"*) echo '{"nameWithOwner":"acme/kept","isArchived":false,"isFork":false,"viewerPermission":"WRITE"}' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
linkGit(bin);
process.env['PATH'] = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data'), CLAUDE_CODE_TMPDIR: join(root, 'scratch') });
const { cycle } = await import('../src/poll/cycle.mts');

test('watcher poll: a listed repository whose poll fails and that its owner no longer lists leaves pulls.json; one still listed or with an entry stays', async () => {
  const polled = '2026-12-18T00:00:00.000Z';
  writeFileSync(join(dir, 'pulls.json'), JSON.stringify({ owners: {}, repos: { 'acme/gone': { polled }, 'acme/kept': { polled }, 'acme/entry': { polled } }, pulls: {} }));
  const listed = (name: string) => ({ nameWithOwner: name, isArchived: false, isFork: false, viewerPermission: 'WRITE' });
  const mem = { ...memory(),
    discovered: new Map([['acme', { at: Date.now() - 60_000, listed: [listed('acme/gone'), listed('acme/kept')] }]]) };
  const job = (id: string, repo: string, over: object = {}) => ({ job: id, sessionProvider: providerScript, repo, branch: `feat/${id}`, started: polled, agent: 'claude', ...over });
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job('g1', 'acme/gone', { pr: 1, followUp: true }), job('g2', 'acme/gone', { pr: 2, followUp: true, handled: true }), job('g3', 'acme/gone', { pr: 5, followUp: true }), job('k1', 'acme/kept', { pr: 3, followUp: true }), job('e1', 'acme/entry', { pr: 4, followUp: true })]));
  writeFileSync(stops, '');
  const marks = () => JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).map((j: Job) => [j.job, j.handled === true]);
  // A worker whose stop fails keeps its job, which a later poll stops, though none drops the repository again.
  writeFileSync(stuck, '');
  await cycle(mem);
  assert.deepEqual(marks(), [['g1', false], ['g2', true], ['g3', true], ['k1', false], ['e1', false]]);
  // Nor does its end go to the repository while its stop fails.
  writeFileSync(done, '');
  await cycle(mem);
  assert.deepEqual(marks()[0], ['g1', false]);
  rmSync(done);
  rmSync(stuck);
  const { repos, unread } = await cycle(mem);
  assert.deepEqual(marks(), [['g1', true], ['g2', true], ['g3', true], ['k1', false], ['e1', false]]);
  assert.ok(readFileSync(stops, 'utf8').split('\n').includes('g1'));
  assert.ok(!readFileSync(stops, 'utf8').split('\n').some((id) => ['g2', 'k1', 'e1'].includes(id)));
  assert.deepEqual(repos.map(([repo]) => repo).sort(), ['acme/entry', 'acme/kept']);
  assert.deepEqual(unread.sort(), ['acme/entry', 'acme/kept']);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, 'pulls.json'), 'utf8')).repos).sort(), ['acme/entry', 'acme/kept']);
});
