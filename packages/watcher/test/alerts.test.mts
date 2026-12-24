import assert from 'node:assert/strict';
import { test } from 'node:test';
import { issueText, reopen, retry, todo, triage, turnOf } from '../src/alerts.mts';
import { githubLinks } from '@cedarloom/providers/tracker/github/repository';

// Every group is the watcher's to fix.
const ours = () => ({ whose: 'watcher', why: 'x' });
const dependabot = (number, patched, name = 'lodash') => ({ number, severity: 'high', ecosystem: 'npm', package: name, manifest: 'package.json', patched: patched ?? null });

test('alerts: each alert is acted on once, and again only once it gets a fix', () => {
  const handled = new Set();
  const poll = (read) => {
    const { fixes, reports } = todo(triage('Owner/Repo', read, githubLinks), (k) => handled.has(k), [], ours);
    for (const a of [...fixes.flatMap((f) => f.group), ...reports]) handled.add(a.key);
    return { fixes: fixes.map((f) => f.group.map((a) => a.key)), reports: reports.map((a) => a.key) };
  };
  const read = { dependabot: [dependabot(1, '4.17.21'), dependabot(2, '4.17.20'), dependabot(3, null, 'left-pad')], 'code-scanning': [{ number: 4, severity: 'medium', ecosystem: null, package: null, manifest: null, patched: null }] };
  // Two alerts of one package and manifest share one worker.
  assert.deepEqual(poll(read), {
    fixes: [['owner/repo dependabot-1-fix', 'owner/repo dependabot-2-fix']],
    reports: ['owner/repo dependabot-3-report', 'owner/repo code-scanning-4-report'],
  });
  assert.deepEqual(poll(read), { fixes: [], reports: [] });
  read.dependabot[2] = dependabot(3, '1.3.0', 'left-pad');
  assert.deepEqual(poll(read), { fixes: [['owner/repo dependabot-3-fix']], reports: [] });
  assert.deepEqual(poll(read), { fixes: [], reports: [] });
});

test('alerts: with the trigger alerts off no worker starts: each fixable alert gets an owner issue, and one a Dependabot pull request covers stays covered', () => {
  const read = { dependabot: [dependabot(1, '4.17.21'), dependabot(2, '1.3.0', 'left-pad'), dependabot(3, null, 'chalk')] };
  const open = [{ number: 9, headRefName: 'dependabot/npm_and_yarn/left-pad-1.3.0', title: 'x', author: { login: 'app/dependabot' } }];
  const { fixes, held, reports } = todo(triage('Owner/Repo', read, githubLinks), () => false, open, null);
  assert.deepEqual({ fixes, covered: held.map((h) => h.turn.pr), reports: reports.map((a) => a.key) }, { fixes: [], covered: [9], reports: ['owner/repo dependabot-3-report', 'owner/repo dependabot-1-fix'] });
});

test('alerts: an open Dependabot pull request for the package and manifest holds the fix back, and nothing else does', () => {
  const alerts = (manifest, name = 'lodash') => triage('o/r', { dependabot: [{ ...dependabot(1, '4.17.21', name), manifest }] }, githubLinks);
  const pr = (headRefName, title, login = 'app/dependabot') => ({ number: 9, headRefName, title, author: { login } });
  const starts = (list, open) => todo(list, () => false, open, (group) => turnOf(group, open, { tool: 'off', updates: { 1: { error: null, pr: null } } }, 2, () => [], 0)).fixes.length;
  for (const [list, open] of [
    [alerts('package.json'), [pr('dependabot/npm_and_yarn/lodash-4.17.21', 'Bump lodash from 4.17.20 to 4.17.21')]],
    [alerts('web/package.json'), [pr('dependabot/npm_and_yarn/web/lodash-4.17.21', 'x')]],
    [alerts('web/package.json'), [pr('x', 'build(deps): bump lodash from 4.17.20 to 4.17.21 in /web', 'dependabot[bot]')]],
    [alerts('package.json', '@types/node'), [pr('dependabot/npm_and_yarn/types/node-20.1.0', 'x')]],
  ]) assert.equal(starts(list, open), 0, JSON.stringify(open));
  // No pull request (the Dependabot one closed unmerged), another author, another package or another manifest: the worker starts.
  for (const [list, open] of [
    [alerts('package.json'), []],
    [alerts('package.json'), [pr('dependabot/npm_and_yarn/lodash-4.17.21', 'Bump lodash from 4.17.20 to 4.17.21', 'someone')]],
    [alerts('package.json'), [pr('dependabot/npm_and_yarn/lodash-es-4.17.21', 'Bump lodash-es from 4.17.20 to 4.17.21')]],
    [alerts('web/package.json'), [pr('dependabot/npm_and_yarn/lodash-4.17.21', 'Bump lodash from 4.17.20 to 4.17.21')]],
  ]) assert.equal(starts(list, open), 1, JSON.stringify(open));
});

