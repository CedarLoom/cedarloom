import assert from 'node:assert/strict';
import { test } from 'node:test';
import { due, kept, mergesSince, runBrief, scheduled, slot, trigger } from '../watcher/schedules.mts';

// Machine time; 7 December 2026 is a Monday.
const at = (day, hours, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime();

test('schedules: a scheduled run is due on the first poll after its time, once a week, once after missed weeks', () => {
  const run = (last, now) => due({ at: 'Mon 04:00', last, now });
  // Last week's run (30 November, a Monday), then this Monday before and after 04:00.
  assert.equal(run(at(0, 4, 3), at(7, 3, 59)), false);
  assert.equal(run(at(0, 4, 3), at(7, 4, 0)), true);
  assert.equal(run(at(0, 4, 3), at(10, 12)), true);
  // Already started this week, also after a restart later in the week.
  assert.equal(run(at(7, 4, 3), at(7, 4, 6)), false);
  assert.equal(run(at(7, 4, 3), at(13, 23, 59)), false);
  assert.equal(run(at(7, 4, 3), at(14, 4, 0)), true);
  // Missed for three weeks while the machine was off: due once; started then, not again within six days.
  assert.equal(run(at(-14, 4, 3), at(9, 8)), true);
  assert.equal(run(at(9, 8), at(9, 8, 3)), false);
  assert.equal(run(at(9, 8), at(14, 4, 1)), false);
  assert.equal(run(at(9, 8), at(21, 4, 1)), true);
  // First seen on a Tuesday: the watcher stores Monday's time, and the run waits for the next Monday.
  assert.equal(slot('Mon 04:00', at(8, 10)), at(7, 4));
  assert.equal(run(at(7, 4), at(13, 12)), false);
  assert.equal(run(at(7, 4), at(14, 4, 1)), true);
  // Never seen: never due.
  assert.equal(run(undefined, at(14, 5)), false);
  assert.equal(due({ at: 'Thu 04:00', last: at(3, 4, 3), now: at(10, 4, 0) }), true);
  assert.equal(due({ at: 'Sun 23:30', last: at(7, 4, 3), now: at(13, 23, 29) }), false);
});

test('schedules: a time moved later after this period\'s run starts no second run in that period', () => {
  // Started Monday at 04:00; a project config then names Wednesday, the next month's 3rd, or 2w Wednesday.
  for (const when of ['Wed 04:00', 'Sun 03:00', '9th 04:00', '2w Wed 04:00']) assert.equal(due({ at: when, last: at(7, 4), now: at(10, 5) }), false, when);
  assert.equal(due({ at: 'Wed 04:00', last: at(7, 4), now: at(16, 5) }), true);
});

test('schedules: switching a run off and on again with a later time starts no second run in that period', () => {
  // Started Monday at 04:03, switched off on Wednesday at 04:30, then on with Wed 05:00 at 04:40.
  const off = kept({ on: false, last: at(7, 4, 3), at: 'Mon 04:00', now: at(9, 4, 30) });
  assert.equal(off, at(7, 4, 3));
  const on = kept({ on: true, last: off, at: 'Wed 05:00', now: at(9, 4, 40) });
  assert.equal(due({ at: 'Wed 05:00', last: on, now: at(9, 5, 1) }), false);
  assert.equal(due({ at: 'Wed 05:00', last: on, now: at(16, 5, 1) }), true);
  // Off for weeks, then on: waits for its next time.
  const paused = kept({ on: false, last: at(-14, 4, 3), at: 'Mon 04:00', now: at(9, 12) });
  assert.equal(due({ at: 'Mon 04:00', last: kept({ on: true, last: paused, at: 'Mon 04:00', now: at(9, 12) }), now: at(9, 12, 3) }), false);
  assert.equal(due({ at: 'Mon 04:00', last: paused, now: at(14, 4, 1) }), true);
  // Never seen on: nothing kept while off; first seen on, its latest time.
  assert.equal(kept({ on: false, last: undefined, at: 'Mon 04:00', now: at(9, 12) }), undefined);
  assert.equal(kept({ on: true, last: undefined, at: 'Mon 04:00', now: at(9, 12) }), at(7, 4));
});

test('schedules: a late start skips the next time instead of starting at another hour', () => {
  // Started late on Wednesday at 10:00: not due the next Monday, nor on Tuesday at 10:01; due the Monday after at 04:00.
  for (const now of [at(14, 4, 10), at(15, 10, 1)]) assert.equal(due({ at: 'Mon 04:00', last: at(9, 10), now }), false);
  assert.equal(due({ at: 'Mon 04:00', last: at(9, 10), now: at(21, 4, 1) }), true);
});

test('schedules: a monthly run is due once a month on its day; every 2 weeks, once per two weeks', () => {
  assert.equal(slot('1st 04:00', at(10, 12)), at(1, 4));
  assert.equal(slot('28th 04:00', at(10, 12)), new Date(2026, 10, 28, 4).getTime());
  assert.equal(due({ at: '1st 04:00', last: new Date(2026, 10, 1, 4, 3).getTime(), now: at(1, 4) }), true);
  assert.equal(due({ at: '1st 04:00', last: at(1, 4, 3), now: at(20, 4) }), false);
  assert.equal(due({ at: '1st 04:00', last: at(1, 4, 3), now: new Date(2027, 0, 1, 4).getTime() }), true);
  // Every 2 weeks: first seen, stored as last Monday's time, then due two Mondays on, and again two weeks later.
  const biweekly = (last, now) => due({ at: '2w Mon 04:00', last, now });
  assert.equal(biweekly(at(7, 4), at(14, 4, 1)), false);
  assert.equal(biweekly(at(7, 4), at(21, 4, 1)), true);
  assert.equal(biweekly(at(21, 4, 1), at(28, 4, 1)), false);
  assert.equal(biweekly(at(21, 4, 1), at(35, 4, 1)), true);
});

test('schedules: a run is switched on only while schedules, the run and one of its triggers are', () => {
  const run = { enabled: true, time: { on: true, at: 'Mon 04:00' }, merges: { on: false, count: 25 } };
  const of = (schedules, r) => scheduled({ enabled: schedules, minRoom: 30, runs: { maintain: r, backlog: run } }, 'maintain');
  assert.equal(of(true, run), true);
  assert.equal(of(false, run), false);
  assert.equal(of(true, { ...run, enabled: false }), false);
  assert.equal(of(true, { ...run, time: { on: false, at: 'Mon 04:00' } }), false);
  assert.equal(of(true, { ...run, time: { on: false, at: 'Mon 04:00' }, merges: { on: true, count: 25 } }), true);
});

test('schedules: the merge count leaves out an app\'s commits and counts down to the stored head', () => {
  const history = [{ oid: 'c', bot: false }, { oid: 'b', bot: true }, { oid: 'a', bot: false }, { oid: 'z', bot: false }];
  assert.equal(mergesSince(history, 'a'), 1);
  assert.equal(mergesSince(history, 'c'), 0);
  // A head older than the newest commits read: each of them that is no app's. No head kept: none.
  assert.equal(mergesSince(history, 'y'), 3);
  assert.equal(mergesSince(history, undefined), 0);
});

test('schedules: a start by merges uses up the next time; maintain without a merge skips its time, backlog does not', () => {
  const r = { enabled: true, time: { on: true, at: 'Mon 04:00' }, merges: { on: true, count: 3 } };
  // Last started Monday 30 November. Merges reach the count on Sunday 6 December: started, using up Monday 7 December 04:00.
  const sunday = trigger({ run: 'maintain', r, last: at(0, 4, 3), used: at(0, 4), merges: 3, now: at(6, 12) });
  assert.deepEqual(sunday, { by: 'merges', slot: at(7, 4) });
  assert.equal(trigger({ run: 'maintain', r, last: at(6, 12), used: at(7, 4), merges: 0, now: at(7, 4, 1) }), null);
  assert.equal(trigger({ run: 'maintain', r, last: at(6, 12), used: at(7, 4), merges: 2, now: at(14, 4, 1) })?.by, 'time');
  // A start by merges after Monday's time uses up the next Monday's.
  assert.deepEqual(trigger({ run: 'maintain', r, last: at(7, 4, 3), used: at(7, 4), merges: 3, now: at(7, 20) }), { by: 'merges', slot: at(14, 4) });
  assert.equal(trigger({ run: 'maintain', r, last: at(7, 20), used: at(14, 4), merges: 1, now: at(14, 4, 1) }), null);
  // Due by time with no merge since the last start: maintain skips that time, backlog starts.
  const quiet = { last: at(0, 4, 3), used: at(0, 4), merges: 0, now: at(7, 4, 1) };
  assert.deepEqual(trigger({ run: 'maintain', r, ...quiet }), { by: 'skip', slot: at(7, 4) });
  assert.deepEqual(trigger({ run: 'backlog', r, ...quiet }), { by: 'time', slot: at(7, 4) });
  // Every 2 weeks: a start by merges after Monday's time uses up the time two weeks on.
  assert.deepEqual(trigger({ run: 'maintain', r: { ...r, time: { on: true, at: '2w Mon 04:00' } }, last: at(7, 4, 3), used: at(7, 4), merges: 3, now: at(7, 20) }), { by: 'merges', slot: at(21, 4) });
});

test('scheduled backlog run proposes: it runs autonomous, whose one GitHub write is bl propose; maintain writes nothing', () => {
  const brief = (run) => runBrief({ repo: 'acme/app', run, skill: '/plugin/skills/x/SKILL.md' });
  assert.match(brief('backlog'), /arguments `autonomous`/);
  assert.match(brief('backlog'), /write to GitHub only with `bl propose <file> --apply`/);
  assert.match(brief('maintain'), /write nothing to GitHub/);
});
