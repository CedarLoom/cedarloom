import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import type { Handled } from '../src/alerts.mts';
import type { Job } from '../src/common.mts';
import { pollOf } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-alerts-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher'), alertsFile = join(dir, 'alerts.json'), hostFile = join(root, 'host.json');
mkdirSync(dir, { recursive: true });
// gh: a host that keeps o/r's open alerts by kind (null: the read is refused) and its issues in host.json, and answers the issue calls from it, but those refuses names, as edit or view 1.
type Issue = { number: number; title: string; body: string; state: string; closedAt: string | null; comments: number };
type Dependabot = { number: number; severity: string; ecosystem: string; package: string; manifest: string; patched: string | null; createdAt: string };
type Host = { alerts: Record<string, object[] | null>; issues: Issue[]; refuses?: string };
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const fs = require('node:fs'), a = process.argv.slice(2), file = ${JSON.stringify(hostFile)}, host = JSON.parse(fs.readFileSync(file, 'utf8'));
const opt = (name) => (a.includes(name) ? a[a.indexOf(name) + 1] : undefined), out = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v));
const issue = host.issues.find((i) => String(i.number) === a[2]), full = (i) => ({ ...i, url: '', labels: [], assignees: [], milestone: null, stateReason: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
const kind = /^repos\\/o\\/r\\/(dependabot|code-scanning|secret-scanning)\\/alerts/.exec(a.find((x) => x.startsWith('repos/')) ?? '')?.[1];
if (kind) {
  const list = host.alerts[kind];
  if (!list) { console.error('HTTP 403'); process.exit(1); }
  out('HTTP/2.0 200 OK\\r\\n\\r\\n' + [list.length, ...list.map((x) => JSON.stringify(x))].join('\\n'));
} else if (a[0] === 'issue') {
  if ([a[1], a[1] + ' ' + a[2]].includes(host.refuses)) { console.error('HTTP 502'); process.exit(1); }
  if (a[1] === 'list') out(host.issues.filter((i) => opt('--state') === 'all' || i.state === opt('--state').toUpperCase()).map(full));
  else if (a[1] === 'create') { const number = host.issues.length + 1; host.issues.push({ number, title: opt('--title'), body: fs.readFileSync(0, 'utf8'), state: 'OPEN', closedAt: null, comments: 0 }); out('https://github.com/o/r/issues/' + number); }
  else if (a[1] === 'view') out(full(issue));
  else if (a[1] === 'edit') Object.assign(issue, { title: opt('--title') ?? issue.title, body: fs.readFileSync(0, 'utf8') });
  else if (a[1] === 'close') Object.assign(issue, { state: 'CLOSED', closedAt: new Date().toISOString() });
  else if (a[1] === 'reopen') Object.assign(issue, { state: 'OPEN', closedAt: null });
  else if (a[1] === 'comment') issue.comments++;
  fs.writeFileSync(file, JSON.stringify(host));
}
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
const { pollAlerts } = await import('../src/select/alert-runs.mts');
const { loader } = await import('../src/common.mts');

const host = () => JSON.parse(readFileSync(hostFile, 'utf8')) as Host;
const change = (edit: (h: Host) => void) => { const h = host(); edit(h); writeFileSync(hostFile, JSON.stringify(h)); };
const handled = () => JSON.parse(readFileSync(alertsFile, 'utf8')) as Handled;
const lodash = (number: number, patched: string | null = null, severity = 'medium'): Dependabot => ({ number, severity, ecosystem: 'npm', package: 'lodash', manifest: 'web/package.json', patched, createdAt: '2026-12-01T00:00:00Z' });
// A code scanning alert of tool, with a field the watcher does not read.
const scan = (number: number, tool = 'Scorecard') => ({ number, severity: 'high', tool, rule: 'TokenPermissions' });
const set = (alerts: Host['alerts']) => change((h) => { h.alerts = { 'code-scanning': [], 'secret-scanning': [], ...alerts }; });
// One alert read with the trigger alerts off, as it is by default, and jobs running; returns its log.
const poll = (jobs: string[] = []) => {
  const cfg = loader('o/r', undefined), lines: string[] = [], { log } = console;
  console.log = (l) => lines.push(String(l));
  try { pollAlerts('o/r', () => root, 'main', [], () => [], cfg, pollOf(cfg, { jobs: jobs.map((job) => ({ job }) as Job) })); } finally { console.log = log; }
  return lines.join('\n');
};
// The state of each issue with the Dependabot, code scanning and secret scanning alerts its body links.
const issues = () => host().issues.map((i) => [i.number, i.state, [...i.body.matchAll(/security\/[a-z-]+\/(\d+)/g)].map((m) => Number(m[1]))] as const);
const closeDaysAgo = (n: number, days: number) => change((h) => Object.assign(h.issues[n - 1]!, { state: 'CLOSED', closedAt: new Date(Date.now() - days * 86_400_000).toISOString() }));
// Issue n of a failed fix, whose body links alerts.
const failedFix = (n: number, state: string, ...alerts: number[]): Issue => ({ number: n, title: 'Security alert: dependabot #1: fix not done', body: alerts.map((a) => `- https://github.com/o/r/security/dependabot/${a}`).join('\n'), state, closedAt: null, comments: 0 });
beforeEach(() => {
  writeFileSync(hostFile, JSON.stringify({ alerts: {}, issues: [] }));
  writeFileSync(alertsFile, '{}');
});

test('owner issues: the alerts of one package and manifest share one, which names the package and links each alert, without what can change; so do those of one scanning tool, and a secret scanning alert or one without a tool gets its own', () => {
  set({ dependabot: [lodash(1, '4.17.21', 'high'), lodash(2), { ...lodash(3), manifest: 'package.json' }], 'code-scanning': [scan(4), scan(5), scan(8, 'CodeQL'), { number: 9, severity: 'high' }], 'secret-scanning': [{ number: 6 }, { number: 7 }] });
  poll();
  assert.deepEqual(issues().map(([, , alerts]) => String(alerts)).toSorted((a, b) => a.localeCompare(b)), ['1,2', '3', '4,5', '6', '7', '8', '9']);
  const issue = host().issues.find((i) => i.body.includes('dependabot/1'))!;
  assert.equal(issue.title, 'Security alert: lodash (npm) in web/package.json');
  assert.match(issue.body, /^- \S+dependabot\/1\n- \S+dependabot\/2$/m);
  assert.doesNotMatch(issue.body, /4\.17\.21|high|medium/);
  const tool = host().issues.find((i) => i.body.includes('code-scanning/4'))!;
  assert.match(tool.title, /Scorecard/);
  assert.doesNotMatch(`${tool.title}\n${tool.body}`, /high|TokenPermissions/);
});

test('owner issues: a new alert of a scanning tool joins its open issue, which closes with the last one', () => {
  for (const [alerts, state, linked] of [[[1], 'OPEN', [1]], [[1, 2], 'OPEN', [1, 2]], [[2], 'OPEN', [2]], [[], 'CLOSED', []]] as const) {
    set({ 'code-scanning': alerts.map((n) => scan(n)) });
    poll();
    assert.deepEqual(issues(), [[1, state, linked]]);
  }
  assert.deepEqual(handled(), {});
});

test('owner issues: the issues of one scanning tool\'s alerts become the oldest open one, also after a failed close, and none reopens', () => {
  change((h) => { h.issues = [1, 2, 3, 4].map((n) => ({ number: n, title: `Security alert: code-scanning #${n}`, body: `https://github.com/o/r/security/code-scanning/${n}\n\nx`, state: 'OPEN', closedAt: null, comments: 0 })); h.refuses = 'close 3'; });
  writeFileSync(alertsFile, JSON.stringify(Object.fromEntries([1, 2, 3, 4].map((n) => [`o/r code-scanning-${n}-report`, { issue: n }]))));
  closeDaysAgo(1, 1);
  set({ 'code-scanning': [1, 2, 3, 4].map((n) => scan(n)) });
  poll();
  assert.deepEqual(issues(), [[1, 'CLOSED', [1]], [2, 'OPEN', [1, 2, 3, 4]], [3, 'OPEN', []], [4, 'CLOSED', []]]);
  change((h) => { delete h.refuses; });
  poll();
  poll();
  assert.deepEqual(issues(), [[1, 'CLOSED', [1]], [2, 'OPEN', [1, 2, 3, 4]], [3, 'CLOSED', []], [4, 'CLOSED', []]]);
  assert.deepEqual(handled(), Object.fromEntries([1, 2, 3, 4].map((n) => [`o/r code-scanning-${n}-report`, { issue: 2 }])));
});

test('owner issues: a scanning tool\'s alert that moves twice leaves no issue open, also where the first one\'s cleanup failed', () => {
  change((h) => { h.issues = [1, 2, 3].map((n) => ({ number: n, title: `Security alert: code-scanning #${n}`, body: `https://github.com/o/r/security/code-scanning/${n}\n\nx`, state: 'OPEN', closedAt: null, comments: 0 })); });
  writeFileSync(alertsFile, JSON.stringify({ 'o/r code-scanning-1-report': { left: 1 }, 'o/r code-scanning-2-report': { issue: 2 }, 'o/r code-scanning-3-report': { issue: 2 }, 'o/r code-scanning-3-fix': { left: 3 } }));
  set({ 'code-scanning': [1, 2, 3].map((n) => scan(n)) });
  for (let i = 0; i < 3; i++) poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1, 2, 3]], [2, 'CLOSED', []], [3, 'CLOSED', []]]);
  assert.deepEqual(handled(), Object.fromEntries([1, 2, 3].map((n) => [`o/r code-scanning-${n}-report`, { issue: 1 }])));
});