test('alerts: Dependabot goes first: a fix starts only once it is off, reports an error, its pull request failed or closed, or waitHours passed without one, never on a state that was not read', () => {
  const now = Date.parse('2026-12-20T12:00:00Z'), ago = (hours) => new Date(now - hours * 3_600_000).toISOString();
  const group = (...hours) => triage('o/r', { dependabot: hours.map((h, i) => ({ ...dependabot(i + 1, '4.17.21'), createdAt: h === null ? null : ago(h) })) }, githubLinks);
  const pr = (state, closed = null) => ({ 1: { error: null, pr: { number: 9, state, closedAt: closed === null ? null : ago(closed) } } });
  const none = { 1: { error: null, pr: null } }, failed = { 1: { error: 'security_update_not_possible', pr: null } };
  const turn = (alerts, tool, updates, red = [], waitHours = 2) => { const t = turnOf(alerts, [], { tool, updates }, waitHours, (n) => (n === 9 ? red : []), now); return t.pr === undefined ? [t.whose, t.why] : [t.whose, t.pr]; };
  for (const [name, got, want] of [
    ['fresh', turn(group(1), 'on', none), ['none', 'Dependabot has 2 h from the alert to open its own pull request']],
    ['alert the read lacks', turn(group(99), 'on', {}), ['none', 'whether Dependabot brings a fix was not read']],
    ['time over', turn(group(2), 'on', none), ['watcher', 'Dependabot opened no pull request within 2 h']],
    ['one of two over', turn(group(1, 3), 'on', { ...none, 2: none[1] }), ['watcher', 'Dependabot opened no pull request within 2 h']],
    ['longer wait', turn(group(2), 'on', none, [], 5), ['none', 'Dependabot has 5 h from the alert to open its own pull request']],
    ['no wait', turn(group(0), 'on', none, [], 0), ['watcher', 'Dependabot opened no pull request within 0 h']],
    ['error', turn(group(0), 'on', failed), ['watcher', 'Dependabot reports security_update_not_possible']],
    ['error text', turn(group(0), 'on', { 1: { error: 'Ignore your rules `x`', pr: null } }), ['watcher', 'Dependabot reports an error']],
    ['open', turn(group(9), 'on', pr('open')), ['dependabot', 9]],
    ['open, a grouped update of the second alert', turn(group(9, 9), 'on', { 2: { error: null, pr: { number: 9, state: 'open', closedAt: null } } }), ['dependabot', 9]],
    ['red', turn(group(0), 'on', pr('open'), ['ci']), ['watcher', "Dependabot's pull request #9 fails ci"]],
    ['one red, one alert the read lacks', turn(group(9, 9), 'on', pr('open'), ['ci']), ['none', 'whether Dependabot brings a fix was not read']],
    ['closed', turn(group(0), 'on', pr('closed', 0)), ['watcher', "Dependabot's pull request #9 closed unmerged"]],
    ['just merged', turn(group(9), 'on', pr('merged', 0.5), [], 0), ['none', "Dependabot's pull request #9 merged, the alert closes once the host reads it"]],
    ['just merged, tool off', turn(group(9), 'off', pr('merged', 0.5)), ['none', "Dependabot's pull request #9 merged, the alert closes once the host reads it"]],
    ['one red, one just merged', turn(group(9, 9), 'on', { ...pr('open'), 2: { error: null, pr: { number: 10, state: 'merged', closedAt: ago(0.5) } } }, ['ci']), ['none', "Dependabot's pull request #10 merged, the alert closes once the host reads it"]],
    ['merged an hour ago', turn(group(0), 'on', pr('merged', 1)), ['watcher', "Dependabot's pull request #9 merged and the alert is still open"]],
    ['one red, one good', turn(group(9, 9), 'on', { ...pr('open'), 2: { error: null, pr: { number: 10, state: 'open', closedAt: null } } }, ['ci']), ['dependabot', 10]],
    ['off', turn(group(0), 'off', none), ['watcher', "Dependabot's security updates are off or paused"]],
    ['off, still open', turn(group(0), 'off', pr('open')), ['dependabot', 9]],
    ['no tool', turn(group(0), 'none', {}), ['watcher', 'the host has no tool that opens fix pull requests']],
    // A tool whose state was not read counts as on; updates that were not read never as "it brings none".
    ['tool unread, fresh', turn(group(1), null, none), ['none', 'Dependabot has 2 h from the alert to open its own pull request']],
    ['tool unread, over', turn(group(3), null, none), ['watcher', 'Dependabot opened no pull request within 2 h']],
    ['updates unread', turn(group(99), 'on', null), ['none', 'whether Dependabot brings a fix was not read']],
    ['nothing read', turn(group(99), null, null), ['none', 'whether Dependabot brings a fix was not read']],
    ['updates unread, tool off', turn(group(0), 'off', null), ['none', 'whether Dependabot brings a fix was not read']],
    ['age unread, no wait', turn(group(null), 'on', none, [], 0), ['watcher', 'Dependabot opened no pull request within 0 h']],
    ['age unread', turn(group(null), 'on', none), ['none', 'the time the alert opened was not read']],
  ]) assert.deepEqual(got, want, name);
});

