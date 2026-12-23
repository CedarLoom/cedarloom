import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marked, marking } from '../src/attention-marks.mts';

const AT = '2026-12-18T12:00:00.000Z';

test('attention marks: seen and resolve set each id over its earlier mark, restore takes marks out, marks past 90 days drop', () => {
  const list: Parameters<typeof marked>[0] = [
    { id: 'mishap:slow-ci', state: 'seen', at: '2026-12-01T00:00:00.000Z' },
    { id: 'watcher-stopped', state: 'resolved', at: '2026-09-01T00:00:00.000Z' },
  ];
  assert.deepEqual(marked(list, 'resolve', [{ id: 'mishap:slow-ci' }, { id: 'task-gave-up:o/r#5', event: '2026-12-17T00:00:00.000Z' }], AT), [
    { id: 'mishap:slow-ci', state: 'resolved', at: AT },
    { id: 'task-gave-up:o/r#5', state: 'resolved', at: AT, event: '2026-12-17T00:00:00.000Z' },
  ]);
  assert.deepEqual(marked(list, 'seen', [{ id: 'proposal:abcdef123456' }], AT), [
    { id: 'mishap:slow-ci', state: 'seen', at: '2026-12-01T00:00:00.000Z' },
    { id: 'proposal:abcdef123456', state: 'seen', at: AT },
  ]);
  assert.deepEqual(marked(list, 'restore', [{ id: 'mishap:slow-ci' }], AT), []);
  assert.throws(() => marked(list, 'restore', [{ id: 'mishap:slow-ci' }, { id: 'mishap:other' }], AT), /not marked: mishap:other/);
  assert.throws(() => marked(list, 'resolve', [{ id: 'proposal:abcdef123456' }], AT), /proposals file or dismiss/);
});

test('attention marks: an argument is an id, or an id and the time of its event, and a time that is none is refused', () => {
  assert.deepEqual(marking('owner-step:owner-issue%20o/r#5=2026-12-18T12:00:00.000Z'), { id: 'owner-step:owner-issue%20o/r#5', event: AT });
  assert.deepEqual(marking('mishap:a=b'), { id: 'mishap:a=b' });
  assert.equal(marking('watcher-stopped=2026-13-18T12:00:00.000Z'), null);
  assert.equal(marking('watcher-stopped=soon'), null);
  for (const time of ['2026-12-18', '2026-12-18T12:00:00Z', '2026-12-18T12:00:00.000+00:00']) assert.equal(marking(`owner-step:owner-issue%20o/r#5=${time}`), null);
});
