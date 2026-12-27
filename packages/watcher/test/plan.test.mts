import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LABELS } from '@cedarloom/config/config';
import { withGitlab } from './fake-gitlab.mts';
import { acceptOwn, acceptPlan, checkItem, filePlan, type Item, items, ownPlans, planBody, pollPlans } from '../src/plan.mts';

const item = (key: string, fields: Partial<Item> = {}): Item => ({ key, title: `Title ${key}`, why: `why ${key}`, impact: `impact ${key}`, evidence: `evidence ${key}`, removal: false, body: `Body ${key}`, ...fields });

// A fake gh holding the issues of acme/app by number: each issue's state, labels, label events, body and comments. It prints a comment
// and an event as the issue provider's jq filters shape them.
const PERMISSIONS: Record<string, string> = { owner: 'admin', triager: 'triage' };
type Comment = { user: { login: string }; author_association: string; body: string | undefined; created_at?: string };
type Issue = { state: string; title: string; body: string; labels: string[]; comments: Comment[]; events?: [string, string?][]; editors?: string[]; author?: string; association?: string; reason?: string };
function github(issues: Record<string, Issue> = {}) {
  let next = 100;
  const gh = (args: string[], input?: string) => {
    const [group, sub = '', n = ''] = args;
    const flag = (name: string) => args[args.indexOf(name) + 1]!;
    if (group === 'issue' && sub === 'list') {
      const label = args.includes('--label') ? flag('--label') : undefined;
      return JSON.stringify(Object.entries(issues).toReversed().filter(([, i]) => (!label || i.labels.includes(label)) && (flag('--state') === 'all' || i.state === 'OPEN')).map(([number, i]) => ({ ...i, number: Number(number), url: `https://github.com/acme/app/issues/${number}`, labels: i.labels.map((name: string) => ({ name })) })));
    }
    if (group === 'issue' && sub === 'view') { const i = issues[n]; return JSON.stringify({ createdAt: '2026-12-14T04:00:00Z', ...i, labels: i!.labels.map((name: string) => ({ name })) }); }
    if (group === 'issue' && sub === 'create') {
      const labels = args.flatMap((a, k: number) => (args[k - 1] === '--label' ? [a] : []));
      issues[++next] = { state: 'OPEN', title: flag('--title'), body: input!, labels, comments: [] };
      return `https://github.com/acme/app/issues/${next}\n`;
    }
    if (group === 'issue' && sub === 'edit') {
      if (args.includes('--body-file')) issues[n]!.body = input!;
      else if (args.includes('--remove-label')) issues[n]!.labels = issues[n]!.labels.filter((l: string) => l !== flag('--remove-label'));
      else issues[n]!.labels.push(flag('--add-label'));
      return '';
    }
    if (group === 'issue' && sub === 'comment') { issues[n]!.comments.push({ user: { login: 'cedarloom-bot' }, author_association: 'OWNER', body: input }); return ''; }
    if (group === 'issue' && sub === 'close') { issues[n]!.state = 'CLOSED'; issues[n]!.reason = flag('--reason'); return ''; }
    if (group === 'api' && /^repos\/[^/]+\/[^/]+\/issues\/\d+$/.test(sub)) {
      const i = issues[sub.split('/').at(-1)!];
      return JSON.stringify({ author: i!.author ?? 'owner', association: i!.association ?? 'OWNER', body: i!.body, at: '2026-12-14T04:00:00Z', url: '', title: i!.title, state: i!.state, labels: i!.labels.map((name: string) => ({ name })), repo: 'acme/app', pullRequest: false });
    }
    if (group === 'api' && sub === '-X' && args[3]!.endsWith('/labels')) { issues[args[3]!.split('/').at(-2)!]!.labels.push(args.at(-1)!.replace('labels[]=', '')); return ''; }
    if (group === 'api' && sub === 'graphql') return JSON.stringify({ data: { repository: { issueOrPullRequest: { userContentEdits: { pageInfo: { hasNextPage: false }, nodes: (issues[args[args.indexOf('-F') + 1]!.slice(2)]!.editors ?? []).map((login: string) => ({ editor: { __typename: login.endsWith('[bot]') ? 'Bot' : 'User', login: login.replace('[bot]', '') } })) }, timelineItems: { pageInfo: { hasNextPage: false }, nodes: [] } } } } });
    if (group === 'api' && /issues\/\d+\/comments$/.test(sub)) return issues[sub.split('/').at(-2)!]!.comments.map((c) => JSON.stringify({ author: c.user.login, association: c.author_association, body: c.body, at: c.created_at ?? '', url: '' })).join('\n');
    if (group === 'api' && /issues\/\d+\/events$/.test(sub)) return (issues[sub.split('/').at(-2)!]!.events ?? []).map(([actor, at = '2026-12-23T09:00:00Z']) => JSON.stringify({ event: 'labeled', label: 'cl:plan-accepted', actor, at })).join('\n');
    if (group === 'api' && /collaborators\/.+\/permission$/.test(sub)) return JSON.stringify({ permission: PERMISSIONS[sub.split('/').at(-2)!] ?? 'read' });
    throw new Error(`unexpected gh ${args.join(' ')}`);
  };
  return { gh, issues };
}

