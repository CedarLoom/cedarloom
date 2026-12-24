import { createElement } from 'react';
import { expect, it } from 'vitest';
import { renderView } from './render-view.ts';
import {
  duplicateDraft,
  emptyDraft,
  previewBody,
  type TriggerEvent,
  type TriggerRow,
  withEvent,
} from './trigger-draft.ts';
import { FilterFields } from './trigger-fields.tsx';
import { scheduleAt, scheduleParts } from './trigger-schedule.ts';

const event = (name: string, capability: TriggerEvent['capability'], filter: TriggerEvent['filter']): TriggerEvent => ({
  name,
  category: 'x',
  capability,
  state: false,
  description: '',
  filter,
  supported: true,
  unsupportedReason: null,
});
const LABELED = event('issue.labeled', 'issues', [{ key: 'labels', required: true, values: 'labels' }]);
const MERGED = event('pr.merged', 'repository', [
  { key: 'branches', required: false, values: 'branches' },
  { key: 'labels', required: false, values: 'labels' },
]);
const SCHEDULE = event('schedule', 'clock', []);

it('the form renders each event its declared filter fields and no other', async () => {
  const draft = emptyDraft();
  const names = async (e: TriggerEvent, labels: string[] | null) => {
    const html = await renderView(
      '/',
      () =>
        createElement(FilterFields, {
          draft,
          busy: false,
          patch: () => undefined,
          event: e,
          optionsOf: ({ values }) => (values === 'labels' ? labels : null),
        }),
      [],
    );
    return [...html.matchAll(/name="(labels|branches)"/g)].map((m) => m[1]);
  };
  expect(await names(LABELED, ['bug'])).toEqual(['labels']);
  expect(await names(MERGED, null)).toEqual(['branches', 'labels']);
  expect(await names(SCHEDULE, ['bug'])).toEqual([]);
});

it('a new event keeps the filter fields it declares and a time only for a clock event', () => {
  const merged = { ...emptyDraft(), trigger: 'pr.merged', at: '', filter: { branches: ['main'], labels: ['ship'] } };
  expect(withEvent(merged, LABELED)).toMatchObject({ trigger: 'issue.labeled', at: '', filter: { labels: ['ship'] } });
  expect(withEvent(merged, SCHEDULE)).toMatchObject({ trigger: 'schedule', at: 'Mon 04:00', filter: {} });
  expect(withEvent({ ...merged, at: 'daily 09:00' }, MERGED).at).toBe('');
});

it('the body a draft saves and previews carries each filter field it lists, trimmed', () => {
  const draft = {
    ...emptyDraft(),
    trigger: 'issue.opened',
    filter: { authors: [' bo '], query: ['label:bug'], labels: [' '] },
  };
  expect(previewBody(draft)?.filter).toEqual({ authors: ['bo'], query: ['label:bug'] });
});

it('a schedule time reads into the form fields and back', () => {
  for (const at of [
    'every 4h',
    'daily 04:00',
    'weekdays 09:30',
    'Tue 05:00',
    '2w Sun 23:59',
    '1st 04:00',
    '22nd 12:00',
  ]) {
    expect(scheduleAt(scheduleParts(at))).toBe(at);
  }
  expect(scheduleAt(scheduleParts(''))).toBe('Mon 04:00');
  expect(scheduleAt({ ...scheduleParts('Mon 04:00'), repeat: 'monthly', date: 23 })).toBe('23rd 04:00');
});

const NO_STEP = { run: 'flow', skill: '', text: '', writes: false };

it('a duplicate is a new trigger with every field of the row, named <name>-copy, outside the project config', () => {
  const row: TriggerRow = {
    name: 'nightly',
    layer: 'project',
    enabledLayer: 'project',
    workMode: null,
    flowLayer: 'project',
    builtin: false,
    enabled: true,
    supported: true,
    unsupportedReason: null,
    cursor: null,
    trigger: 'issue.labeled',
    flow: 'builtin/implement-review',
    flowName: 'Implement with review',
    step: 'build',
    at: null,
    count: null,
    filter: { labels: ['ready'] },
    activeHours: '08:00-20:00',
    waitHours: null,
    timezone: 'Europe/Berlin',
    maxRunsPerWindow: null,
    models: null,
    precheck: null,
    nextDue: null,
    mergesLeft: null,
  };
  expect(duplicateDraft({ ...row, enabled: false }, 'project')).toEqual({
    isNew: true,
    builtin: false,
    name: 'nightly-copy',
    scope: 'user',
    enabled: true,
    trigger: 'issue.labeled',
    flow: 'builtin/implement-review',
    step: 'build',
    at: '',
    count: '',
    filter: { labels: ['ready'] },
    activeHours: '08:00-20:00',
    timezone: 'Europe/Berlin',
    runs: '',
    minutes: '',
    models: [],
    precheck: [],
    ...NO_STEP,
  });
  expect(duplicateDraft({ ...row, name: 'a'.repeat(64) }, 'user').name).toBe(`${'a'.repeat(59)}-copy`);
});
