import { expect, test } from '@playwright/test';
import { appServer } from './app-server.ts';
import { dashboards, inBothSchemes, machine, recordedRead, target, viewWith, type Answers } from './fixtures.ts';

const served = appServer();
test.beforeAll(() => {
  target.url = served();
});

// A trigger as `cedarloom triggers list --json` prints it: shipped, on by default, its flow from the default layer.
const shipped = (name: string, trigger: string, flow: string, set: Record<string, unknown>) => ({
  name,
  layer: 'default',
  enabledLayer: 'default',
  flowLayer: 'default',
  builtin: true,
  enabled: true,
  supported: true,
  unsupportedReason: null,
  cursor: null,
  trigger,
  flow,
  flowName: null,
  step: null,
  at: null,
  count: null,
  filter: null,
  activeHours: null,
  timezone: null,
  maxRunsPerWindow: null,
  models: null,
  precheck: null,
  nextDue: null,
  mergesLeft: null,
  ...set,
});
const TRIGGERS = [
  shipped('alerts', 'alert.opened', 'builtin/implement', {
    flowName: 'Implement',
    enabled: false,
  }),
  shipped('implement', 'issue.labeled', 'builtin/implement-review', {
    flowName: 'Implement with review',
    layer: 'user',
    flowLayer: 'user',
    filter: { labels: ['cl:ready-for-agent'] },
  }),
  shipped('maintain', 'schedule', 'builtin/maintain', {
    flowName: 'Maintain',
    layer: 'owner',
    enabledLayer: 'owner',
    at: 'Mon 04:00',
    nextDue: '2026-12-28T04:00:00.000Z',
  }),
  shipped('red-main', 'branch.red', 'quick-fix', {
    flowName: 'Quick fix',
    layer: 'local',
    enabledLayer: 'user',
    flowLayer: 'local',
    activeHours: '08:00-20:00',
  }),
];
// What each config layer sets on the triggers.
const values = {
  user: { flow: { triggers: { implement: { flow: 'builtin/implement-review' }, 'red-main': { enabled: true } } } },
  owner: { flow: { triggers: { maintain: { enabled: true } } } },
  local: { flow: { triggers: { 'red-main': { flow: 'quick-fix', activeHours: '08:00-20:00' } } } },
  project: {},
};
const answers: Answers = {
  ...machine,
  ...dashboards,
  'GET /api/watcher/repos': () => [
    200,
    { repos: [{ repo: 'acme/app', paused: false, clone: '/home/sam/src/app' }], findings: [] },
  ],
  'GET /api/triggers': () => [200, { repo: 'acme/app', triggers: TRIGGERS }],
  'GET /api/triggers/events': () => [200, recordedRead('triggers-events.json')],
  'GET /api/flows': () => [200, recordedRead('flow-list.json')],
  'GET /api/settings': () => [
    200,
    {
      schema: {},
      values,
      hidden: { user: [], owner: [], local: [], project: [] },
      sources: {},
      resolved: { actions: {} },
      repo: 'acme/app',
    },
  ],
};

test('the Triggers page lists the shipped triggers', async ({ page }) => {
  await viewWith(page, answers, '/triggers?clone=acme/app');
  await expect(page.getByRole('group', { name: 'red-main' })).toContainText('Quick fix');
  await inBothSchemes(page, 'triggers');
});
