import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileRunPlan, mergesSince, spacingHold } from '../watcher/schedules.mts';

// Machine time; 7 December 2026 is a Monday.
const at = (day, hours, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime();

test('schedules: the merge count leaves out an app\'s commits and counts down to the stored head', () => {
  const history = [{ oid: 'c', bot: false }, { oid: 'b', bot: true }, { oid: 'a', bot: false }, { oid: 'z', bot: false }];
  assert.equal(mergesSince(history, 'a'), 1);
  assert.equal(mergesSince(history, 'c'), 0);
  // A head older than the newest commits read: each of them that is no app's. No head kept: none.
  assert.equal(mergesSince(history, 'y'), 3);
  assert.equal(mergesSince(history, undefined), 0);
});

test('schedules: scheduled starts keep their spacing: one per poll, the next spacing minutes after the newest, the analysis included', () => {
  const t = at(7, 4);
  const minute = 60_000;
  const jobs = [
    { job: 'w-1', started: new Date(t - 60 * 60_000).toISOString() },
    { job: 'm-1', schedule: 'maintain', started: new Date(t - 30 * 60_000).toISOString() },
    { job: 'a-1', schedule: 'analyze', started: new Date(t).toISOString() },
  ];
  // A poll that began at now.
  const hold = (list, spacing, now, begun = now) => spacingHold(list, { spacing, now, begun });
  assert.equal(hold([], 10, t), null);
  assert.equal(hold(jobs, 10, t + 9 * minute), 'held: the analyze run a-1 started less than 10 minutes ago');
  assert.equal(hold(jobs, 10, t + 10 * minute), null);
  // A worker that is no scheduled run holds nothing.
  assert.equal(hold(jobs.slice(0, 1), 10, t), null);
  // Without spacing, still one per poll.
  assert.equal(hold(jobs, 0, t + minute), null);
  assert.equal(hold(jobs, 0, t + minute, t - minute), 'held: the analyze run a-1 started this poll');
});

test('schedules: maintain files one plan of its findings, adds a later run\'s new ones to it, and files no report issue', () => {
  // A fake gh holding the issues of acme/app by number.
  const issues = {};
  let next = 100;
  const gh = (args, input) => {
    const [group, sub, n] = args;
    const flag = (name) => args[args.indexOf(name) + 1];
    if (group === 'issue' && sub === 'list') return JSON.stringify(Object.entries(issues).filter(([, i]) => i.labels.includes(flag('--label'))).map(([number, i]) => ({ ...i, number: Number(number), url: `https://github.com/acme/app/issues/${number}`, labels: i.labels.map((name) => ({ name })) })));
    if (group === 'issue' && sub === 'create') {
      issues[++next] = { state: 'OPEN', title: flag('--title'), body: input, labels: args.flatMap((a, k) => (args[k - 1] === '--label' ? [a] : [])) };
      return `https://github.com/acme/app/issues/${next}\n`;
    }
    if (group === 'issue' && sub === 'edit') { if (args.includes('--body-file')) issues[n].body = input; else issues[n].labels.push(flag('--add-label')); return ''; }
    if (group === 'issue' && sub === 'comment') return '';
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  const draft = (key) => ({ key, title: `Fix ${key}`, why: `why ${key}`, impact: `impact ${key}`, evidence: `src/${key}.ts:1`, removal: false, body: `Fix ${key}.` });
  const run = (drafts, date) => fileRunPlan({ repo: 'acme/app', drafts, gh, now: new Date(`${date}T04:00:00Z`) });
  // A draft without its fields, or one that mentions a login, is dropped; the others make one plan.
  const first = run([draft('a'), draft('b'), { key: 'c' }, { ...draft('m'), body: 'Ask @alice.' }], '2026-12-14');
  assert.equal(first.plan, 'https://github.com/acme/app/issues/101');
  assert.deepEqual(first.added, [{ n: 1, title: 'Fix a' }, { n: 2, title: 'Fix b' }]);
  assert.equal(first.dropped.length, 2);
  assert.deepEqual(Object.values(issues).map((i) => [i.title, i.labels]), [['Plan: maintain 2026-12-14', ['cl:from-maintain', 'cl:needs-human']]]);
  // The next run adds only its new finding to the open plan and labels it cl:needs-human again.
  issues[101].labels = ['cl:from-maintain'];
  const second = run([draft('a'), draft('d')], '2026-12-21');
  assert.equal(second.plan, 'https://github.com/acme/app/issues/101');
  assert.deepEqual(second.added, [{ n: 3, title: 'Fix d' }]);
  assert.deepEqual(Object.values(issues).map((i) => [i.title, i.labels]), [['Plan: maintain 2026-12-14', ['cl:from-maintain', 'cl:needs-human']]]);
});
