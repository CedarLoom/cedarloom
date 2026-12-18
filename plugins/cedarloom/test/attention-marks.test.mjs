import assert from 'node:assert/strict';
import { test } from 'node:test';
import { marked } from '../watcher/attention-marks.mts';

const AT = '2026-12-18T12:00:00.000Z';

test('attention marks: seen and resolve set each id over its earlier mark, restore takes marks out, marks past 90 days drop', () => {
  const list = [
    { id: 'mishap:slow-ci', state: 'seen', at: '2026-12-01T00:00:00.000Z' },
    { id: 'watcher-stopped', state: 'resolved', at: '2026-09-01T00:00:00.000Z' },
  ];
  assert.deepEqual(marked(list, 'resolve', ['mishap:slow-ci', 'task-gave-up:o/r#5'], AT), [
    { id: 'mishap:slow-ci', state: 'resolved', at: AT },
    { id: 'task-gave-up:o/r#5', state: 'resolved', at: AT },
  ]);
  assert.deepEqual(marked(list, 'seen', ['proposal:abcdef123456'], AT), [
    { id: 'mishap:slow-ci', state: 'seen', at: '2026-12-01T00:00:00.000Z' },
    { id: 'proposal:abcdef123456', state: 'seen', at: AT },
  ]);
  assert.deepEqual(marked(list, 'restore', ['mishap:slow-ci'], AT), []);
  assert.throws(() => marked(list, 'restore', ['mishap:slow-ci', 'mishap:other'], AT), /not marked: mishap:other/);
  assert.throws(() => marked(list, 'resolve', ['proposal:abcdef123456'], AT), /proposals file or dismiss/);
});
