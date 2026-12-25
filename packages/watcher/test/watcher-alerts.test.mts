import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import type { Handled } from '../src/alerts.mts';
import { pollOf } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-alerts-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher'), alertsFile = join(dir, 'alerts.json'), hostFile = join(root, 'host.json');
mkdirSync(dir, { recursive: true });
// gh: a host that keeps o/r's open alerts by kind (null: the read is refused) and its issues in host.json, and answers the issue calls from it.
type Issue = { number: number; title: string; body: string; state: string; closedAt: string | null; comments: number };
type Dependabot = { number: number; severity: string; ecosystem: string; package: string; manifest: string; patched: string | null; createdAt: string };
type Host = { alerts: Record<string, object[] | null>; issues: Issue[] };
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
const set = (alerts: Host['alerts']) => change((h) => { h.alerts = { 'code-scanning': [], 'secret-scanning': [], ...alerts }; });
// One alert read with the trigger alerts off, as it is by default; returns its log.
const poll = () => {
  const cfg = loader('o/r', undefined), lines: string[] = [], { log } = console;
  console.log = (l) => lines.push(String(l));
  try { pollAlerts('o/r', () => root, 'main', [], () => [], cfg, pollOf(cfg)); } finally { console.log = log; }
  return lines.join('\n');
};
// The state of each issue with the Dependabot, code scanning and secret scanning alerts its body links.
const issues = () => host().issues.map((i) => [i.number, i.state, [...i.body.matchAll(/security\/[a-z-]+\/(\d+)/g)].map((m) => Number(m[1]))] as const);
const closeDaysAgo = (n: number, days: number) => change((h) => Object.assign(h.issues[n - 1]!, { state: 'CLOSED', closedAt: new Date(Date.now() - days * 86_400_000).toISOString() }));
beforeEach(() => {
  writeFileSync(hostFile, JSON.stringify({ alerts: {}, issues: [] }));
  writeFileSync(alertsFile, '{}');
});

test('owner issues: the alerts of one package and manifest share one, which names the package and each severity and patched version; code scanning and secret scanning alerts get one each', () => {
  set({ dependabot: [lodash(1, '4.17.21', 'high'), lodash(2), { ...lodash(3), manifest: 'package.json' }], 'code-scanning': [{ number: 4, severity: 'high' }, { number: 5, severity: 'high' }], 'secret-scanning': [{ number: 6 }, { number: 7 }] });
  poll();
  assert.deepEqual(issues().map(([, , alerts]) => String(alerts)).toSorted((a, b) => a.localeCompare(b)), ['1,2', '3', '4', '5', '6', '7']);
  const issue = host().issues.find((i) => i.body.includes('dependabot/1'))!;
  assert.equal(issue.title, 'Security alert: lodash (npm) in web/package.json');
  assert.match(issue.body, /dependabot\/1 \(severity high, patched version `4\.17\.21`\)\n- \S+dependabot\/2 \(severity medium, no patched version\)/);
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
  entry({ job: 'flow-1', issue: 9 });
  poll();
  assert.deepEqual(issues(), [[1, 'OPEN', [2]]]);
  assert.deepEqual(handled(), { 'o/r dependabot-1-fix': { job: 'flow-1', issue: 9 }, 'o/r dependabot-2-report': { issue: 1 } });
});
