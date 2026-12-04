import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orcaCount } from '../skills/coordinate/orca-count.mts';

const ORCA = '/opt/orca/bin/orca';
const ok = (result) => JSON.stringify({ ok: true, result });
const row = (outcome, agent, terminal, path) => ({ agentTerminalHandle: terminal, projection: { outcome, provider: { id: agent }, workspace: { id: `wt-1::${path}` } } });
const TREE = '/work/alpha/12-export', OTHER = '/work/beta/3-fix';

// The workers of every run on two pages; answers by command line, git's after the folder it runs in, anything else fails.
const fake = (answers) => (cwd, cmd, args) => {
  const said = `${cmd === 'git' ? `${cwd}: ` : ''}${[cmd, ...args].join(' ')}`;
  if (!(said in answers)) throw new Error(`unexpected: ${said}`);
  return answers[said];
};
const answers = (terminals = ok({ terminals: [
  { handle: 'term_a', worktreePath: TREE },
  { handle: 'term_e', worktreePath: TREE },
  { handle: 'term_f', worktreePath: TREE },
  { handle: 'term_g', worktreePath: OTHER },
  // An owner shell in the clone itself: no held start.
  { handle: 'term_h', worktreePath: '/p' },
], truncated: false })) => ({
  [`${ORCA} orchestration worker-list --json --full --limit 100`]: ok({ workers: [
    // Working in a project worktree: counted, and running for the project.
    row('in_progress', 'claude', 'term_a', TREE),
    // A Claude Code worker whose terminal the bot closed: its row still says in_progress.
    row('in_progress', 'claude', 'term_b', TREE),
    // The same, started on a terminal with worker-start --terminal: its row names no provider.
    { agentTerminalHandle: 'term_i', projection: { outcome: 'in_progress', provider: null, workspace: { id: `wt-1::${TREE}` } } },
    // A structured worker's terminal is never in the terminal list: it counts while in progress.
    row('in_progress', 'claude', 'structworker_c', OTHER),
    // A dispatch that failed before it had a terminal, a workspace or a provider.
    { agentTerminalHandle: null, projection: { outcome: 'failed', provider: null, workspace: null } },
  ], page: { nextCursor: 'w2' }, scope: { source: 'all' } }),
  [`${ORCA} orchestration worker-list --json --full --limit 100 --cursor w2`]: ok({ workers: [
    row('in_progress', 'codex', 'term_d', OTHER),
    // Done, its terminal kept open: not working, and its terminal is no held start.
    row('succeeded', 'claude', 'term_e', TREE),
  ], page: {}, scope: { source: 'all' } }),
  [`${ORCA} terminal list --json --limit 10000`]: terminals,
  ['/p: git worktree list --porcelain']: `worktree /p\nHEAD c0ffee\nbranch refs/heads/main\n\nworktree ${TREE}\nHEAD c0ffee\nbranch refs/heads/feat/12-export\n`,
});

test('orcaCount: counts in-progress rows of every run, held starts in the project worktrees, and leaves out closed Claude Code terminals', () => {
  // term_a, structworker_c, term_d and the held term_f work; term_a and term_f are the project's; term_b, term_i and the clone's term_h do not count.
  assert.deepEqual(orcaCount(ORCA, ['/p'], fake(answers())), { working: 4, running: 2 });
});

test('orcaCount: a terminal list that is cut short, a failed command or output of another shape throws', () => {
  assert.throws(() => orcaCount(ORCA, ['/p'], fake(answers(ok({ terminals: [], truncated: true })))), /terminal list/);
  assert.throws(() => orcaCount(ORCA, ['/p'], fake(answers(JSON.stringify({ ok: false, error: { message: 'down' } })))), /terminal list/);
  const broken = { ...answers(), [`${ORCA} orchestration worker-list --json --full --limit 100`]: ok({ workers: [{ projection: {} }], page: {}, scope: { source: 'all' } }) };
  assert.throws(() => orcaCount(ORCA, ['/p'], fake(broken)), /worker-list/);
  // A list scoped to a bound run is not every run's.
  const bound = { ...answers(), [`${ORCA} orchestration worker-list --json --full --limit 100`]: ok({ workers: [], page: {}, scope: { source: 'bound' } }) };
  assert.throws(() => orcaCount(ORCA, ['/p'], fake(bound)), /every run/);
});
