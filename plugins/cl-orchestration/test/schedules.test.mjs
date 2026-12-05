import assert from 'node:assert/strict';
import { test } from 'node:test';
import { due } from '../watcher/schedules.mts';

// Machine time; 7 December 2026 is a Monday.
const at = (day, hours, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime();

test('schedules: a weekly run is due on the first poll after its time, once a week, once after missed weeks, and only at level c', () => {
  const run = (last, now, more = {}) => due({ level: 'c', when: 'Mon 04:00', last, now, ...more });
  // Last week's run, then this Monday before and after 04:00.
  assert.equal(run(at(1, 4, 3), at(7, 3, 59)), false);
  assert.equal(run(at(1, 4, 3), at(7, 4, 0)), true);
  assert.equal(run(at(1, 4, 3), at(10, 12)), true);
  // Already started this week, also after a restart later in the week.
  assert.equal(run(at(7, 4, 3), at(7, 4, 6)), false);
  assert.equal(run(at(7, 4, 3), at(13, 23, 59)), false);
  assert.equal(run(at(7, 4, 3), at(14, 4, 0)), true);
  // Missed for three weeks while the machine was off: due once; started then, not again until next Monday.
  assert.equal(run(at(-14, 4, 3), at(9, 8)), true);
  assert.equal(run(at(9, 8), at(9, 8, 3)), false);
  // First seen at level c on a Tuesday: waits for the next Monday.
  assert.equal(run(at(8, 10), at(13, 12)), false);
  assert.equal(run(at(8, 10), at(14, 4, 1)), true);
  // Never seen, turned off, or below level c: never due.
  assert.equal(run(undefined, at(14, 5)), false);
  assert.equal(run(at(1, 4, 3), at(10, 12), { when: false }), false);
  for (const level of ['a', 'b']) assert.equal(run(at(1, 4, 3), at(10, 12), { level }), false);
  assert.equal(due({ level: 'c', when: 'Thu 04:00', last: at(7, 4, 3), now: at(10, 4, 0) }), true);
  assert.equal(due({ level: 'c', when: 'Sun 23:30', last: at(7, 4, 3), now: at(13, 23, 29) }), false);
});