test('owner issues: a new alert joins the open issue, a fixed one leaves it, the last one closes it, and one that opens again gets an issue', () => {
  set({ dependabot: [lodash(1)] });
  poll();
  set({ dependabot: [lodash(1), lodash(2)] });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1, 2]]]);
  set({ dependabot: [lodash(2)] });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [2]]]);
  // Alerts that were not read close nothing.
  set({ dependabot: null });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [2]]]);
  set({ dependabot: [] });
  poll();
  assert.deepEqual([issues(), handled()], [[[1, 'CLOSED', []]], {}]);
  set({ dependabot: [lodash(2)] });
  poll();
  assert.deepEqual(issues(), [[1, 'CLOSED', []], [2, 'OPEN', [2]]]);
});

test('owner issues: one the owner closed stays closed for its alerts, and a new alert opens one issue for them all', () => {
  set({ dependabot: [lodash(1)] });
  poll();
  closeDaysAgo(1, 1);
  poll();
  // Also once a patched version changes the alert's action, and once alerts.json is lost.
  set({ dependabot: [lodash(1, '4.17.21')] });
  poll();
  writeFileSync(alertsFile, '{}');
  poll();
  assert.deepEqual(issues(), [[1, 'CLOSED', [1]]]);
  set({ dependabot: [lodash(1, '4.17.21'), lodash(2)] });
  poll();
  assert.deepEqual(issues(), [[1, 'CLOSED', [1]], [2, 'OPEN', [1, 2]]]);
  assert.deepEqual(handled(), { 'o/r dependabot-1-fix': { issue: 2 }, 'o/r dependabot-2-report': { issue: 2 } });
});

