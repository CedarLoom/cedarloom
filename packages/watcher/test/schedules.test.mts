import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LABELS } from '@cedarloom/config/config';
import { fileRunPlan, issueChange, mergesSince } from '../src/schedules.mts';

test('schedules: the merge count leaves out an app\'s commits and counts down to the stored head', () => {
  const history = [{ oid: 'c', bot: false }, { oid: 'b', bot: true }, { oid: 'a', bot: false }, { oid: 'z', bot: false }];
  assert.equal(mergesSince(history, 'a'), 1);
  assert.equal(mergesSince(history, 'c'), 0);
  // A head older than the newest commits read: each of them that is no app's. No head kept: none.
  assert.equal(mergesSince(history, 'y'), 3);
  assert.equal(mergesSince(history, undefined), 0);
});

test('schedules: the backlog change read leaves out the watcher\'s own backlog and maintain plans, closed, edited, ticked or relabelled', () => {
  const item = (title: string, login: string | null, labels: string[] = []) => ({ title, user: { login }, labels });
  const plan = (login: string | null, labels = ['cl:from-backlog', 'cl:needs-human']) => item('Plan: backlog 2026-12-14', login, labels);
  assert.equal(issueChange([], 'cl-bot', LABELS), false);
  assert.equal(issueChange([plan('cl-bot'), plan('CL-Bot', ['cl:from-maintain'])], 'cl-bot', LABELS), false);
  // Someone else's plan, another source's plan, or any other issue or pull request, is a change.
  assert.equal(issueChange([plan('mallory')], 'cl-bot', LABELS), true);
  assert.equal(issueChange([plan('cl-bot', ['cl:from-improve', 'cl:needs-human'])], 'cl-bot', LABELS), true);
  assert.equal(issueChange([plan('cl-bot'), item('Fix the login', 'owner')], 'cl-bot', LABELS), true);
  // An author without a login, as the change read gives a deleted account's, is someone else.
  assert.equal(issueChange([plan(null)], 'cl-bot', LABELS), true);
  // A full page of 10 may hide more: a change.
  assert.equal(issueChange(Array.from({ length: 10 }, () => plan('cl-bot')), 'cl-bot', LABELS), true);
});

test('schedules: maintain files one plan of its findings, adds a later run\'s new ones to it, files no report issue, and backlog files a plan of its own', () => {
  // A fake gh holding the issues of acme/app by number.
  const issues: Record<string, { state: string; title: string; body: string | undefined; labels: string[] }> = {};
  let next = 100;
  const gh = (args: string[], input?: string) => {
    const [group, sub, n] = args;
    const flag = (name: string) => args[args.indexOf(name) + 1]!;
    if (group === 'issue' && sub === 'list') return JSON.stringify(Object.entries(issues).filter(([, i]) => i.labels.includes(flag('--label'))).map(([number, i]) => ({ ...i, number: Number(number), url: `https://github.com/acme/app/issues/${number}`, labels: i.labels.map((name) => ({ name })) })));
    if (group === 'issue' && sub === 'view') return JSON.stringify({ createdAt: '2026-12-14T04:00:00Z', ...issues[n!], labels: issues[n!]!.labels.map((name) => ({ name })) });
    if (group === 'issue' && sub === 'create') {
      issues[++next] = { state: 'OPEN', title: flag('--title'), body: input, labels: args.flatMap((a, k) => (args[k - 1] === '--label' ? [a] : [])) };
      return `https://github.com/acme/app/issues/${next}\n`;
    }
    if (group === 'issue' && sub === 'edit') { if (args.includes('--body-file')) issues[n!]!.body = input; else issues[n!]!.labels.push(flag('--add-label')); return ''; }
    if (group === 'issue' && sub === 'comment') return '';
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  const draft = (key: string) => ({ key, title: `Fix ${key}`, why: `why ${key}`, impact: `impact ${key}`, evidence: `src/${key}.ts:1`, removal: false, body: `Fix ${key}.` });
  const run = (drafts: unknown[], date: string, flow = 'builtin/maintain') => fileRunPlan({ repo: 'acme/app', flow, run: 'run-1', drafts, gh, now: new Date(`${date}T04:00:00Z`) });
  // A draft without its fields, or one that mentions a login, is dropped; the others make one plan.
  const first = run([draft('a'), draft('b'), { key: 'c' }, { ...draft('m'), body: 'Ask @alice.' }], '2026-12-14');
  assert.equal(first.plan, 'https://github.com/acme/app/issues/101');
  assert.deepEqual(first.added, [{ n: 1, title: 'Fix a' }, { n: 2, title: 'Fix b' }]);
  assert.equal(first.dropped.length, 2);
  assert.deepEqual(Object.values(issues).map((i) => [i.title, i.labels]), [['Plan: maintain 2026-12-14', ['cl:from-maintain', 'cl:needs-human']]]);
  // The next run adds only its new finding to the open plan and labels it cl:needs-human again.
  issues[101]!.labels = ['cl:from-maintain'];
  const second = run([draft('a'), draft('d')], '2026-12-21');
  assert.equal(second.plan, 'https://github.com/acme/app/issues/101');
  assert.deepEqual(second.added, [{ n: 3, title: 'Fix d' }]);
  assert.deepEqual(Object.values(issues).map((i) => [i.title, i.labels]), [['Plan: maintain 2026-12-14', ['cl:from-maintain', 'cl:needs-human']]]);
  // Another flow's findings make a plan of their own, whose security findings are a number alone, whatever fields their drafts have.
  const third = run([{ security: 2, body: 'SECRET-A' }, { ...draft('SECRET-B'), security: true }, { ...draft('e'), removal: true, risk: 'low' }, { ...draft('f'), risk: 'none' }], '2026-12-21', 'acme/audit');
  assert.deepEqual(third.added, [{ n: 1, title: 'Fix e' }, { n: 2, title: '3 security findings, kept out of this plan' }]);
  assert.equal(third.dropped.length, 1);
  assert.equal(issues[102]!.title, 'Plan: acme/audit 2026-12-21');
  assert.match(issues[102]!.body!, /^- \[ \] 1\. \*\*Fix e\*\* \(removal\)$/m);
  assert.doesNotMatch(JSON.stringify([issues, third]), /SECRET/);
  // A backlog run's proposals make a plan with its own label, though the open maintain plan holds the key.
  const fourth = run([draft('a')], '2026-12-24', 'builtin/backlog');
  assert.deepEqual(fourth.added, [{ n: 1, title: 'Fix a' }]);
  assert.deepEqual([issues[103]!.title, issues[103]!.labels], ['Plan: backlog 2026-12-24', ['cl:from-backlog', 'cl:needs-human']]);
});
