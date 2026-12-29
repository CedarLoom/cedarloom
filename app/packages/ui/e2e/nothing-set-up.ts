import { type Answers, dashboards, overview } from './fixtures.ts';
import { settingsRead } from './view-fixtures.ts';

// What gh says where nobody logged in, and what the app makes of it.
const loggedOut = 'repository login: To get started with GitHub CLI, please run:  gh auth login';
const loginMissing = { code: 'login.missing', params: { command: 'gh auth login' } };
/** The app before anything is set up: no user config, no project and no login to GitHub. */
export const nothingSetUp: Answers = {
  ...dashboards,
  'GET /api/features': () => [200, { user: null, repo: null, features: {} }],
  'GET /api/journal': () => [200, { runs: [], findings: [] }],
  'GET /api/overview': () => [
    200,
    {
      ...overview,
      health: { ...overview.health, running: false, pid: null, polled: null },
      limits: [],
      inProgress: [],
      pullRequests: [],
      merged: [],
      held: [],
      ready: [],
      next: [],
      findings: [{ ...loginMissing, severity: 'warning' }],
    },
  ],
  'GET /api/projects': () => [200, { projects: [], findings: [] }],
  'GET /api/pulls': () => [502, loginMissing],
  'GET /api/pulls/rows': () => [200, { pullRequests: [], findings: [] }],
  'GET /api/queue': () => [200, { queue: [], starts: [], unreached: [], findings: [] }],
  'GET /api/report': () => [200, { sessions: [], tokens: [], calls: [], tasks: [], held: [], mishaps: [] }],
  'GET /api/settings': () => [200, { ...settingsRead, values: { ...settingsRead.values, user: {} } }],
  'GET /api/setup': () => [200, { checks: [{ id: 'login', status: 'fail', text: loggedOut }] }],
  'GET /api/todo': () => [
    200,
    {
      steps: [
        {
          kind: 'login',
          target: '',
          reason: loggedOut,
          page: 'https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#support',
        },
      ],
      findings: [],
    },
  ],
  'GET /api/watcher/repos': () => [200, { repos: [], findings: [] }],
  'GET /api/watcher/runs': () => [
    200,
    {
      running: false,
      started: null,
      polled: null,
      began: null,
      beat: null,
      waiting: 0,
      scopes: [],
      runs: [],
      findings: [],
    },
  ],
};
