import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../shared/test/git-repo.mts';
import { nextDue } from '@cedarloom/shared/schedule-time';
import { inActiveHours, mergeTriggers, triggerState, type TriggerSpec, validateTrigger, withinRunWindow } from '../src/triggers.mts';

const ready: TriggerSpec = { enabled: true, trigger: 'issue.labeled', filter: { labels: ['ready', 'go'] }, flow: 'builtin/implement-review', activeHours: '08:00-20:00', maxRunsPerWindow: { runs: 5, minutes: 60 } };
const weekly: TriggerSpec = { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'audit', step: 'scan' };
const merged: TriggerSpec = { enabled: true, trigger: 'pr.merged', flow: 'builtin/implement-review' };
const GITHUB = { issues: 'github', repository: 'github' };

void test('mergeTriggers: the user, owner and local configs switch a trigger, the most specific winning, and a project config only narrows', () => {
  const user = mergeTriggers({}, { ready, weekly, merged }, 'user');
  assert.deepEqual(user, { triggers: { ready, weekly, merged }, errors: [] });

  // Switched off in the user config, on again for an owner and off again for one repository.
  const off = mergeTriggers(user.triggers, { ready: { enabled: false } }, 'user');
  const owner = mergeTriggers(off.triggers, { ready: { enabled: true } }, 'owner');
  assert.deepEqual(owner, { triggers: { ready, weekly, merged }, errors: [] });
  assert.deepEqual(mergeTriggers(owner.triggers, { ready: { enabled: false } }, 'local').triggers['ready'], { ...ready, enabled: false });
  // The local config changes any field of a trigger it leaves on.
  assert.deepEqual(mergeTriggers(user.triggers, { weekly: { at: 'Mon 01:00', flow: 'other' } }, 'local').triggers['weekly'], { ...weekly, at: 'Mon 01:00', flow: 'other' });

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
  const widenings: [path: string, override: object, base?: Record<string, TriggerSpec>][] = [
    ['ready.enabled', { ready: { enabled: true } }],
    ['ready.enabled', { ready: { enabled: true } }, off.triggers],
    ['ready.trigger', { ready: { trigger: 'pr.merged' } }],
    ['ready.flow', { ready: { flow: 'other' } }],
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
  for (const [path, override, before] of widenings) {
    const base: Record<string, TriggerSpec> = before ?? user.triggers;
    const { triggers, errors } = mergeTriggers(base, override, 'project');
    assert.equal(errors.length, 1, path);
    assert.ok(errors[0]?.startsWith(`flow.triggers.${path}:`), errors[0]);
    assert.deepEqual(triggers, base, path);
  }

  // An entry refused for another field still switches its trigger off, in the project config and in the local one.
  const offAnyway = mergeTriggers(user.triggers, { ready: { enabled: false, activeHours: '07:00-21:00' } }, 'project');
  assert.deepEqual([offAnyway.errors.length, offAnyway.triggers['ready']], [1, { ...ready, enabled: false }]);
  const badTime = mergeTriggers(user.triggers, { weekly: { enabled: false, at: 'Monday' } }, 'local');
  assert.deepEqual([badTime.errors.length, badTime.triggers['weekly']], [1, { ...weekly, enabled: false }]);
  // A later layer that changes a trigger's kind drops the fields the new kind does not take.
  const rekinded = mergeTriggers(user.triggers, { weekly: { trigger: 'pr.merged' }, ready: { trigger: 'schedule', at: 'Fri 18:00' } }, 'local').triggers;
  assert.deepEqual([rekinded['weekly'], rekinded['ready']], [{ enabled: true, trigger: 'pr.merged', flow: 'audit', step: 'scan' }, { ...ready, filter: undefined, trigger: 'schedule', at: 'Fri 18:00' }].map((t) => JSON.parse(JSON.stringify(t))));
  for (const name of ['weekly', 'ready']) assert.deepEqual(validateTrigger(rekinded[name], `flow.triggers.${name}`, GITHUB), [], name);

  // A new trigger names enabled, trigger and flow; a bad name, field or layer value is refused.
  for (const override of [{ fresh: { enabled: true, trigger: 'pr.merged' } }, { Fresh: merged }, { 'a': merged }, { fresh: 'on' }, { fresh: { ...merged, extra: 1 } }, []]) {
    const { triggers, errors } = mergeTriggers(user.triggers, override, 'user');
    assert.equal(errors.length, 1, JSON.stringify(override));
    assert.deepEqual(triggers, user.triggers);
  }
  // A key that names a property every object has is a trigger name like any other.
  assert.deepEqual(mergeTriggers({}, { constructor: merged }, 'user'), { triggers: { constructor: merged }, errors: [] });
  assert.equal(mergeTriggers({}, { constructor: { enabled: false } }, 'project').errors.length, 1);
});

void test('mode: build leaves every trigger as set, fix only the care of what exists and refine, watch and off none, and no mode turns one on', () => {
  const names = ['implement', 'refine', 'shape', 'maintain', 'backlog', 'triage', 'nightly', 'red-main', 'alerts', 'pull-requests'];
  const triggers = Object.fromEntries(names.map((name) => [name, name === 'refine' ? { ...weekly, flow: 'builtin/refine' } : weekly]));
  const on = (workMode: 'off' | 'watch' | 'fix' | 'build', enabled = true) => names.filter((name) => triggerState({ workMode, sources: {}, flow: { triggers: { ...triggers, [name]: { ...triggers[name]!, enabled } } } }, name).on);
  assert.deepEqual({ off: on('off'), watch: on('watch'), fix: on('fix'), build: on('build') }, { off: [], watch: [], fix: ['refine', 'red-main', 'alerts', 'pull-requests'], build: names });
  for (const mode of ['off', 'watch', 'fix', 'build'] as const) assert.deepEqual(on(mode, false), [], mode);
  // Another flow of refine may write code, which fix holds.
  const refine = triggerState({ workMode: 'fix', sources: {}, flow: { triggers: { refine: { ...weekly, flow: 'builtin/implement' } } } }, 'refine');
  assert.deepEqual([refine.on, refine.mode], [false, 'fix']);
});

void test('validateTrigger: a malformed trigger, or an event the provider does not report, is refused', () => {
  assert.deepEqual(validateTrigger(ready, 'flow.triggers.implement', GITHUB), []);
  assert.deepEqual(validateTrigger(weekly, 'flow.triggers.weekly', GITHUB), []);
  assert.deepEqual(validateTrigger({ ...merged, filter: { branches: ['main', 'release/1'], labels: ['ship', '\u{1f468}\u200d\u{1f4bb} dev'] } }, 'flow.triggers.merged', GITHUB), []);
  const bad = [
    'on',
    { ...ready, extra: 1 },
    { ...ready, enabled: 'yes' },
    { ...ready, trigger: 'issue.created' },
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
    { ...ready, flow: 'Default' },
    { ...ready, step: 'Scan' },
    { ...ready, activeHours: '09:00-09:00' },
    { ...ready, activeHours: '24:00-01:00' },
    { ...ready, maxRunsPerWindow: { runs: 0, minutes: 60 } },
    { ...ready, maxRunsPerWindow: { runs: 1, minutes: 10_081 } },
    { ...ready, maxRunsPerWindow: { runs: 1.5, minutes: 60 } },
    { ...ready, maxRunsPerWindow: { runs: 1 } },
    { ...ready, maxRunsPerWindow: { runs: 1, minutes: 60, per: 'hour' } },
    { trigger: 'pr.merged', flow: 'builtin/implement-review' },
    { enabled: true, flow: 'builtin/implement-review' },
    { enabled: true, trigger: 'pr.merged' },
    { ...weekly, at: undefined },
    { ...weekly, filter: { labels: ['ready'] } },
    { ...ready, at: 'Mon 04:00' },
    { ...ready, filter: undefined },
    { ...ready, filter: { labels: ['ready'], branches: ['main'] } },
  ];
  for (const spec of bad) assert.notDeepEqual(validateTrigger(spec, 'flow.triggers.x', GITHUB), [], JSON.stringify(spec));
  // An event of a shipped trigger, with the trigger to change instead.
  for (const [event, shipped] of [['branch.red', 'red-main'], ['alert.opened', 'alerts'], ['pr.needs-care', 'pull-requests']] as const) {
    assert.match(validateTrigger({ enabled: true, trigger: event, flow: 'audit' }, 'flow.triggers.x', GITHUB).join('\n'), new RegExp(`${event} is for the shipped trigger ${shipped} alone.*set flow\\.triggers\\.${shipped}\\.flow`));
  }
  // Fails closed on a provider that does not declare the event, or one it does not know.
  assert.notDeepEqual(validateTrigger(ready, 'flow.triggers.implement', { issues: 'nope', repository: 'github' }), []);
  assert.notDeepEqual(validateTrigger(merged, 'flow.triggers.merged', { issues: 'github', repository: 'toString' }), []);
  assert.deepEqual(validateTrigger(weekly, 'flow.triggers.weekly', { issues: 'nope', repository: 'nope' }), []);
});

void test('trigger windows: activeHours from its start to before its end, across midnight too, and maxRunsPerWindow over the minutes before now', () => {
  const at = (h: number, m: number, s = 0, ms = 0) => new Date(2026, 0, 5, h, m, s, ms);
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

void test('event catalog: a trigger takes only the filter fields its event declares, needs each required one, and a new event drops the rest', () => {
  const path = 'flow.triggers.x';
  assert.deepEqual(validateTrigger({ ...ready, filter: { labels: ['ready'], branches: ['main'] } }, path, GITHUB), ['flow.triggers.x.filter.branches: a trigger on issue.labeled takes only labels']);
  assert.deepEqual(validateTrigger({ ...weekly, filter: { labels: ['ready'] } }, path, GITHUB), ['flow.triggers.x.filter.labels: a trigger on schedule takes no filter']);
  assert.deepEqual(validateTrigger({ ...ready, filter: undefined }, path, GITHUB), ['flow.triggers.x.filter.labels: required for a trigger on issue.labeled']);
  assert.deepEqual(validateTrigger({ ...weekly, at: undefined }, path, GITHUB), ['flow.triggers.x.at: required for a trigger on schedule']);
  assert.deepEqual(validateTrigger({ ...merged, at: 'Mon 04:00' }, path, GITHUB), ['flow.triggers.x.at: only for a schedule trigger']);
  const matched = { enabled: true, trigger: 'issue.matched', flow: 'audit' };
  assert.deepEqual(validateTrigger({ ...matched, filter: { query: ['is:open label:bug'] } }, path, GITHUB), []);
  assert.deepEqual(validateTrigger({ ...matched, filter: { query: ['is:open', 'label:bug'] } }, path, GITHUB), ['flow.triggers.x.filter.query: must hold one query']);
  const reviewed = { enabled: true, trigger: 'pr.reviewed', flow: 'audit' };
  assert.deepEqual(validateTrigger({ ...reviewed, filter: { states: ['approved', 'changes-requested'] } }, path, GITHUB), []);
  assert.deepEqual(validateTrigger({ ...reviewed, filter: { states: ['APPROVED'] } }, path, GITHUB), ['flow.triggers.x.filter.states: must name only approved, changes-requested, commented']);

  // A local layer that changes the event keeps the fields the new event declares and drops the others.
  const both = { ...merged, filter: { branches: ['main'], labels: ['ship'] } };
  const user = mergeTriggers({}, { both, weekly }, 'user').triggers;
  assert.deepEqual(mergeTriggers(user, { both: { trigger: 'issue.labeled' } }, 'local').triggers['both'], { ...merged, trigger: 'issue.labeled', filter: { labels: ['ship'] } });
  assert.deepEqual(mergeTriggers(user, { both: { trigger: 'schedule', at: 'Tue 05:00' } }, 'local').triggers['both'], { ...merged, trigger: 'schedule', at: 'Tue 05:00' });
  assert.deepEqual(mergeTriggers(user, { weekly: { trigger: 'pr.merged' } }, 'local').triggers['weekly'], { enabled: true, trigger: 'pr.merged', flow: 'audit', step: 'scan' });
});

void test('recurring schedule: every N hours, daily and weekdays validate with a timezone, and a project config may name no more frequent form', () => {
  const path = 'flow.triggers.x';
  for (const at of ['every 1h', 'every 24h', 'daily 04:00', 'weekdays 09:30']) assert.deepEqual(validateTrigger({ ...weekly, at, timezone: 'Europe/Berlin' }, path, GITHUB), [], at);
  for (const at of ['every 0h', 'every 5h', 'every 25h', 'daily 4:00', 'weekdays']) assert.match(validateTrigger({ ...weekly, at }, path, GITHUB)[0] ?? '', /^flow\.triggers\.x\.at: /, at);
  for (const timezone of ['Mars/Base', '+01:00', '', 5]) assert.match(mergeTriggers({}, { xx: { ...weekly, timezone } }, 'user').errors.join('\n'), /^flow\.triggers\.xx\.timezone: /, String(timezone));

  const user = mergeTriggers({}, { daily: { ...weekly, at: 'daily 04:00' }, hours: { ...weekly, at: 'every 6h' } }, 'user').triggers;
  const project = (change: object) => mergeTriggers(user, change, 'project').errors.map((e) => e.slice(0, e.indexOf(': ')));
  assert.deepEqual(project({ daily: { at: 'weekdays 03:00' }, hours: { at: 'every 8h' } }), []);
  assert.deepEqual(project({ daily: { at: 'every 24h' } }), ['flow.triggers.daily.at']);
  assert.deepEqual(project({ daily: { at: 'daily 03:59' } }), ['flow.triggers.daily.at']);
  assert.deepEqual(project({ hours: { at: 'every 4h' } }), ['flow.triggers.hours.at']);
  assert.deepEqual(project({ daily: { timezone: 'UTC' } }), ['flow.triggers.daily.timezone']);

  // activeHours reads the clock in the trigger's timezone: 09:30 UTC is 10:30 in Berlin in winter.
  const at = new Date('2026-12-18T09:30:00Z');
  assert.equal(inActiveHours({ ...ready, activeHours: '10:00-11:00', timezone: 'Europe/Berlin' }, at), true);
  assert.equal(inActiveHours({ ...ready, activeHours: '10:00-11:00', timezone: 'UTC' }, at), false);
});

void test('schedule due: the next time of each form, by the wall clock of the timezone, across daylight saving changes', () => {
  const next = (at: string, timezone: string, after: string) => new Date(nextDue(at, timezone, Date.parse(after))).toISOString();
  // Berlin moves from 02:00 CET to 03:00 CEST on 29 March 2026 and back from 03:00 CEST to 02:00 CET on 25 October 2026.
  assert.equal(next('daily 04:00', 'Europe/Berlin', '2026-03-28T03:00:00Z'), '2026-03-29T02:00:00.000Z');
  assert.equal(next('daily 04:00', 'Europe/Berlin', '2026-10-24T02:00:00Z'), '2026-10-25T03:00:00.000Z');
  // 02:00 does not exist on 29 March: it comes as 03:00 CEST, the hour after 01:00 CET.
  assert.equal(next('every 1h', 'Europe/Berlin', '2026-03-29T00:00:00Z'), '2026-03-29T01:00:00.000Z');
  assert.equal(next('every 6h', 'UTC', '2026-12-18T18:00:00Z'), '2026-12-19T00:00:00.000Z');
  assert.equal(next('every 8h', 'UTC', '2026-12-18T16:00:00Z'), '2026-12-19T00:00:00.000Z');
  // West of UTC too: New York skips 02:00 to 03:00 on 8 March and repeats 01:00 to 02:00 on 1 November 2026; Santiago skips
  // midnight to 01:00 on Sunday 6 September 2026, so Sunday 00:00 comes at 01:00 that Sunday.
  assert.equal(next('daily 02:30', 'America/New_York', '2026-03-08T00:00:00Z'), '2026-03-08T07:30:00.000Z');
  assert.equal(next('daily 01:30', 'America/New_York', '2026-11-01T00:00:00Z'), '2026-11-01T06:30:00.000Z');
  assert.equal(next('Sun 00:00', 'America/Santiago', '2026-09-04T00:00:00Z'), '2026-09-06T04:00:00.000Z');
  // Casey jumped from 01:00 to 04:00 on 4 October 2020: the skipped 02:00 comes at 05:00, after 04:00, which comes first.
  assert.equal(next('every 2h', 'Antarctica/Casey', '2020-10-03T16:30:00Z'), '2020-10-03T17:00:00.000Z');
  // Nuuk moves from Saturday 23:00 to 00:00 on 29 March 2026: Saturday's 23:30 comes at 00:30 Sunday, after the change.
  assert.equal(next('daily 23:30', 'America/Nuuk', '2026-03-29T01:15:00Z'), '2026-03-29T01:30:00.000Z');
  // Friday 18 December 2026, 10:00 in Berlin: the next weekday is Monday.
  assert.equal(next('weekdays 09:00', 'Europe/Berlin', '2026-12-18T09:00:00Z'), '2026-12-21T08:00:00.000Z');
  assert.equal(next('Sun 23:30', 'America/New_York', '2026-03-07T12:00:00Z'), '2026-03-09T03:30:00.000Z');
  // Every 2 weeks: the weeks since Monday 5 January 1970 that are even; 21 December 2026 starts one.
  assert.equal(next('2w Mon 04:00', 'UTC', '2026-12-15T00:00:00Z'), '2026-12-21T04:00:00.000Z');
  assert.equal(next('2w Mon 04:00', 'UTC', '2026-12-21T04:00:00Z'), '2027-01-04T04:00:00.000Z');
  assert.equal(next('1st 04:00', 'America/New_York', '2026-12-18T09:00:00Z'), '2027-01-01T09:00:00.000Z');
});

void test('triggers run starts a flow run: cedarloom triggers run starts the trigger\'s flow as a flow run in the watched clone, which records the trigger', () => {
  const root = mkdtempSync(join(tmpdir(), 'triggers-run-'));
  // acme/app's watched clone, whose origin is GitHub: its main is the clone's head, as a fetch would leave it (git below).
  const clone = join(root, 'app');
  mkdirSync(clone);
  const git = initRepo(clone);
  git('remote', 'add', 'origin', 'https://github.com/acme/app.git');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*" origin "*) exit 0 ;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in "api repos/acme/app "*) echo '{"admin":false,"defaultBranch":"main"}' ;; *) exit 1 ;; esac\n`, { mode: 0o755 });
  const config = join(root, 'config');
  mkdirSync(join(config, 'cedarloom'), { recursive: true });
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ sandbox: 'none', watch: { repos: { 'acme/app': { path: clone, workMode: 'build' } } }, flow: { triggers: { nightly: { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/implement-review' } } } }));
  const env = { ...process.env, HOME: root, XDG_CONFIG_HOME: config, XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), PATH: `${bin}:${process.env['PATH']}` };
  const out = spawnSync(process.execPath, [fileURLToPath(new URL('../../watcher/src/triggers-cli.mts', import.meta.url)), 'run', 'nightly', '--json'], { cwd: clone, env, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const ran = JSON.parse(out.stdout);
  assert.equal(ran.started, true);
  assert.match(ran.runId, /^flow-/);
  // A manual run leaves the trigger's event cursor where it was.
  assert.equal(ran.cursor, null);
  const journal = join(root, 'state', 'cedarloom', 'watcher', 'runs', ran.runId, 'journal.jsonl');
  const started = readFileSync(journal, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.event === 'run.started');
  assert.deepEqual([started.repo, started.template, started.trigger, started.dedupKey, started.branch], ['acme/app', 'builtin/implement-review', 'nightly', `manual:${ran.runId}`, `cedarloom/${ran.runId}`]);
  assert.ok(existsSync(join(root, 'state', 'cedarloom', 'watcher', 'flow-worktrees', ran.runId)));
});

void test('merges trigger count: a merges trigger without count, or with 0 or 101, is refused at config load, another event takes none, and a project config may only raise it', () => {
  const merges = { enabled: true, trigger: 'merges', flow: 'builtin/maintain' };
  assert.deepEqual(validateTrigger(merges, 'flow.triggers.m', GITHUB), ['flow.triggers.m.count: required for a trigger on merges']);
  assert.deepEqual(validateTrigger({ ...merges, count: 0 }, 'flow.triggers.m', GITHUB), ['flow.triggers.m.count: must be a whole number from 1 to 100']);
  assert.deepEqual(validateTrigger({ ...merges, count: 101 }, 'flow.triggers.m', GITHUB), ['flow.triggers.m.count: must be a whole number from 1 to 100']);
  assert.deepEqual(validateTrigger({ ...merges, count: 20 }, 'flow.triggers.m', GITHUB), []);
  assert.deepEqual(validateTrigger({ ...merged, count: 20 }, 'flow.triggers.m', GITHUB), ['flow.triggers.m.count: only for a merges trigger']);
  const user = mergeTriggers({}, { audit: { ...merges, count: 20 } }, 'user').triggers;
  assert.deepEqual(mergeTriggers(user, { audit: { count: 10 } }, 'project').errors, ['flow.triggers.audit.count: 10 is lower than 20 from the layers before it; a project config may only raise it']);
  assert.equal(mergeTriggers(user, { audit: { count: 30 } }, 'project').triggers['audit']?.count, 30);
});

void test('precheck user only: a trigger\'s precheck is refused in the owner, local and project config, and a malformed one anywhere', () => {
  const checked = { enabled: true, trigger: 'issue.opened', flow: 'builtin/implement-review', precheck: ['has-work', '--repo'] };
  assert.deepEqual(mergeTriggers({}, { checked }, 'user').errors, []);
  for (const layer of ['owner', 'local'] as const) assert.deepEqual(mergeTriggers({}, { checked }, layer).errors, ['flow.triggers.checked.precheck: only the user config sets it, as it runs a command on this machine']);
  const user = mergeTriggers({}, { checked: { ...checked, precheck: undefined } }, 'user').triggers;
  assert.ok(mergeTriggers(user, { checked: { precheck: ['has-work'] } }, 'project').errors.includes('flow.triggers.checked.precheck: only the user config sets it, as it runs a command on this machine'));
  assert.match(mergeTriggers({}, { checked: { ...checked, precheck: ['has work'] } }, 'user').errors.join('\n'), /precheck: must be a program on PATH and its arguments/);
});
