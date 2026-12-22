import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from './fixtures.mts';

// A watcher state folder with a merged task of 1000 tokens in acme/widget on 2026-11-01, a failed one with unread tokens in
// other/app on 2026-11-02, a held start in each and a held queue entry of other/app; returns the setup's run of the command line.
function measured() {
  const { home, cli } = setup('{}');
  const watcher = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const ended = (repo: string, issue: number, job: string, day: string, outcome: string | null, tokens: unknown) => ({ event: 'ended', at: `${day}T10:00:00.000Z`, repo, issue, pr: null, job, kind: 'build', start: `${day}T09:00:00.000Z`, exitAt: `${day}T10:00:00.000Z`, outcome, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: null, tokens, sessions: [], calls: null });
  const events = [
    { event: 'claimed', at: '2026-11-01T09:00:00.000Z', repo: 'acme/widget', issue: 1, pr: null },
    ended('acme/widget', 1, 'b1', '2026-11-01', null, [{ agent: 'claude', model: 'm', account: null, subagent: false, reviewer: false, input_tokens: 700, output_tokens: 200, cache_creation_input_tokens: 100, cache_read_input_tokens: 5000 }]),
    { event: 'closed', at: '2026-11-01T13:00:00.000Z', repo: 'acme/widget', issue: 1, pr: 10, state: 'merged', pushed: '2026-11-01T10:00:00.000Z', opened: '2026-11-01T10:00:00.000Z', ci: [], reviews: [], questions: 0, owner: [] },
    { event: 'claimed', at: '2026-11-02T09:00:00.000Z', repo: 'other/app', issue: 2, pr: null },
    ended('other/app', 2, 'b2', '2026-11-02', 'failed', 'unreadable'),
  ];
  writeFileSync(join(watcher, 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  writeFileSync(join(watcher, 'watcher.log'), '2026-11-01T08:00:00.000Z info acme/widget#3: held: blocked by #1\n2026-11-02T08:00:00.000Z info other/app#4: held: blocked by #2\n2026-11-02T08:30:00.000Z info queue other/app#5: held: blocked by #2\n');
  return cli;
}

test('cli: measures prints the kaizen script\'s measures as JSON, and a refusal exits 1 with its message', () => {
  const cli = measured();
  const out = cli('measures', '--json', '--since', '2026-11-01');
  assert.equal(out.status, 0, out.stderr);
  const m = JSON.parse(out.stdout);
  assert.deepEqual([m.tokensPerMerge, m.merges, m.firstTryRate, m.heldStarts, m.runs, m.window.since], [1000, 1, 0.5, 3, { tasks: 2, jobs: 2, tokensUnread: 1, withOwner: 0 }, '2026-11-01T00:00:00.000Z']);
  const refused = cli('measures', '--by', 'year');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^kaizen: --by takes day or week, not year$/m);
});

test('cli: measures by day prints one measures object per UTC day, the first cut at --since', () => {
  const out = measured()('measures', '--json', '--since', '2026-10-31T12:00:00.000Z', '--by', 'day');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).slice(0, 3).map((m: { window: { since: unknown; until: unknown }; tokensPerMerge: unknown; merges: unknown; runs: { tasks: unknown }; heldStarts: unknown }) => [m.window.since, m.window.until, m.tokensPerMerge, m.merges, m.runs.tasks, m.heldStarts]), [
    ['2026-10-31T12:00:00.000Z', '2026-11-01T00:00:00.000Z', 0, 0, 0, 0],
    ['2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z', 1000, 1, 1, 1],
    ['2026-11-02T00:00:00.000Z', '2026-11-03T00:00:00.000Z', 0, 0, 1, 2],
  ]);
});

test('cli: measures repo filter prints only that repository\'s numbers, case aside', () => {
  const out = measured()('measures', '--json', '--since', '2026-11-01', '--repo', 'Other/App');
  assert.equal(out.status, 0, out.stderr);
  const m = JSON.parse(out.stdout);
  assert.deepEqual([m.tokensPerMerge, m.merges, m.firstTryRate, m.heldStarts, m.runs], [0, 0, 0, 2, { tasks: 1, jobs: 1, tokensUnread: 1, withOwner: 0 }]);
});