test('owner issues: a group reopens once, 7 days after its close, and takes in the alerts of its other closed issues', () => {
  set({ dependabot: [lodash(1, null, 'high'), lodash(2, null, 'high')] });
  // An issue for each alert.
  change((h) => { h.issues = [1, 2].map((n) => ({ number: n, title: `Security alert: dependabot #${n}`, body: `https://github.com/o/r/security/dependabot/${n}\n\nx`, state: 'OPEN', closedAt: null, comments: 0 })); });
  writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-1-report': { issue: 1 }, 'o/r dependabot-2-report': { issue: 2 } }));
  closeDaysAgo(1, 6);
  closeDaysAgo(2, 6);
  poll();
  assert.deepEqual(issues().map(([, state]) => state), ['CLOSED', 'CLOSED']);
  closeDaysAgo(1, 8);
  closeDaysAgo(2, 8);
  poll();
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1, 2]], [2, 'CLOSED', [2]]]);
  assert.deepEqual(host().issues.map((i) => i.comments), [1, 0]);
});

test('owner issues: alerts that each have an open issue keep it, a new alert joins the first, and each issue closes with its own', () => {
  change((h) => { h.issues = [1, 2].map((n) => ({ number: n, title: `Security alert: dependabot #${n}`, body: `https://github.com/o/r/security/dependabot/${n}\n\nx`, state: 'OPEN', closedAt: null, comments: 0 })); });
  writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-1-report': { issue: 1 }, 'o/r dependabot-2-report': { issue: 2 } }));
  set({ dependabot: [lodash(1), lodash(2), lodash(3)] });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1, 3]], [2, 'OPEN', [2]]]);
  set({ dependabot: [lodash(1), lodash(3)] });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1, 3]], [2, 'CLOSED', []]]);
});

