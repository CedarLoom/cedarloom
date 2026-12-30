import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

test('cli: take and handback record generation-fenced claims in the run journal through the watcher script', () => {
  const { home, cli } = setup('{}\n');
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  // A job of the plain provider whose job folder is gone: its worker no longer runs, so the take's stop is confirmed at once.
  const id = '00000000-0000-4000-8000-000000000001';
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: id, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, pr: 9, started: '2026-12-01T00:00:00Z' }]));
  const journalEvents = () => readFileSync(join(dir, 'runs', `${id}.take`, 'journal.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const took = cli('take', 'o/r#5');
  assert.equal(took.status, 0, took.stderr);
  assert.deepEqual(readdirSync(dir).sort(), ['actions.jsonl', 'computer-id', 'jobs.json', 'runs']);
  const afterTake = journalEvents();
  assert.deepEqual(afterTake.slice(-2).map((e) => [e.event, e.generation]), [['claim.acquired', 1], ['claim.taken', 1]]);
  assert.deepEqual(afterTake.at(-2).taskKeys, ['o/r#5', 'o/r#9']);
  // A second take by another key of the same task, and a task with no job, are refused and change nothing.
  assert.notEqual(cli('take', 'o/r#9').status, 0);
  assert.notEqual(cli('take', 'o/r#6').status, 0);
  assert.equal(journalEvents().length, afterTake.length);
  // A handback by the pull request's key frees the task and increments no extra generation.
  const released = cli('handback', 'o/r#9');
  assert.equal(released.status, 0, released.stderr);
  const afterRelease = journalEvents();
  assert.equal(afterRelease.at(-1).event, 'claim.released');
  assert.equal(afterRelease.at(-1).generation, 1);
  assert.notEqual(cli('handback', 'o/r#5').status, 0);
  // An unreadable run journal fails closed for the handback of an active claim and for take, without mutating existing journals.
  assert.equal(cli('take', 'o/r#5').status, 0);
  const activeCount = journalEvents().length;
  const corruptDir = join(dir, 'runs', 'corrupt.take');
  mkdirSync(corruptDir, { recursive: true });
  writeFileSync(join(corruptDir, 'journal.jsonl'), '{"seq":1,"event":"invalid"}\n');
  assert.notEqual(cli('handback', 'o/r#5').status, 0);
  assert.notEqual(cli('take', 'o/r#5').status, 0);
  assert.equal(journalEvents().length, activeCount);
  rmSync(corruptDir, { recursive: true, force: true });
  assert.equal(cli('handback', 'o/r#5').status, 0);
});

// A task o/r#5 whose running job, of the plain provider with its job folder gone, has worktree /w/5 and the session link(home) gives.
function openable(link?: (home: string) => { id: string; open: string }) {
  const { home, cli } = setup('{}\n');
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const session = link?.(home);
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: '00000000-0000-4000-8000-000000000005', sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, started: '2026-12-01T00:00:00Z', worktree: '/w/5', ...(session ? { session } : {}) }]));
  return { home, cli };
}

test('cli: take open link: take --open runs the open command of the job\'s session link once the claim is taken', () => {
  const { home, cli } = openable((home) => ({ id: 's1', open: `printf taken > '${join(home, 'opened')}'` }));
  const out = cli('take', 'o/r#5', '--open');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(readFileSync(join(home, 'opened'), 'utf8'), 'taken');
  // Under --json, stdout holds the JSON alone: the open command's output goes to stderr.
  const json = openable(() => ({ id: 's1', open: 'printf opened' })).cli('take', 'o/r#5', '--open', '--json');
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).state, 'taken');
  assert.match(json.stderr, /opened/);
});

test('cli: take and handback find an outside tracker\'s issue by its KEY-n, never the repository\'s issue of that number', () => {
  const { home, cli } = setup('{}\n');
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const job = (n: number, more: object) => ({ job: `00000000-0000-4000-8000-00000000000${n}`, sessionProvider: 'plain', repo: 'o/r', branch: `feat/5-${n}`, issue: 5, started: '2026-12-01T00:00:00Z', ...more });
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job(1, { tracker: 'ACME' }), job(2, {})]));
  const taken = (args: string[]) => { const out = cli(...args, '--json'); assert.equal(out.status, 0, out.stderr); return JSON.parse(out.stdout); };
  assert.equal(taken(['take', 'ACME-5']).job, job(1, {}).job);
  assert.equal(taken(['take', 'o/r#5']).job, job(2, {}).job);
  assert.equal(taken(['handback', 'acme-5']).released, true);
  assert.match(cli('handback', 'ACME-5').stderr, /ACME-5: not taken/);
  assert.match(cli('tell', 'ACME-6', 'note').stderr, /ACME-6: no running job/);
  assert.equal(taken(['handback', 'o/r#5']).released, true);
});
