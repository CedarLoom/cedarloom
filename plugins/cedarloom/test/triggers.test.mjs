import assert from 'node:assert/strict';
import test from 'node:test';
import { inActiveHours, mergeTriggers, validateTrigger, withinRunWindow } from '../core/triggers.mts';

const ready = { enabled: true, trigger: 'issue.labeled', filter: { labels: ['ready', 'go'] }, template: 'builtin/default', activeHours: '08:00-20:00', maxRunsPerWindow: { runs: 5, minutes: 60 } };
const weekly = { enabled: true, trigger: 'schedule', at: 'Mon 04:00', template: 'audit', step: 'scan' };
const merged = { enabled: true, trigger: 'pr.merged', template: 'builtin/default' };
const GITHUB = { issues: 'github', repository: 'github' };

test('mergeTriggers: off wins in every layer, and a project config only narrows', () => {
  const user = mergeTriggers({}, { ready, weekly, merged }, 'user');
  assert.deepEqual(user, { triggers: { ready, weekly, merged }, errors: [] });

  // Switched off in the user config, switched on again in the local one: it stays off.
  const off = mergeTriggers(user.triggers, { ready: { enabled: false } }, 'user');
  assert.deepEqual(mergeTriggers(off.triggers, { ready: { enabled: true } }, 'local'), { triggers: { ready: { ...ready, enabled: false }, weekly, merged }, errors: [] });
  // The local config changes any field of a trigger it leaves on.
  assert.deepEqual(mergeTriggers(user.triggers, { weekly: { at: 'Mon 01:00', template: 'other' } }, 'local').triggers.weekly, { ...weekly, at: 'Mon 01:00', template: 'other' });

  // The project config narrows: off, fewer labels, branches where none were named, a window inside, fewer runs over longer, a later or rarer time.
  const narrowed = mergeTriggers(user.triggers, {
    ready: { enabled: false, filter: { labels: ['ready'] }, activeHours: '09:00-17:00', maxRunsPerWindow: { runs: 2, minutes: 120 } },
    weekly: { at: '2w Mon 03:00' },
    merged: { filter: { branches: ['main'] }, activeHours: '22:00-02:00' },
  }, 'project');
  assert.deepEqual(narrowed, {
    triggers: {
      ready: { ...ready, enabled: false, filter: { labels: ['ready'] }, activeHours: '09:00-17:00', maxRunsPerWindow: { runs: 2, minutes: 120 } },
      weekly: { ...weekly, at: '2w Mon 03:00' },
      merged: { ...merged, filter: { branches: ['main'] }, activeHours: '22:00-02:00' },
    },
    errors: [],
  });
  assert.equal(mergeTriggers(user.triggers, { weekly: { at: 'Sun 23:00' } }, 'project').errors.length, 0);

  // Each widening is refused, and the trigger keeps its value from the layers before.
  const widenings = [
    ['ready.enabled', { ready: { enabled: true } }],
    ['ready.enabled', { ready: { enabled: true } }, off.triggers],
    ['ready.trigger', { ready: { trigger: 'pr.merged' } }],
    ['ready.template', { ready: { template: 'other' } }],
    ['weekly.step', { weekly: { step: 'other' } }],
    ['ready.filter.labels', { ready: { filter: { labels: ['ready', 'other'] } } }],
    ['ready.activeHours', { ready: { activeHours: '07:00-20:00' } }],
    ['ready.activeHours', { ready: { activeHours: '19:00-09:00' } }],
    ['ready.maxRunsPerWindow', { ready: { maxRunsPerWindow: { runs: 6, minutes: 60 } } }],
    ['ready.maxRunsPerWindow', { ready: { maxRunsPerWindow: { runs: 5, minutes: 59 } } }],
    ['weekly.at', { weekly: { at: 'Mon 03:59' } }],
    ['ready.at', { ready: { at: 'Mon 04:00' } }],
    ['extra', { extra: merged }],
  ];
  for (const [path, override, base = user.triggers] of widenings) {
    const { triggers, errors } = mergeTriggers(base, override, 'project');
    assert.equal(errors.length, 1, path);
    assert.ok(errors[0].startsWith(`flow.triggers.${path}:`), errors[0]);
    assert.deepEqual(triggers, base, path);
  }

  // An entry refused for another field still switches its trigger off, in the project config and in the local one.
  const offAnyway = mergeTriggers(user.triggers, { ready: { enabled: false, activeHours: '07:00-21:00' } }, 'project');
  assert.deepEqual([offAnyway.errors.length, offAnyway.triggers.ready], [1, { ...ready, enabled: false }]);
  const badTime = mergeTriggers(user.triggers, { weekly: { enabled: false, at: 'Monday' } }, 'local');
  assert.deepEqual([badTime.errors.length, badTime.triggers.weekly], [1, { ...weekly, enabled: false }]);
  // A later layer that changes a trigger's kind drops the fields the new kind does not take.
  const rekinded = mergeTriggers(user.triggers, { weekly: { trigger: 'pr.merged' }, ready: { trigger: 'schedule', at: 'Fri 18:00' } }, 'local').triggers;
  assert.deepEqual([rekinded.weekly, rekinded.ready], [{ enabled: true, trigger: 'pr.merged', template: 'audit', step: 'scan' }, { ...ready, filter: undefined, trigger: 'schedule', at: 'Fri 18:00' }].map((t) => JSON.parse(JSON.stringify(t))));
  for (const name of ['weekly', 'ready']) assert.deepEqual(validateTrigger(rekinded[name], `flow.triggers.${name}`, GITHUB), [], name);

  // A new trigger names enabled, trigger and template; a bad name, field or layer value is refused.
  for (const override of [{ fresh: { enabled: true, trigger: 'pr.merged' } }, { Fresh: merged }, { 'a': merged }, { fresh: 'on' }, { fresh: { ...merged, extra: 1 } }, []]) {
    const { triggers, errors } = mergeTriggers(user.triggers, override, 'user');
    assert.equal(errors.length, 1, JSON.stringify(override));
    assert.deepEqual(triggers, user.triggers);
  }
  // A key that names a property every object has is a trigger name like any other.
  assert.deepEqual(mergeTriggers({}, { constructor: merged }, 'user'), { triggers: { constructor: merged }, errors: [] });
  assert.equal(mergeTriggers({}, { constructor: { enabled: false } }, 'project').errors.length, 1);
});