test('owner issues: an alert leaves its issue once the issue of a failed fix links it', () => {
  set({ dependabot: [lodash(1), lodash(2)] });
  poll();
  set({ dependabot: [lodash(1, '4.17.21'), lodash(2)] });
  const entry = (value: Handled[string]) => writeFileSync(alertsFile, JSON.stringify({ ...handled(), 'o/r dependabot-1-fix': value }));
  change((h) => { h.issues.push(failedFix(2, 'OPEN', 1)); });
  entry({ job: 'flow-1', issue: 2 });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [2]], [2, 'OPEN', [1]]]);
  assert.deepEqual(handled(), { 'o/r dependabot-1-fix': { job: 'flow-1', issue: 2 }, 'o/r dependabot-2-report': { issue: 1 } });
});

test('owner issues: an alert that opens again after its issue\'s close failed is linked again', () => {
  set({ dependabot: [lodash(1)] });
  poll();
  set({ dependabot: [] });
  change((h) => { h.refuses = 'close'; });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', []]]);
  set({ dependabot: [lodash(1)] });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1]]]);
  // Without the alert back, the next read closes it.
  set({ dependabot: [] });
  poll();
  change((h) => { delete h.refuses; });
  poll();
  assert.deepEqual([issues(), handled()], [[[1, 'CLOSED', []]], {}]);
});

test('owner issues: of an alert\'s two issues the open one stays, and closes only once the alert is gone', () => {
  change((h) => { h.issues = [1, 2].map((n) => ({ number: n, title: 'Security alert: dependabot #1', body: 'https://github.com/o/r/security/dependabot/1\n\nx', state: 'OPEN', closedAt: null, comments: 0 })); });
  writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-1-report': { issue: 1 }, 'o/r dependabot-1-fix': { issue: 2 } }));
  closeDaysAgo(2, 1);
  set({ dependabot: [lodash(1, '4.17.21')] });
  poll();
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1]], [2, 'CLOSED', [1]]]);
});

test('owner issues: an alert that opens again after its fix merged gets an issue, and one in the open issue of a failed fix gets no second one', () => {
  writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-1-fix': { job: 'job-1' }, 'o/r dependabot-2-fix': { job: 'job-2', issue: 1 } }));
  change((h) => { h.issues = [{ number: 1, title: 'Security alert: dependabot #2: fix not done', body: 'https://github.com/o/r/security/dependabot/2', state: 'OPEN', closedAt: null, comments: 0 }]; });
  set({ dependabot: [lodash(1, '4.17.21'), lodash(2)] });
  poll(['job-1']);
  assert.deepEqual(issues(), [[1, 'OPEN', [2]]]);
  set({ dependabot: [lodash(2)] });
  poll(['job-1']);
  set({ dependabot: [lodash(1, '4.17.21'), lodash(2)] });
  poll(['job-1']);
  assert.deepEqual(issues(), [[1, 'OPEN', [2]], [2, 'OPEN', [1]]]);
});