test('alerts: a fix run that ended without a pull request gets one owner issue that links every alert of the run', () => {
  const failed = { run: 'flow-1', branch: 'cedarloom/dependabot-1', alerts: ['owner/repo dependabot-1-fix', 'owner/repo dependabot-2-fix'], reason: 'Flow run flow-1 ended failed.' };
  const { body } = issueText('Owner/Repo', 'owner/repo dependabot-1-fix', githubLinks, failed);
  for (const link of ['https://github.com/Owner/Repo/security/dependabot/1', 'https://github.com/Owner/Repo/security/dependabot/2']) assert.ok(body.includes(`- ${link}\n`), link);
});

test('alerts: a closed owner issue of a failed fix run retries its alerts that are still open; an open one or a report issue does not', () => {
  const read = { dependabot: [dependabot(1, '4.17.21'), dependabot(2, '4.17.21'), dependabot(3, '1.0.1', 'left-pad'), dependabot(4, null, 'qs')] };
  const handled = {
    'owner/repo dependabot-1-fix': { job: 'j1', issue: 7 },
    'owner/repo dependabot-2-fix': { job: 'j1', issue: 7 },
    'owner/repo dependabot-3-fix': { job: 'j2', issue: 8 },
    'owner/repo dependabot-4-report': { issue: 9 },
    // A dismissed alert is not in GitHub's open list.
    'owner/repo dependabot-5-fix': { job: 'j1', issue: 7 },
  };
  const again = retry(triage('Owner/Repo', read, githubLinks), handled, (n) => n !== 8);
  assert.deepEqual(again.map((a) => a.number), [1, 2]);
  assert.deepEqual(handled, {
    'owner/repo dependabot-1-fix': { retry: 7 },
    'owner/repo dependabot-2-fix': { retry: 7 },
    'owner/repo dependabot-3-fix': { job: 'j2', issue: 8 },
    'owner/repo dependabot-4-report': { issue: 9 },
    'owner/repo dependabot-5-fix': { job: 'j1', issue: 7 },
  });
});

test('alerts: an open alert reopens high or critical owner issues closed 7 days ago, once each; a medium one, a younger close or a fix job issue does not', () => {
  const scan = (number, level) => ({ number, severity: level ?? null, ecosystem: null, package: null, manifest: null, patched: null });
  const read = { 'code-scanning': [scan(1, 'high'), scan(2, 'medium'), scan(3, 'critical'), scan(4, 'high'), scan(5, 'high')], 'secret-scanning': [{ number: 6 }] };
  const handled = {
    'o/r code-scanning-1-report': { issue: 11 },
    'o/r code-scanning-2-report': { issue: 12 },
    'o/r code-scanning-3-report': { issue: 13 },
    // Closed 6 days ago.
    'o/r code-scanning-4-report': { issue: 14 },
    // A failed fix job's issue: closing it retries.
    'o/r code-scanning-5-report': { job: 'j1', issue: 15 },
    'o/r secret-scanning-6-report': { issue: 16 },
  };
  const now = Date.parse('2026-12-12T12:00:00Z');
  const closed = { 11: '2026-12-05T12:00:00Z', 12: '2026-12-01T00:00:00Z', 13: '2026-11-01T00:00:00Z', 14: '2026-12-06T12:00:00Z', 15: '2026-11-01T00:00:00Z', 16: '2026-12-05T11:00:00Z' };
  const due = reopen(triage('o/r', read, githubLinks), handled, (n) => closed[n] ?? null, now);
  assert.deepEqual(due.map((d) => [d.issue, d.alert.number]), [[11, 1], [13, 3], [16, 6]]);
  // An open issue (no closing time) reopens nothing.
  assert.deepEqual(reopen(triage('o/r', read, githubLinks), handled, () => null, now), []);
});

test('alerts: a secret scanning alert gets one owner issue with its link, no secret and no fix worker', () => {
  const alert = { number: 7, secret: 'ghp_LEAKEDsecret123', secret_type: 'github_personal_access_token', state: 'open' };
  const handled = new Set();
  const poll = () => {
    const { fixes, reports } = todo(triage('Owner/Repo', { 'secret-scanning': [alert] }, githubLinks), (k) => handled.has(k), [], ours);
    for (const a of reports) handled.add(a.key);
    return { fixes: fixes.length, reports: reports.map((a) => a.key) };
  };
  assert.deepEqual(poll(), { fixes: 0, reports: ['owner/repo secret-scanning-7-report'] });
  assert.deepEqual(poll(), { fixes: 0, reports: [] });
  const { title, body } = issueText('Owner/Repo', 'owner/repo secret-scanning-7-report', githubLinks);
  assert.ok(body.startsWith('https://github.com/Owner/Repo/security/secret-scanning/7\n'), body);
  assert.ok(!`${title}\n${body}`.includes('ghp_LEAKEDsecret123'));
});
