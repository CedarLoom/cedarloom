import { ExtensionList, type ExtensionViewData, TaskEvents, UsageResult } from '@cedarloom/core';
import { iso, minutesBefore, NOW } from './showcase-tasks.ts';

// The invented extensions that the extension docs show (site/docs/extensions/where-to-hook-in.mdx), one per picture, by
// their ids there.
const extension = (id: string, description: string, parts: Partial<ExtensionList[number]>) => ({
  id,
  version: '1.0.0',
  description,
  source: `https://github.com/larkspur-studio/${id}.git`,
  commit: '016bb23e71c23113950850971523e6d92212cd0f',
  approved: true,
  views: [],
  actions: [],
  settings: [],
  themes: [],
  ...parts,
});

// The answers of the app's server for the extensions of a picture and the data of their views, by `<extension>/<view>`.
const answers = (list: ReturnType<typeof extension>[], views: Record<string, ExtensionViewData>) => ({
  'GET /api/extensions': ExtensionList.parse(list),
  ...Object.fromEntries(
    Object.entries(views).map(([name, data]) => {
      const [id, view] = name.split('/');
      return [`GET /api/extensions/${id}/views/${view}`, data];
    }),
  ),
});

const countdown = extension('countdown', 'Shows on Home how many days are left until a date.', {
  views: [{ name: 'countdown', kind: 'stat', command: 'days-left', slot: 'home.widgets' }],
});

export const HOME = answers([countdown], {
  'countdown/countdown': {
    kind: 'stat',
    data: { stats: [{ label: 'Days left', value: 51, detail: 'until 2027-01-31' }] },
  },
});

export const PAGE = answers(
  [
    extension('trails', 'Shows the visitors of our trails.', {
      views: [{ name: 'visitors', kind: 'chart', command: 'visitors' }],
      actions: [
        {
          name: 'add-count',
          description: 'Add a count of today.',
          view: 'visitors',
          input: { type: 'integer', minimum: 0, title: 'Visitors' },
        },
      ],
    }),
  ],
  {
    'trails/visitors': {
      kind: 'chart',
      data: { labels: ['May', 'June', 'July'], series: [{ name: 'North trail', values: [120, 180, 240] }] },
    },
  },
);

export const PROJECTS = answers(
  [
    extension('deploys', 'Shows and starts the deploys of the web app.', {
      views: [{ name: 'waiting', kind: 'stat', command: 'waiting', slot: 'projects.toolbar' }],
      actions: [{ name: 'deploy', description: 'Deploy the web app to the test server.', slot: 'projects.toolbar' }],
    }),
  ],
  { 'deploys/waiting': { kind: 'stat', data: { stats: [{ label: 'Waiting for a deploy', value: 2 }] } } },
);

export const TASK = {
  ...answers(
    [
      extension('checklist', 'Shows our release checklist on each task.', {
        views: [{ name: 'checklist', kind: 'list', command: 'checklist', slot: 'task.detail' }],
        actions: [
          {
            name: 'second-review',
            description: 'Ask the team for a second review.',
            slot: 'task.detail',
            when: { risk: ['high', 'critical'] },
          },
        ],
      }),
    ],
    {
      'checklist/checklist': {
        kind: 'list',
        data: {
          items: [
            { label: 'Try it on a phone', detail: 'Both screen directions' },
            { label: 'Read the release notes', detail: 'One line per change' },
          ],
        },
      },
    },
  ),
  // The extension picture shows its slot under the task's tabs, without the events of another task.
  'GET /api/task-events': TaskEvents.parse({ goneBefore: null, goneFrom: null, unread: 0, events: [] }),
};

const used = (pct: number, hours: number) => ({ pct, resetsAt: iso(NOW.getTime() + hours * 3_600_000) });
const account = (id: string, active: boolean, five: number, seven: number) => ({
  id,
  name: null,
  active,
  disabled: false,
  kind: 'subscription',
  status: 'ok',
  readAt: minutesBefore(1),
  fiveHour: used(five, 2),
  sevenDay: used(seven, 60),
  others: [],
  models: {},
  lines: { fiveHour: 90, weekly: 95, from: 'default' },
});

export const ACCOUNTS = {
  ...answers(
    [
      extension('budget', 'Shows what each account has spent, and pauses one.', {
        views: [
          { name: 'left', kind: 'stat', command: 'left', slot: 'accounts.header' },
          { name: 'spent', kind: 'table', command: 'spent', slot: 'accounts.section' },
        ],
        actions: [
          {
            name: 'pause',
            description: 'Pause this account until next month.',
            slot: 'accounts.row',
            row: 'id',
            when: { agent: 'codex' },
          },
        ],
      }),
    ],
    {
      'budget/left': { kind: 'stat', data: { stats: [{ label: 'Budget left', value: '140 EUR' }] } },
      'budget/spent': {
        kind: 'table',
        data: {
          columns: ['Account', 'Spent in EUR'],
          rows: [
            ['work', 42],
            ['private', 18],
          ],
        },
      },
    },
  ),
  'GET /api/accounts': UsageResult.parse({
    past: [],
    agents: [
      {
        agent: 'codex',
        listed: true,
        provider: 'signed-in',
        reader: 'codex-auth',
        vendor: 'openai',
        signIn: { state: 'signed-in', command: 'codex login', app: true },
        state: 'read',
        accounts: [account('work', true, 38, 61), account('private', false, 12, 24)],
      },
    ],
  }),
};

export const SETTINGS = answers(
  [
    extension('quiet-hours', 'Sends no message at night.', {
      settings: [
        {
          name: 'from',
          description: 'The hour from which no message is sent.',
          schema: { type: 'integer', minimum: 0, maximum: 23 },
          slot: 'settings.section',
          value: 22,
        },
      ],
    }),
  ],
  {},
);

// One extension that runs and one that waits for approval.
export const INSTALLED = answers(
  [countdown, { ...extension('deploys', 'Shows and starts the deploys of the web app.', {}), approved: false }],
  {},
);