test('validateTrigger: a malformed trigger, or an event the provider does not report, is refused', () => {
  assert.deepEqual(validateTrigger(ready, 'flow.triggers.ready', GITHUB), []);
  assert.deepEqual(validateTrigger(weekly, 'flow.triggers.weekly', GITHUB), []);
  assert.deepEqual(validateTrigger({ ...merged, filter: { branches: ['main', 'release/1'], labels: ['ship', '\u{1f468}\u200d\u{1f4bb} dev'] } }, 'flow.triggers.merged', GITHUB), []);
  const bad = [
    'on',
    { ...ready, extra: 1 },
    { ...ready, enabled: 'yes' },
    { ...ready, trigger: 'issue.opened' },
    { ...weekly, at: 'Monday 04:00' },
    { ...weekly, at: '29th 04:00' },
    { ...ready, filter: { labels: [] } },
    { ...ready, filter: { labels: ['ready', 'ready'] } },
    { ...ready, filter: { labels: ['ready\n'] } },
    { ...ready, filter: { labels: [' ready'] } },
    { ...ready, filter: { labels: ['ready\u0085x'] } },
    { ...ready, filter: { labels: ['ready\u202ex'] } },
    { ...ready, filter: { labels: ['\u200dready'] } },
    { ...ready, filter: { labels: ['ready\u2028x'] } },
    { ...ready, filter: { labels: [7] } },
    { ...ready, filter: { labels: Array.from({ length: 51 }, (_, i) => `l${i}`) } },
    { ...ready, filter: { labels: ['ready'], tags: ['x'] } },
    { ...ready, template: 'Default' },
    { ...ready, step: 'Scan' },
    { ...ready, activeHours: '09:00-09:00' },
    { ...ready, activeHours: '24:00-01:00' },
    { ...ready, maxRunsPerWindow: { runs: 0, minutes: 60 } },
    { ...ready, maxRunsPerWindow: { runs: 1, minutes: 10_081 } },
    { ...ready, maxRunsPerWindow: { runs: 1.5, minutes: 60 } },
    { ...ready, maxRunsPerWindow: { runs: 1 } },
    { ...ready, maxRunsPerWindow: { runs: 1, minutes: 60, per: 'hour' } },
    { trigger: 'pr.merged', template: 'builtin/default' },
    { enabled: true, template: 'builtin/default' },
    { enabled: true, trigger: 'pr.merged' },
    { ...weekly, at: undefined },
    { ...weekly, filter: { labels: ['ready'] } },
    { ...ready, at: 'Mon 04:00' },
    { ...ready, filter: undefined },
    { ...ready, filter: { labels: ['ready'], branches: ['main'] } },
  ];
  for (const spec of bad) assert.notDeepEqual(validateTrigger(spec, 'flow.triggers.x', GITHUB), [], JSON.stringify(spec));
  // Fails closed on a provider that does not declare the event, or one it does not know.
  assert.notDeepEqual(validateTrigger(ready, 'flow.triggers.ready', { issues: 'nope', repository: 'github' }), []);
  assert.notDeepEqual(validateTrigger(merged, 'flow.triggers.merged', { issues: 'github', repository: 'toString' }), []);
  assert.deepEqual(validateTrigger(weekly, 'flow.triggers.weekly', { issues: 'nope', repository: 'nope' }), []);
});