type Gh = ReturnType<typeof github>['gh'];
const file = (gh: Gh, list: Item[], date = '2026-12-14') => filePlan({ repo: 'acme/app', kind: 'backlog', source: 'fromBacklog', list, gh, now: new Date(`${date}T04:00:00Z`), apply: true });
const stored = (n: number, at = '2026-12-14T04:00:00Z', fields: Partial<Item> = {}) => ({ ...item(String(n), fields), n, at });

test('plan: a run files one issue for all its items; the next run adds to the open plan; a run with nothing new files nothing', () => {
  const { gh, issues } = github();
  assert.equal(file(gh, []).plan, null);
  const first = file(gh, [item('a'), item('b', { removal: true })]);
  assert.equal(first.plan, 'https://github.com/acme/app/issues/101');
  assert.deepEqual(issues[101]!.labels, ['cl:from-backlog', 'cl:needs-human']);
  assert.equal(issues[101]!.title, 'Plan: backlog 2026-12-14');
  assert.match(issues[101]!.body, /^- \[ \] 2\. \*\*Title b\*\* \(removal\)$/m);
  // The owner ticks item 1; the next run keeps that tick and the numbers, and adds only the new item.
  issues[101]!.body = issues[101]!.body.replace('- [ ] 1.', '- [x] 1.');
  issues[101]!.labels = ['cl:from-backlog'];
  const second = file(gh, [item('a'), item('c')], '2026-12-21');
  assert.deepEqual(second.added, [{ n: 3, title: 'Title c' }]);
  assert.deepEqual(items(issues[101]!.body).map((i) => [i.n, i.key, i.ticked]), [[1, 'a', true], [2, 'b', false], [3, 'c', false]]);
  assert.deepEqual(issues[101]!.labels, ['cl:from-backlog', 'cl:needs-human']);
  assert.equal(Object.keys(issues).length, 1);
  // An accepted plan takes no more items: the next run files a new plan.
  issues[101]!.labels.push('cl:plan-accepted');
  assert.equal(file(gh, [item('d')]).plan, 'https://github.com/acme/app/issues/102');
  // An item a closed plan dropped stays dropped; an accepted one comes back once the issue it became is closed.
  issues[101]!.state = 'CLOSED';
  issues[101]!.body = planBody(items(issues[101]!.body).map((i) => (i.n === 1 ? { ...i, issue: 9 } : i)), LABELS);
  issues[102]!.state = 'CLOSED';
  issues[9] = { state: 'OPEN', title: 'Title a', body: '', labels: [], comments: [] };
  assert.deepEqual(file(gh, [item('b'), item('a')]).skipped, [{ title: 'Title b', why: 'an open plan holds it, or a closed one dropped it' }, { title: 'Title a', why: 'it was accepted as #9, which is open' }]);
  issues[9].state = 'CLOSED';
  assert.deepEqual(file(gh, [item('a')]).added, [{ n: 1, title: 'Title a' }]);
});

