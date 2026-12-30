import {
  BenchDiff,
  BenchPlan,
  BenchRunList,
  BenchShow,
  BenchShowTry,
  BenchSuggested,
  BenchSuites,
  BenchToday,
  BenchUse,
} from '@cedarloom/core';
import { recordedRead } from './fixtures.ts';
import { TIDE } from './showcase-tasks.ts';

// The recorded bench run the showcase opens.
export const benchRun = '20261209070000000';
// The tasks of its suite.
const benchTasks: BenchSuites['suites'][number]['tasks'] = [
  {
    title: `${TIDE}#61`,
    heading: 'Export a survey as CSV',
    risk: 'medium',
    size: 'S',
    ran: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
  },
  {
    title: `${TIDE}#64`,
    heading: 'Correct the year in the footer',
    risk: 'medium',
    size: 'XS',
    ran: { agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' },
  },
  {
    title: `${TIDE}#70`,
    heading: 'Retry a failed upload twice',
    risk: 'high',
    size: 'M',
    ran: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
  },
  { title: `${TIDE}#73`, heading: 'Keep a draft while offline', risk: 'high', size: 'L', ran: null },
  { title: `${TIDE}#75`, heading: 'Sign in with a passkey', risk: 'critical', size: 'M', ran: null },
];
/** What the Bench pages of the showcase read. */
export const BENCH: Record<string, unknown> = {
  'GET /api/bench/runs': BenchRunList.parse(recordedRead('bench-runs.json')),
  'GET /api/bench/diff': BenchDiff.parse(recordedRead('bench-diff.json')),
  [`GET /api/bench/runs/${benchRun}`]: BenchShow.parse(recordedRead('bench-show.json')),
  // The run before, which the page of a run is read against.
  'GET /api/bench/runs/20261208130000000': BenchShow.parse(recordedRead('bench-show-earlier.json')),
  [`GET /api/bench/runs/${benchRun}/tries/1`]: BenchShowTry.parse(recordedRead('bench-show-try.json')),
  'POST /api/bench/plan': BenchPlan.parse({
    suite: 'default',
    tasks: benchTasks.map(({ title }) => title),
    configurations: ['claude/opus/high/full', 'claude/sonnet/medium/full', 'codex/gpt-6/high/full'],
    k: 2,
    runs: 30,
    estimate: { tokens: 24_600_000, usd: 61.4, ms: 27_000_000, unestimated: ['codex/gpt-6/high/full'] },
  }),
  'GET /api/bench/today': BenchToday.parse({
    suite: 'default',
    today: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
    models: [
      { agent: 'claude', model: 'opus', effort: 'high' },
      { agent: 'claude', model: 'sonnet', effort: 'medium' },
      { agent: 'codex', model: 'gpt-6', effort: 'high' },
    ],
    efforts: { claude: ['medium', 'high', 'xhigh', 'max'], codex: ['medium', 'high', 'xhigh'] },
    levels: {
      low: { agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' },
      medium: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
      high: { agent: 'claude', model: 'opus', effort: 'xhigh', variant: 'full' },
      critical: null,
    },
    k: 2,
    prices: [
      { agent: 'claude', model: 'opus', effort: 'high', size: 'M', tries: 6, usd: 3.4, ms: 900_000, tokens: 1_400_000 },
      {
        agent: 'claude',
        model: 'opus',
        effort: 'xhigh',
        size: 'M',
        tries: 2,
        usd: 4.8,
        ms: 1_200_000,
        tokens: 1_900_000,
      },
      {
        agent: 'claude',
        model: 'sonnet',
        effort: 'medium',
        size: 'M',
        tries: 6,
        usd: 1.25,
        ms: 600_000,
        tokens: 800_000,
      },
      { agent: 'codex', model: 'gpt-6', effort: 'high', size: 'M', tries: 4, usd: 2.1, ms: 720_000, tokens: 1_100_000 },
    ],
  }),
  'GET /api/bench/suggested': BenchSuggested.parse([
    {
      task: `${TIDE}#88`,
      title: 'feat(map): Show the tide at a tapped spot',
      kind: 'feat',
      size: 'M',
      risk: 'high',
      reason: 'several tries, score 62, merged 2026-12-04',
      ran: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
    },
    {
      task: `${TIDE}#81`,
      title: 'fix(table): Keep the header while the list scrolls',
      kind: 'fix',
      size: 'S',
      risk: 'medium',
      reason: 'first try, score 96, merged 2026-12-02',
      ran: null,
    },
  ]),
  [`GET /api/bench/runs/${benchRun}/use`]: BenchUse.parse({
    run: benchRun,
    classes: [
      {
        risk: 'medium',
        tasks: 8,
        pick: 'claude/sonnet/medium/full',
        configuration: { agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' },
        undecided: null,
        k: null,
        changes: [
          {
            key: 'build',
            current: [{ agent: 'claude', model: 'opus', effort: 'high' }],
            value: [
              { agent: 'claude', model: 'sonnet', effort: 'medium' },
              { agent: 'codex', model: 'gpt-6', effort: 'high', size: 'XS' },
            ],
          },
          { key: 'flow', current: [{ flow: 'builtin/implement' }], value: [{ flow: 'builtin/implement-review' }] },
        ],
        held: [],
      },
      {
        risk: 'high',
        tasks: 2,
        pick: 'claude/opus/high/full',
        configuration: { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' },
        undecided: 'tasks',
        k: null,
        changes: [],
        held: [],
      },
    ],
    set: [
      {
        key: 'models.build.medium',
        value: [
          { agent: 'claude', model: 'sonnet', effort: 'medium' },
          { agent: 'codex', model: 'gpt-6', effort: 'high', size: 'XS' },
        ],
      },
      { key: 'flow.select', value: [{ when: { risk: ['medium'] }, template: 'builtin/implement-review' }] },
    ],
  }),
  'GET /api/bench/suites': BenchSuites.parse({
    suites: [
      {
        name: 'default',
        scope: 'user',
        tasks: benchTasks,
        configurations: [
          { agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' },
          {
            agent: 'codex',
            model: 'gpt-6',
            effort: 'high',
            variant: 'full',
            flow: 'builtin/implement-review',
            review: { agent: 'claude', model: 'opus', effort: 'high' },
          },
        ],
      },
    ],
    findings: [],
  }),
};