test('trigger windows: activeHours from its start to before its end, across midnight too, and maxRunsPerWindow over the minutes before now', () => {
  const at = (h, m, s = 0, ms = 0) => new Date(2026, 0, 5, h, m, s, ms);
  const day = { ...ready, activeHours: '09:00-17:00' };
  assert.deepEqual([at(8, 59), at(9, 0), at(16, 59), at(17, 0)].map((now) => inActiveHours(day, now)), [false, true, true, false]);
  const night = { ...ready, activeHours: '22:00-02:00' };
  assert.deepEqual([at(21, 59), at(22, 0), at(1, 59), at(2, 0)].map((now) => inActiveHours(night, now)), [false, true, true, false]);
  assert.equal(inActiveHours(weekly, at(3, 0)), true);

  const twice = { ...ready, maxRunsPerWindow: { runs: 2, minutes: 60 } };
  const now = at(12, 0);
  // A start exactly 60 minutes ago lies outside the window; one a millisecond later inside it.
  assert.equal(withinRunWindow(twice, [at(11, 0), at(11, 30)], now), true);
  assert.equal(withinRunWindow(twice, [at(11, 0, 0, 1), at(11, 30)], now), false);
  assert.equal(withinRunWindow(twice, [at(11, 30), at(12, 0)], now), false);
  // A start after now does not count.
  assert.equal(withinRunWindow(twice, [at(11, 30), at(12, 0, 1)], now), true);
  assert.equal(withinRunWindow(weekly, [now, now, now], now), true);
});

test('event catalog: a trigger takes only the filter fields its event declares, needs each required one, and a new event drops the rest', () => {
  const path = 'flow.triggers.x';
  assert.deepEqual(validateTrigger({ ...ready, filter: { labels: ['ready'], branches: ['main'] } }, path, GITHUB), ['flow.triggers.x.filter.branches: a trigger on issue.labeled takes only labels']);
  assert.deepEqual(validateTrigger({ ...weekly, filter: { labels: ['ready'] } }, path, GITHUB), ['flow.triggers.x.filter.labels: a trigger on schedule takes no filter']);
  assert.deepEqual(validateTrigger({ ...ready, filter: undefined }, path, GITHUB), ['flow.triggers.x.filter.labels: required for a trigger on issue.labeled']);
  assert.deepEqual(validateTrigger({ ...weekly, at: undefined }, path, GITHUB), ['flow.triggers.x.at: required for a trigger on schedule']);
  assert.deepEqual(validateTrigger({ ...merged, at: 'Mon 04:00' }, path, GITHUB), ['flow.triggers.x.at: only for a schedule trigger']);

  // A local layer that changes the event keeps the fields the new event declares and drops the others.
  const both = { ...merged, filter: { branches: ['main'], labels: ['ship'] } };
  const user = mergeTriggers({}, { both, weekly }, 'user').triggers;
  assert.deepEqual(mergeTriggers(user, { both: { trigger: 'issue.labeled' } }, 'local').triggers.both, { ...merged, trigger: 'issue.labeled', filter: { labels: ['ship'] } });
  assert.deepEqual(mergeTriggers(user, { both: { trigger: 'schedule', at: 'Tue 05:00' } }, 'local').triggers.both, { ...merged, trigger: 'schedule', at: 'Tue 05:00' });
  assert.deepEqual(mergeTriggers(user, { weekly: { trigger: 'pr.merged' } }, 'local').triggers.weekly, { enabled: true, trigger: 'pr.merged', template: 'audit', step: 'scan' });
});
