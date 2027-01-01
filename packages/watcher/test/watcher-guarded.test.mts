import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { memory } from './poll-memory.mts';
import { plainCopy, redForge, repoA, startsIn, watcherState, writeConfig } from './watcher-env.mts';

const { root, dir } = watcherState('watcher-guarded', 'home');
Object.assign(process.env, { CLAUDE_CONFIG_DIR: join(root, 'claude') });
mkdirSync(process.env['HOME']!, { recursive: true });

const { checkout, calls } = plainCopy(root);
// The copy's GitHub repository provider is one the guard does not cover.
const contract = join(checkout, 'packages', 'contracts', 'src', 'tracker.mts');
const text = readFileSync(contract, 'utf8'), repositories = text.indexOf('export const REPOSITORY_PROVIDERS');
writeFileSync(contract, text.slice(0, repositories) + text.slice(repositories).replace('github: { experimental: false, guarded: true,', 'github: { experimental: false, guarded: false,'));
assert.match(readFileSync(contract, 'utf8'), /guarded: false/);
const WATCHER = join(checkout, 'packages', 'watcher', 'src', 'poll', 'cycle.mts');

const { clone } = repoA(root);
const HEAD = 'c'.repeat(40), RED = 'b'.repeat(40);
const { red } = redForge(root, HEAD, RED);
const settings = { session: 'plain', caps: { minutes: false }, models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] } };
writeConfig({ ...settings, repos: { 'o/a': { path: clone } } });

const { cycle }: typeof import('../src/poll/cycle.mts') = await import(WATCHER);
// One poll over jobs; the plain provider's start and continue command lines in it.
const poll = (jobs: object[]) => startsIn({ root, dir, calls }, jobs, async () => { await cycle(memory()); });

test('watcher guarded: a repository whose provider the guard does not cover starts no worker and continues none', async () => {
  // A red default branch: its fix would start.
  writeFileSync(red, '');
  assert.deepEqual(await poll([]), []);
  rmSync(red);

  // A worker that stopped at its usage limit waits instead of continuing.
  const limited = { job: 'old', sessionProvider: 'plain', repo: 'o/a', pr: 7, followUp: true, branch: 'feat/7-x', agent: 'claude', role: { build: { candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }] } }, limited: true, outcome: true, started: new Date().toISOString() };
  assert.deepEqual(await poll([limited]), []);

  // In a repository the watcher does not poll, the job waits too: its providers come from the user config.
  writeConfig({ ...settings, repos: { 'o/a': { path: clone, workMode: 'off' } } });
  assert.deepEqual(await poll([limited]), []);
});
