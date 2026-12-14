import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptPlan, filePlan, items, planBody } from '../plan.mts';

const item = (key, fields = {}) => ({ key, title: `Title ${key}`, why: `why ${key}`, impact: `impact ${key}`, evidence: `evidence ${key}`, removal: false, body: `Body ${key}`, ...fields });

// A fake gh holding the issues of acme/app by number: the calls it got, and each issue's state, labels, body and comments.
function github(issues = {}, { permission = 'write' } = {}) {
  const calls = [];
  let next = 100;
  const gh = (args, input) => {
    calls.push({ args, input });
    const [group, sub, n] = args;
    const flag = (name) => args[args.indexOf(name) + 1];
    if (group === 'issue' && sub === 'list') {
      const label = flag('--label');
      return JSON.stringify(Object.entries(issues).reverse().filter(([, i]) => i.labels.includes(label) && (flag('--state') === 'all' || i.state === 'OPEN')).map(([number, i]) => ({ number: Number(number), url: `https://github.com/acme/app/issues/${number}`, labels: i.labels.map((name) => ({ name })), ...i })));
    }
    if (group === 'issue' && sub === 'view') { const i = issues[n]; return JSON.stringify({ ...i, labels: i.labels.map((name) => ({ name })) }); }
    if (group === 'issue' && sub === 'create') {
      const labels = args.flatMap((a, k) => (args[k - 1] === '--label' ? [a] : []));
      issues[++next] = { state: 'OPEN', title: flag('--title'), body: input, labels, comments: [] };
      return `https://github.com/acme/app/issues/${next}\n`;
    }
    if (group === 'issue' && sub === 'edit') {
      if (args.includes('--body-file')) issues[n].body = input;
      else issues[n].labels.push(flag('--add-label'));
      return '';
    }
    if (group === 'issue' && sub === 'comment') { issues[n].comments.push({ user: { login: 'cedarloom-bot' }, author_association: 'OWNER', body: input }); return ''; }
    if (group === 'issue' && sub === 'close') { issues[n].state = 'CLOSED'; issues[n].reason = flag('--reason'); return ''; }
    if (group === 'api' && /issues\/\d+\/comments$/.test(sub)) return issues[sub.split('/').at(-2)].comments.map((c) => JSON.stringify(c)).join('\n');
    if (group === 'api' && /collaborators\/.+\/permission$/.test(sub)) return JSON.stringify({ permission });
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  return { gh, calls, issues };
}

const file = (gh, list, date = '2026-12-14') => filePlan({ repo: 'acme/app', kind: 'backlog', source: 'cl:from-backlog', list, gh, date, apply: true });

test('plan: a run files one issue for all its items; the next run adds to the open plan; a run with nothing new files nothing', () => {
  const { gh, calls, issues } = github();
  assert.equal(file(gh, []).plan, null);
  const first = file(gh, [item('a'), item('b', { removal: true })]);
  assert.equal(first.plan, 'https://github.com/acme/app/issues/101');
  assert.deepEqual(issues[101].labels, ['cl:from-backlog', 'needs-owner']);
  assert.equal(issues[101].title, 'Plan: backlog 2026-12-14');
  assert.match(issues[101].body, /^- \[ \] 2\. \*\*Title b\*\* \(removal\)$/m);
  // The owner ticks item 1; the next run keeps that tick and the numbers, and adds only the new item.
  issues[101].body = issues[101].body.replace('- [ ] 1.', '- [x] 1.');
  issues[101].labels = ['cl:from-backlog'];
  const second = file(gh, [item('a'), item('c')], '2026-12-21');
  assert.deepEqual(second.added, [{ n: 3, title: 'Title c' }]);
  assert.deepEqual(items(issues[101].body).map((i) => [i.n, i.key, i.ticked]), [[1, 'a', true], [2, 'b', false], [3, 'c', false]]);
  assert.deepEqual(issues[101].labels, ['cl:from-backlog', 'needs-owner']);
  assert.equal(Object.keys(issues).length, 1);
  // An item of a closed plan stays dropped.
  issues[101].state = 'CLOSED';
  const before = calls.length;
  assert.deepEqual(file(gh, [item('b')]).skipped, [{ title: 'Title b', why: 'an earlier plan holds it' }]);
  assert.deepEqual(calls.slice(before).map((c) => c.args[1]), ['list']);
});

test('plan accept: only with the owner\'s label; files the ticked and the answered items, records them, drops the rest and closes the plan', () => {
  const body = planBody([1, 2, 3, 4].map((n) => ({ ...item(String(n)), n }))).replace('- [ ] 1.', '- [x] 1.');
  const comments = [
    { user: { login: 'owner' }, author_association: 'OWNER', body: 'Looks good.\naccept 3' },
    { user: { login: 'stranger' }, author_association: 'NONE', body: 'accept all' },
  ];
  const { gh, issues } = github({ 7: { state: 'OPEN', title: 'Plan: backlog 2026-12-14', body, labels: ['cl:from-backlog', 'needs-owner'], comments } });
  const accept = () => acceptPlan({ repo: 'acme/app', n: 7, gh, readyLabel: 'ready' });
  assert.throws(accept, /no cl:plan-accepted label/);
  assert.equal(Object.keys(issues).length, 1);
  issues[7].labels.push('cl:plan-accepted');
  assert.deepEqual(accept(), { plan: 7, filed: [{ n: 1, issue: 101 }, { n: 3, issue: 102 }], dropped: [2, 4] });
  assert.deepEqual([issues[101].title, issues[101].labels], ['Title 1', ['cl:plan']]);
  assert.match(issues[102].body, /^Body 3\n\nFrom item 3 of the plan acme\/app#7/);
  assert.deepEqual(items(issues[7].body).map((i) => i.issue), [101, undefined, 102, undefined]);
  assert.deepEqual([issues[7].state, issues[7].reason], ['CLOSED', 'completed']);
  assert.throws(accept, /no open plan/);
});

test('plan accept: a body that passes the ready check gets the ready label; a rerun files no item twice', () => {
  const spec = '**Goal:** Fix x.\n\n**Done when:**\n- x works. Check: `true`\n\n**Size:** S';
  const body = planBody([{ ...item('1', { body: spec }), n: 1 }, { ...item('2', { body: spec }), n: 2, issue: 50 }]).replace('- [ ] 1.', '- [x] 1.').replace('- [ ] 2.', '- [x] 2.');
  const { gh, issues } = github({ 7: { state: 'OPEN', title: 'Plan: kaizen 2026-12-14', body, labels: ['cl:from-improve', 'cl:plan-accepted'], comments: [] } });
  assert.deepEqual(acceptPlan({ repo: 'acme/app', n: 7, gh, readyLabel: 'ready' }).filed, [{ n: 1, issue: 101 }, { n: 2, issue: 50 }]);
  assert.deepEqual(issues[101].labels, ['ready']);
  assert.equal(Object.keys(issues).length, 2);
});