test('plan: an item body keeps no line terminator but \\n, so no line of it reads as a checkbox or data line', () => {
  assert.equal(checkItem(item('a', { body: 'one\u2028- [x] 9. \r\ntwo\rthree\u2029' }), 'a').body, 'one\n- [x] 9. \ntwo\nthree');
});

test('plan accept: only with the label of a writer; files the ticked and the answered items, records them, drops the rest and closes the plan', () => {
  // Item 4 came with a later run, after the owner's answer.
  const body = planBody([stored(1), stored(2), stored(3), stored(4, '2026-12-21T04:00:00Z'), stored(5)], LABELS).replace('- [ ] 1.', '- [x] 1.');
  const comments = [
    { user: { login: 'owner' }, author_association: 'OWNER', body: 'Looks good.\naccept 3, 4', created_at: '2026-12-15T10:00:00Z' },
    { user: { login: 'stranger' }, author_association: 'NONE', body: 'accept all', created_at: '2026-12-22T10:00:00Z' },
    { user: { login: 'owner' }, author_association: 'OWNER', body: 'accept all\n\n<!-- cedarloom: agent -->', created_at: '2026-12-22T10:00:00Z' },
  ];
  const { gh, issues } = github({ 7: { state: 'OPEN', title: 'Plan: backlog 2026-12-14', body, labels: ['cl:from-backlog', 'cl:needs-human'], comments } });
  const accept = () => acceptPlan({ repo: 'acme/app', n: 7, gh, ready: true });
  assert.throws(accept, /no cl:plan-accepted label/);
  // A label it does not count, or a broken body, gets one comment and loses the label.
  let told = comments.length;
  const refused = (events: Issue['events'] & object, why: RegExp, broken = body) => {
    Object.assign(issues[7]!, { events, body: broken });
    issues[7]!.labels.push('cl:plan-accepted');
    const answer = accept();
    assert.ok('refused' in answer);
    assert.match(answer.refused, why);
    assert.equal(issues[7]!.comments.length, ++told);
    assert.deepEqual(issues[7]!.labels, ['cl:from-backlog', 'cl:needs-human']);
  };
  refused([['triager']], /added by triager, whose labels do not count/);
  refused([['owner', '2026-12-14T04:00:20Z']], /added as the plan was filed/);
  refused([['triager'], ['owner']], /differ/, body.replace('- [ ] 5. ', '- 5. '));
  assert.equal(Object.keys(issues).length, 1);
  Object.assign(issues[7]!, { events: [['triager'], ['owner']], body });
  issues[7]!.labels.push('cl:plan-accepted');
  assert.deepEqual(accept(), { plan: 7, filed: [{ n: 1, issue: 101 }, { n: 3, issue: 102 }], dropped: [2, 4, 5] });
  assert.deepEqual([issues[101]!.title, issues[101]!.labels], ['Title 1', ['cl:ready-for-agent']]);
  assert.match(issues[102]!.body, /^Body 3\n\nFrom item 3 of the plan acme\/app#7/);
  assert.deepEqual(items(issues[7]!.body).map((i) => i.issue), [101, undefined, 102, undefined, undefined]);
  assert.deepEqual([issues[7]!.state, issues[7]!.reason, issues[7]!.labels], ['CLOSED', 'completed', ['cl:from-backlog', 'cl:plan-accepted']]);
  assert.throws(accept, /no open plan/);
});

test('plan accept: a plan someone without write access edited files nothing and loses the label', () => {
  const { gh, issues } = github({ 7: { state: 'OPEN', title: 'Plan: backlog 2026-12-14', body: planBody([{ ...stored(1), ticked: true }], LABELS), labels: ['cl:from-backlog', 'cl:plan-accepted'], comments: [], events: [['owner']], editors: ['owner', 'triager'] } });
  const answer = acceptPlan({ repo: 'acme/app', n: 7, gh, ready: true });
  assert.ok('refused' in answer);
  assert.match(answer.refused, /edited by an account whose text does not count/);
  assert.deepEqual([Object.keys(issues), issues[7]!.labels], [['7'], ['cl:from-backlog']]);
});

test('plan accept: a plan the App bot edited keeps its label while the bot login is unread, and files its items once it is', () => {
  const { gh, issues } = github({ 7: { state: 'OPEN', title: 'Plan: backlog 2026-12-14', body: planBody([{ ...stored(1), ticked: true }], LABELS), labels: ['cl:from-backlog', 'cl:plan-accepted'], comments: [], events: [['owner']], editors: ['app[bot]'] } });
  assert.throws(() => acceptPlan({ repo: 'acme/app', n: 7, gh, ready: true }), /login was not read/);
  assert.deepEqual([issues[7]!.labels, issues[7]!.comments], [['cl:from-backlog', 'cl:plan-accepted'], []]);
  const answer = acceptPlan({ repo: 'acme/app', n: 7, gh, ready: true, appBot: 'app[bot]' });
  assert.ok('filed' in answer);
  assert.equal(answer.filed.length, 1);
});

test('plan accept: an item in any form gets the ready label, one with a hidden comment never does; a rerun files no item twice', () => {
  const body = planBody([stored(1), { ...stored(2), issue: 50 }, stored(3, undefined, { body: 'Fix x. <!-- hidden -->' })].map((i) => ({ ...i, ticked: true })), LABELS);
  const { gh, issues } = github({ 7: { state: 'OPEN', title: 'Plan: kaizen 2026-12-14', body, labels: ['cl:from-improve', 'cl:plan-accepted'], events: [['owner']], comments: [] } });
  const answer = acceptPlan({ repo: 'acme/app', n: 7, gh, ready: true });
  assert.ok('filed' in answer);
  assert.deepEqual(answer.filed, [{ n: 1, issue: 101 }, { n: 2, issue: 50 }, { n: 3, issue: 102 }]);
  assert.deepEqual([issues[101]!.labels, issues[102]!.labels], [['cl:ready-for-agent'], ['cl:plan']]);
  assert.equal(Object.keys(issues).length, 3);
});

test('plan own acceptance: an open backlog or maintain plan of a trusted account files every item as agent text, never ready, and closes; any other plan is left', () => {
  const spec = '**Goal:** Fix x.\n\n**Done when:**\n- x works. Check: `true`\n\n**Size:** S';
  const body = planBody([stored(1, undefined, { body: spec }), stored(2, undefined, { removal: true })], LABELS);
  const plan = (labels: string[], more: Partial<Issue> = {}): Issue => ({ state: 'OPEN', title: 'Plan: backlog 2026-12-14', body, labels, comments: [], ...more });
  const { gh, issues } = github({
    7: plan(['cl:from-backlog', 'cl:needs-human']),
    8: plan(['cl:from-maintain', 'cl:needs-human'], { title: 'Plan: maintain 2026-12-14' }),
    9: plan(['cl:from-improve', 'cl:needs-human'], { title: 'Plan: kaizen 2026-12-14' }),
    10: plan(['cl:from-backlog', 'cl:plan-accepted']),
    11: plan(['cl:from-backlog'], { state: 'CLOSED' }),
    12: plan(['cl:from-backlog', 'cl:from-improve']),
    13: plan(['cl:from-backlog'], { author: 'stranger', association: 'NONE' }),
    14: plan(['cl:from-backlog'], { editors: ['stranger'] }),
    15: plan(['cl:from-backlog'], { body: planBody([stored(1, undefined, { title: ' ' })], LABELS) }),
  });
  const own = (n: number) => acceptOwn({ repo: 'acme/app', n, gh });
  assert.deepEqual(ownPlans('acme/app', gh, (kind) => kind !== 'maintain').map((p) => p.n).sort((a, b) => a - b), [7, 13, 14, 15]);
  assert.deepEqual(ownPlans('acme/app', gh, () => true).map((p): [number, string] => [p.n, p.kind]).sort((a, b) => a[0] - b[0]), [[7, 'backlog'], [8, 'maintain'], [13, 'backlog'], [14, 'backlog'], [15, 'backlog']]);
  for (const n of [9, 10, 11, 12, 13, 14]) assert.equal(own(n), null, `plan ${n}`);
  // An item that fails its checks files nothing, and the plan stays open.
  assert.throws(() => own(15), /title must be one line/);
  assert.deepEqual([Object.keys(issues).length, issues[15]!.state], [9, 'OPEN']);
  assert.deepEqual(own(7), { plan: 7, filed: [{ n: 1, issue: 101 }, { n: 2, issue: 102 }], dropped: [] });
  // The body passes the ready check, and the item is still not ready.
  assert.deepEqual([issues[101]!.labels, issues[102]!.labels], [['cl:plan'], ['cl:plan']]);
  assert.match(issues[101]!.body, /\n<!-- cedarloom: agent -->$/);
  assert.match(issues[102]!.body, /cl:removal-ok/);
  assert.deepEqual([issues[7]!.state, issues[7]!.reason], ['CLOSED', 'completed']);
  assert.equal(own(7), null);
  // A body the owner or an edit left unreadable stays the owner's.
  issues[8]!.body = body.replace('- [ ] 2. ', '- 2. ');
  assert.equal(own(8), null);
  assert.equal(Object.keys(issues).length, 11);
  // A filer in trustedAuthors is trusted without write access.
  assert.equal(acceptOwn({ repo: 'acme/app', n: 13, gh, trustedAuthors: ['stranger'] })!.filed.length, 2);
});

test('plan own acceptance: items a run added while it filed keep the plan open, and an issue filed but not recorded is found again, not filed twice', () => {
  const spec = '**Goal:** Fix x.\n\n**Done when:**\n- x works. Check: `true`\n\n**Size:** S';
  const plan = (list: Parameters<typeof planBody>[0]): Issue => ({ state: 'OPEN', title: 'Plan: backlog 2026-12-14', body: planBody(list, LABELS), labels: ['cl:from-backlog', 'cl:needs-human'], comments: [] });
  const { gh, issues } = github({ 7: plan([stored(1, undefined, { body: spec }), stored(2, undefined, { body: spec })]) });
  // A run adds item 3 to the plan as the first issue is filed.
  let added = false;
  const racing = (args: string[], input?: string) => {
    const out = gh(args, input);
    if (!added && args[0] === 'issue' && args[1] === 'create') {
      added = true;
      issues[7]!.body = planBody([...items(issues[7]!.body), stored(3, undefined, { body: spec })], LABELS);
    }
    return out;
  };
  const partial = acceptOwn({ repo: 'acme/app', n: 7, gh: racing });
  assert.deepEqual([partial!.pending, partial!.filed], [[3], [{ n: 1, issue: 101 }, { n: 2, issue: 102 }]]);
  assert.equal(issues[7]!.state, 'OPEN');
  assert.deepEqual(items(issues[7]!.body).map((i) => [i.n, i.issue ?? null]), [[1, 101], [2, 102], [3, null]]);
  // The next poll files the item that came late, and only it.
  assert.deepEqual(acceptOwn({ repo: 'acme/app', n: 7, gh })!.filed, [{ n: 1, issue: 101 }, { n: 2, issue: 102 }, { n: 3, issue: 103 }]);
  assert.deepEqual([issues[7]!.state, Object.keys(issues).length], ['CLOSED', 4]);

  // The run stops after it filed item 1 and before it recorded it.
  const crashing = github({ 7: plan([stored(1, undefined, { body: spec })]) });
  let stopped = false;
  const crash = (args: string[], input?: string) => {
    if (!stopped && args[0] === 'issue' && args[1] === 'edit' && args.includes('--body-file') && Object.keys(crashing.issues).length === 2) { stopped = true; throw new Error('stopped'); }
    return crashing.gh(args, input);
  };
  assert.throws(() => acceptOwn({ repo: 'acme/app', n: 7, gh: crash }), /stopped/);
  assert.equal(items(crashing.issues[7]!.body)[0]!.issue, undefined);
  // The App bot edited the issue: while its login is unread, no second one is filed.
  crashing.issues[101]!.editors = ['app[bot]'];
  assert.throws(() => acceptOwn({ repo: 'acme/app', n: 7, gh: crashing.gh }), /login was not read/);
  assert.equal(Object.keys(crashing.issues).length, 2);
  crashing.issues[101]!.editors = [];
  // An account that is no writer files an issue with the same title and marker line: the run does not take it for its own.
  crashing.issues[150] = { state: 'OPEN', title: 'Title 1', body: 'From item 1 of the plan acme/app#7, which CedarLoom accepted under autonomy.actions.plans.', labels: [], comments: [], author: 'stranger', association: 'NONE' };
  assert.deepEqual(acceptOwn({ repo: 'acme/app', n: 7, gh: crash })!.filed, [{ n: 1, issue: 101 }]);
  assert.equal(Object.keys(crashing.issues).length, 3);
});

test('plan own acceptance: a plan the owner accepts or a stranger edits while its items are filed stops the run', () => {
  const spec = '**Goal:** Fix x.\n\n**Done when:**\n- x works. Check: `true`\n\n**Size:** S';
  const cases: [string, (plan: Issue) => void, RegExp][] = [['accepted', (plan) => plan.labels.push('cl:plan-accepted'), /was accepted by its owner/], ['edited', (plan) => { plan.editors = ['stranger']; }, /not trusted/]];
  for (const [name, change, error] of cases) {
    const { gh, issues } = github({ 7: { state: 'OPEN', title: 'Plan: backlog 2026-12-14', body: planBody([stored(1, undefined, { body: spec })], LABELS), labels: ['cl:from-backlog', 'cl:needs-human'], comments: [] } });
    let changed = false;
    const racing = (args: string[], input?: string) => {
      const out = gh(args, input);
      if (!changed && args[0] === 'issue' && args[1] === 'create') { changed = true; change(issues[7]!); }
      return out;
    };
    assert.throws(() => acceptOwn({ repo: 'acme/app', n: 7, gh: racing }), error, name);
    assert.equal(issues[7]!.state, 'OPEN', name);
  }
});

test('plan: a run that finds the open plan changed since it read it adds nothing', () => {
  const { gh, issues } = github();
  file(gh, [item('a')]);
  // The owner ticks item 1 while the next run files its item.
  let ticked = false;
  const racing = (args: string[], input?: string) => {
    const out = gh(args, input);
    if (!ticked && args[0] === 'issue' && args[1] === 'list') { ticked = true; issues[101]!.body = issues[101]!.body.replace('- [ ] 1.', '- [x] 1.'); }
    return out;
  };
  assert.throws(() => file(racing, [item('a'), item('b')]), /changed while the run filed its items/);
  assert.deepEqual(items(issues[101]!.body).map((i) => [i.n, i.ticked]), [[1, true]]);
  assert.deepEqual(file(gh, [item('a'), item('b')]).added, [{ n: 2, title: 'Title b' }]);
  assert.deepEqual(items(issues[101]!.body).map((i) => [i.n, i.ticked]), [[1, true], [2, false]]);
});

test('plan poll: the owner\'s accepted plans run first, then the plans of the kinds in scope when autonomy.actions.plans does not ask, each once and named', () => {
  const spec = '**Goal:** Fix x.\n\n**Done when:**\n- x works. Check: `true`\n\n**Size:** S';
  const body = planBody([stored(1, undefined, { body: spec })], LABELS);
  const plan = (labels: string[], more: Partial<Issue> = {}): Issue => ({ state: 'OPEN', title: 'Plan: backlog 2026-12-14', body, labels, comments: [], ...more });
  const setup = () => github({
    20: plan(['cl:from-backlog', 'cl:plan-accepted'], { body: body.replace('- [ ] 1.', '- [x] 1.'), events: [['owner']] }),
    21: plan(['cl:from-backlog', 'cl:needs-human']),
    22: plan(['cl:from-maintain', 'cl:needs-human'], { title: 'Plan: maintain 2026-12-14' }),
    23: plan(['cl:from-backlog', 'cl:plan-accepted'], { events: [['triager']] }),
    24: plan(['cl:from-backlog', 'cl:needs-human'], { body: planBody([stored(1, undefined, { title: ' ' })], LABELS) }),
  });
  const poll = (gh: Gh, over: object = {}) => {
    const logs: [string, string][] = [];
    const chosen: [number, string][] = [];
    pollPlans({ repo: 'acme/app', gh, ready: false, trustedAuthors: [], appBot: null, own: true, inScope: (kind) => kind !== 'maintain', log: (line, level) => logs.push([level ?? 'info', line]), chose: (n, kind) => chosen.push([n, kind]), group: () => assert.fail('no batch'), ...over });
    return { logs, chosen };
  };
  const { gh, issues } = setup();
  const done = poll(gh);
  // 20 by the owner's label, 21 by the row; 22 is a kind out of scope, 23 was labelled by an account without write access, 24 fails its item check.
  assert.deepEqual([20, 21, 22, 23, 24].map((n) => issues[n]!.state), ['CLOSED', 'CLOSED', 'OPEN', 'OPEN', 'OPEN']);
  assert.deepEqual(done.chosen, [[21, 'backlog']]);
  assert.deepEqual(done.logs.map(([level, line]) => [level, Number(/#(\d+)/.exec(line)![1])]), [['warn', 23], ['info', 20], ['error', 24], ['info', 21]]);
  // Where the row asks, the owner's plans still run and the rest wait.
  const asking = setup();
  assert.deepEqual([poll(asking.gh, { own: false }).chosen, asking.issues[20]!.state, asking.issues[21]!.state], [[], 'CLOSED', 'OPEN']);
});

test('plan poll: the accepted items with a risk class are labelled with it, and those in the ready form build as one batch', () => {
  const spec = '**Goal:** Fix x.\n\n**Done when:**\n- x works. Check: `true`\n\n**Size:** S';
  const body = planBody([stored(1, undefined, { body: spec, risk: 'low' }), stored(2, undefined, { body: spec, risk: 'high' }), stored(3, undefined, { body: spec, risk: 'high' }), stored(4, undefined, { risk: 'low' })], LABELS);
  const poll = (group: (issues: number[]) => void) => {
    const { gh, issues } = github({ 20: { state: 'OPEN', title: 'Plan: acme/audit 2026-12-14', body: body.replace('- [ ] 1.', '- [x] 1.').replace('- [ ] 3.', '- [x] 3.').replace('- [ ] 4.', '- [x] 4.'), labels: ['cl:from-maintain', 'cl:plan-accepted'], comments: [], events: [['owner']] } });
    const logs: string[] = [];
    pollPlans({ repo: 'acme/app', gh, ready: true, trustedAuthors: [], appBot: null, own: false, inScope: () => true, log: (line, level) => { if (level) logs.push(`${level} ${line}`); }, chose: () => {}, group });
    return { issues, logs };
  };
  const grouped: number[][] = [];
  const { issues } = poll((list) => grouped.push(list));
  assert.deepEqual(grouped, [[101, 102]]);
  assert.deepEqual([101, 102, 103].map((n) => issues[n]!.labels), [['cl:ready-for-agent', 'cl:risk:low'], ['cl:ready-for-agent', 'cl:risk:high'], ['cl:ready-for-agent', 'cl:risk:low']]);
  // Where batches are off the issues are filed all the same.
  const off = poll(() => { throw new Error('flow.batch.enabled is off'); });
  assert.equal(off.issues[20]!.state, 'CLOSED');
  assert.match(off.logs[0]!, /^warn .*build one by one.*flow\.batch\.enabled is off/);
});

test('plan on GitLab: the plan issue shows a line that starts with a quick action escaped, and its item keeps the text as proposed', () => withGitlab({ issues: {} }, async (writes) => {
  const home = mkdtempSync(join(tmpdir(), 'plan-gitlab-')), kept = process.env['XDG_CONFIG_HOME'];
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), '{"providers":{"issues":"gitlab"}}');
  process.env['XDG_CONFIG_HOME'] = home;
  try {
    filePlan({ repo: 'o/r', kind: 'backlog', source: 'fromBacklog', list: [item('a', { body: 'Goal.\n/label ~x' })], gh: () => { throw new Error('no gh call'); }, now: new Date('2026-12-14T04:00:00Z'), apply: true });
  } finally {
    if (kept === undefined) delete process.env['XDG_CONFIG_HOME']; else process.env['XDG_CONFIG_HOME'] = kept;
  }
  const description = (await writes())[0]?.body['description'] ?? '';
  assert.match(description, /^ {2}Goal\.\n {2}\\\/label ~x$/m);
  assert.deepEqual(items(description).map((i) => i.body), ['Goal.\n/label ~x']);
}));
