import { expect, it } from 'vitest';
import { type ProjectWork, stateOf } from './project-work.ts';

const idle: ProjectWork = { steps: [], waiting: [], running: [], queued: [], pulls: [] };
const job = (status: string): ProjectWork['running'][number] => ({
  kind: 'issue',
  repo: 'acme/site',
  numbers: [7],
  titles: ['Dark mode'],
  sessionProvider: 'plain',
  started: '2026-12-01T09:00:00Z',
  status,
  job: 'acme-site-7',
  metrics: {},
  lastOutput: null,
});
const start: ProjectWork['queued'][number] = {
  class: 'issue',
  source: 'issue',
  repo: 'acme/site',
  number: 8,
  issue: null,
  title: 'Search',
  priority: 'normal',
  held: 'cap',
};
const step: ProjectWork['steps'][number] = {
  kind: 'answer',
  target: 'acme/site#9',
  reason: 'question',
  page: 'https://github.com/acme/site/issues/9',
};

it.each<[ProjectWork, Parameters<typeof stateOf>[1], string]>([
  [{ ...idle, steps: [step], running: [job('running')] }, 'FAILURE', 'needs'],
  [{ ...idle, running: [job('running')] }, 'ERROR', 'failing'],
  [{ ...idle, running: [job('running')], queued: [start] }, 'SUCCESS', 'working'],
  [{ ...idle, running: [job('waited out')], queued: [start] }, null, 'waiting'],
  [{ ...idle, running: [job('waited out')] }, null, 'waiting'],
  [idle, 'PENDING', 'idle'],
])('a project shows the first state that holds', (work, checks, state) => {
  expect(stateOf(work, checks).state).toBe(state);
});