test('owner issues: an alert that opens again after its issue\'s update failed, or whose fix failed after its patched version went away, ends in one open issue', () => {
  const alone = (n: number, title: string) => ({ number: n, title, body: 'https://github.com/o/r/security/dependabot/1', state: 'OPEN', closedAt: null, comments: 0 });
  change((h) => { h.issues = [alone(1, 'Security alert: dependabot #1')]; h.refuses = 'edit'; });
  writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-1-report': { issue: 1 } }));
  set({ dependabot: [] });
  poll();
  change((h) => { delete h.refuses; });
  set({ dependabot: [lodash(1)] });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1]]]);
  change((h) => { h.issues.push(failedFix(2, 'OPEN', 1)); });
  writeFileSync(alertsFile, JSON.stringify({ ...handled(), 'o/r dependabot-1-fix': { job: 'flow-1', issue: 2 } }));
  poll();
  poll();
  assert.deepEqual(issues(), [[1, 'CLOSED', []], [2, 'OPEN', [1]]]);
});

test('owner issues: while the issue of its failed fix cannot be read, an alert keeps its owner issue and gets no other', () => {
  for (const patched of [null, '4.17.21']) {
    set({ dependabot: [lodash(1, patched)] });
    change((h) => { h.issues = [{ ...failedFix(1, 'OPEN', 1), title: 'Security alert: dependabot #1' }, failedFix(2, 'CLOSED', 1)]; h.refuses = 'view 2'; });
    writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-1-report': { issue: 1 }, 'o/r dependabot-1-fix': { job: 'flow-1', issue: 2 } }));
    assert.match(poll(), /dependabot alert #1: left as it is: owner issue #2 of its failed fix was not read/);
    assert.deepEqual(issues(), [[1, 'OPEN', [1]], [2, 'CLOSED', [1]]]);
    change((h) => { delete h.refuses; });
    poll();
    assert.deepEqual(issues(), [[1, 'OPEN', [1]], [2, 'CLOSED', [1]]]);
  }
});

test('owner issues: an issue shared with an alert whose failed fix cannot be read stays open and links it when its other alert is gone or a new one joins', () => {
  change((h) => { h.issues = [{ ...failedFix(1, 'OPEN', 1, 2), title: 'Security alert: lodash (npm) in web/package.json' }, failedFix(2, 'CLOSED', 1)]; h.refuses = 'view 2'; });
  writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-1-report': { issue: 1 }, 'o/r dependabot-1-fix': { job: 'flow-1', issue: 2 }, 'o/r dependabot-2-report': { issue: 1 } }));
  set({ dependabot: [lodash(1, '4.17.21')] });
  poll();
  assert.deepEqual(issues()[0], [1, 'OPEN', [1]]);
  set({ dependabot: [lodash(1, '4.17.21'), lodash(3)] });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1, 3]], [2, 'CLOSED', [1]]]);
  assert.deepEqual(handled()['o/r dependabot-1-fix'], { job: 'flow-1', issue: 2 });
});

test('owner issues: an alert that opens again gets an issue where the open issue of its failed fix links it no more', () => {
  for (const patched of [null, '4.17.21']) {
    set({ dependabot: [lodash(1, patched), lodash(2, '4.17.21')] });
    change((h) => { h.issues = [failedFix(1, 'OPEN', 2)]; });
    writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-1-fix': { job: 'flow-1', issue: 1 }, 'o/r dependabot-2-fix': { job: 'flow-2', issue: 1 } }));
    poll();
    poll();
    assert.deepEqual(issues(), [[1, 'OPEN', [2]], [2, 'OPEN', [1]]]);
  }
});

test('owner issues: an alert that opens again before it left its issue stays in it, also where a patched version came', () => {
  set({ dependabot: [lodash(1, '4.17.21')] });
  change((h) => { h.issues = [failedFix(1, 'OPEN')]; h.refuses = 'edit'; });
  writeFileSync(alertsFile, JSON.stringify({ 'o/r dependabot-1-report': { left: 1 } }));
  assert.match(poll(), /dependabot alert #1: left as it is: owner issue #1 not updated/);
  assert.deepEqual(handled(), { 'o/r dependabot-1-report': { left: 1 } });
  change((h) => { delete h.refuses; });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [1]]]);
});
