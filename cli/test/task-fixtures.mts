// A task of issue o/r#5 (pull request #9): a build and two follow-ups that ended, and a third follow-up that runs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeCcusage, fakeHost, hostAnswer, type HostData, openPr, setup } from './fixtures.mts';

export function taskState(data: HostData = {}) {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': { path: '/tmp/o-r' } } } }));
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  const row = (input_tokens: number) => ({ agent: 'claude', model: 'opus', account: null, subagent: false, reviewer: false, input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  const ended = (job: string, kind: string, pr: number | null, start: string, at: string, tokens: number) => ({ event: 'ended', at, repo: 'o/r', issue: 5, pr, job, kind, start, exitAt: at, active: 1, waits: { owner: 0, limit: 0, unwatched: 0, ci: 0 }, ownerWaits: [], outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: 'high', sessions: [`s-${job}`], calls: null, tokens: [row(tokens)], inventory: 'abc123' });
  writeFileSync(join(state, 'tasks.jsonl'), [
    { event: 'claimed', at: '2026-12-01T08:00:00.000Z', repo: 'o/r', issue: 5, pr: null },
    ended('b1', 'build', null, '2026-12-01T08:00:00.000Z', '2026-12-01T09:00:00.000Z', 100),
    ended('f1', 'follow-up', 9, '2026-12-01T10:00:00.000Z', '2026-12-01T10:30:00.000Z', 50),
    ended('f2', 'follow-up', 9, '2026-12-01T11:00:00.000Z', '2026-12-01T11:30:00.000Z', 50),
  ].map((e) => `${JSON.stringify(e)}\n`).join(''));
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([{ job: 'f3', sessionProvider: 'plain', repo: 'o/r', branch: 'b9', started: '2026-12-01T12:00:00.000Z', pr: 9, followUp: true, agent: 'codex', model: 'gpt', effort: 'low' }]));
  const followUp = (n: number) => ({ author: 'me', association: 'OWNER', body: `CedarLoom follow-up ${n} of 6 at ${'a'.repeat(40)}: CI red. A worker is on it.`, at: '', url: '' });
  fakeHost(home, hostAnswer, { open: { 'o/r': [openPr('o/r', 4, 'CLEAN', { labels: [] }), openPr('o/r', 9, 'DIRTY', { title: 'Nine', paths: ['a.ts'] })] }, comments: { 'o/r#9': [followUp(1), followUp(2)] }, heads: { 9: 'o/r' }, ...data });
  writeFileSync(join(state, 'owner.json'), JSON.stringify({ 'o/r#9': { reason: 'cl:needs-human: a conflict', cap: null } }));
  // 100 tokens of each session cost 2.
  const session = (id: string) => ({ sessionId: id, modelBreakdowns: [{ modelName: 'opus', cost: 2, inputTokens: 100 }] });
  const run = cli.env({ PATH: '/usr/bin:/bin', ...fakeCcusage(home, { claude: ['s-b1', 's-f1', 's-f2'].map(session) }) });
  return { home, cli: run };
}
