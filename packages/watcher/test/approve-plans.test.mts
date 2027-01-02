import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { SPEC } from '../../shared/test/spec.mts';
import { cycleOnce, providerForge, watcherState, writeConfig } from './watcher-env.mts';

// o/a's ready tickets, which the fake gh reads and writes: each write is a second after the one before. by: who added the last label.
// editAtClaim: a claim edits this ticket's text, as its owner may just before the build starts. blocked: the ticket that open #2 blocks.
type Ticket = { title: string; body: string; labels: string[]; events: { event: string; label: string; actor: string; at: string }[]; comments: { body: string; at: string }[]; updatedAt: string };
type Tickets = { now: number; issues: Record<string, Ticket>; editAtClaim?: number; blocked?: number };
const { root, dir } = watcherState('approve-plans');
const file = join(root, 'tickets.json'), fake = join(root, 'tickets.cjs');
writeFileSync(fake, `const { readFileSync, writeFileSync } = require('node:fs');
const s = JSON.parse(readFileSync('${file}', 'utf8')), args = process.argv.slice(2), line = args.join(' '), out = (v) => console.log(JSON.stringify(v));
const n = /(?:issues\\/|issue comment )(\\d+)/.exec(line)?.[1], t = s.issues[n], url = 'https://github.com/o/a/issues/' + n;
const write = () => { s.now += 1000; const at = new Date(s.now).toISOString(); t.updatedAt = at; return at; };
const named = (labels) => labels.map((name) => ({ name }));
if (line.startsWith('issue list')) out(Object.entries(s.issues).filter(([, i]) => i.labels.includes('cl:ready-for-agent')).map(([k, i]) => ({ number: Number(k), title: i.title, body: i.body, labels: named(i.labels), createdAt: '2026-11-01T00:00:00Z', updatedAt: i.updatedAt })));
else if (!t) process.exit(1);
else if (line.startsWith('issue comment')) t.comments.push({ body: readFileSync(0, 'utf8'), at: write() });
else if (line.includes('/dependencies/')) { if (s.blocked === Number(n)) { console.log('HTTP/2.0 200 OK\\n\\n1'); out({ number: 2, state: 'OPEN', repo: 'o/a' }); } }
else if (line.includes('-X POST')) {
  const label = args.at(-1).replace('labels[]=', '');
  if (!t.labels.includes(label)) { t.labels.push(label); t.events.push({ event: 'labeled', label, actor: 'me', at: write() }); }
  if (label === 'cl:session' && s.editAtClaim) { s.issues[s.editAtClaim].body += '\\nAlso this.'; delete s.editAtClaim; }
} else if (line.includes('-X DELETE')) { t.labels = t.labels.filter((l) => l !== decodeURIComponent(args.at(-1).split('/labels/')[1])); write(); }
else if (line.includes('/timeline')) t.events.forEach(out);
else if (line.includes('/events')) { console.log('HTTP/2.0 200 OK\\n'); out(t.events.length); t.events.forEach(out); }
else if (line.includes('/comments')) t.comments.forEach((c) => out({ author: 'me', association: 'OWNER', editors: [], url, ...c }));
else out({ number: Number(n), title: t.title, state: 'OPEN', labels: named(t.labels), repo: 'o/a', pullRequest: false, author: 'me', association: 'OWNER', body: t.body, at: '2026-11-01T00:00:00Z', url });
writeFileSync('${file}', JSON.stringify(s));
`);
const { clone, provider, bin, withOrigin } = providerForge(root, `  *'issue(number: $n)'*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  "issue list -R o/a --label cl:ready-for-agent "* | *repos/o/a/issues/* | "issue comment "*) echo "$input" | '${process.execPath}' '${fake}' "$@" ;;
  "issue list -R o/a"*) echo '[]' ;;
  *collaborators/stranger/permission*) echo '{"permission":"read"}' ;;`);
writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncat > /dev/null\necho '${JSON.stringify({ result: JSON.stringify([{ ticket: 2, risk: 'high', enough: true, missing: [], reason: 'Shared code.', priority: 2, value: 'Ordinary work.' }]) })}'\n`, { mode: 0o755 });

const { advanceFlowRuns, openFlowRuns, stopFlowRun } = await import('../src/flow-runner.mts');
const { flowHooks } = await import('../src/runs/ended.mts');
const { readJournal, reduceRun } = await import('@cedarloom/flow/journal');
const { awaitsYes, pick } = await import('../src/ready.mts');
const { labelsOf } = await import('../src/common.mts');
const { bindAnswer, textHash } = await import('../src/approve-plans.mts');

const YES = 'cl:plan-accepted', READY = 'cl:ready-for-agent';
const read = (): Tickets => JSON.parse(readFileSync(file, 'utf8'));
const save = (s: Tickets) => writeFileSync(file, JSON.stringify(s));
const ticket = (n: number) => read().issues[n]!;
// A person's act on ticket n.
const act = (n: number, fn: (t: Ticket, at: string) => void) => {
  const s = read(), at = new Date(s.now += 1000).toISOString();
  fn(s.issues[n]!, at);
  s.issues[n]!.updatedAt = at;
  save(s);
};
const label = (n: number, name: string, actor = 'me') => act(n, (t, at) => { t.labels.push(name); t.events.push({ event: 'labeled', label: name, actor, at }); });
const edit = (n: number) => act(n, (t) => { t.body += '\nMore.'; });
const setTickets = (labels: Record<number, string[]>, over: Partial<Tickets> = {}) => {
  save({ now: Date.now(), issues: Object.fromEntries(Object.keys(labels).map((n) => [n, { title: `Issue ${n}`, body: SPEC, labels: [], events: [], comments: [], updatedAt: '' }])), ...over });
  for (const [n, names] of Object.entries(labels)) for (const name of [READY, ...names]) label(Number(n), name);
};
// The trigger refine is off, so each ticket is asked for with the text it has (approve-plans-refine.test.mts covers it on).
const configure = (approvePlans: string, flow = {}, maxWorkers = 2) => writeConfig({ maxWorkers, session: provider, sandbox: 'none', autonomy: { level: 'full', approvePlans }, repos: { 'o/a': { workMode: 'active', path: clone } }, flow: { ...flow, triggers: { refine: { enabled: false } } } });
// A poll, then the runs' advance, which the watcher's loop does on its own.
const run = async () => {
  const polled = await cycleOnce(dir);
  await advanceFlowRuns({ ...flowHooks, appBot: null }, () => {});
  return polled;
};
const asked = (n: number) => ticket(n).comments.filter((c) => c.body.includes('autonomy.approvePlans')).length;
const accepted = (n: number) => ticket(n).labels.includes(YES);

beforeEach(() => {
  for (const r of openFlowRuns()) stopFlowRun(r.runId);
  writeFileSync(join(dir, 'plan-asks.json'), '{}');
});

test('hold: a ticket of the class waits for the yes, asked for once, listed for cedarloom todo, and takes no room from the next one', () => withOrigin(async () => {
  configure('high', {}, 1);
  setTickets({ 2: ['cl:risk:high'], 4: ['cl:risk:low'] });
  const { started, lines } = await run();
  assert.deepEqual([started, openFlowRuns().map((r) => r.issue), asked(2), asked(4)], [[4], [4], 1, 0]);
  assert.ok(lines.includes('o/a#2: not picked: it waits for your yes to its text (cl:plan-accepted)'), lines.join('\n'));
  assert.ok(lines.some((l) => l.startsWith('o/a#2 plan: waits for you at https://github.com/o/a/issues/2: accept its text')), lines.join('\n'));
  for (const r of openFlowRuns()) stopFlowRun(r.runId);
  await run();
  await run();
  assert.equal(asked(2), 1);
}));

test('hold: a waiting ticket put on hold is no step of the owner, and is one again once released', () => withOrigin(async () => {
  configure('high');
  setTickets({ 2: ['cl:risk:high'] });
  await run();
  act(2, (t) => { t.labels.push('cl:deferred'); });
  const { lines } = await run();
  assert.ok(lines.includes('o/a#2 plan: it waits for you no more'), lines.join('\n'));
  act(2, (t) => { t.labels = t.labels.filter((l) => l !== 'cl:deferred'); });
  const released = (await run()).lines;
  assert.deepEqual([released.some((l) => l.startsWith('o/a#2 plan: waits for you at')), asked(2)], [true, 1]);
  // Released while another ticket's run takes the only room.
  act(2, (t) => { t.labels.push('cl:deferred'); });
  configure('high', {}, 1);
  const s = read();
  s.issues[4] = { ...s.issues[2]!, title: 'Issue 4', labels: [], events: [], comments: [] };
  save(s);
  for (const name of [READY, 'cl:risk:low']) label(4, name);
  assert.deepEqual((await run()).started, [4]);
  act(2, (t) => { t.labels = t.labels.filter((l) => l !== 'cl:deferred'); });
  const full = await run();
  assert.deepEqual([full.started, full.lines.some((l) => l.startsWith('o/a#2 plan: waits for you at')), asked(2)], [[], true, 1], full.lines.join('\n'));
}));

test('hold: the yes comes after the blockers and before the room, for a queued and a stacked ticket too', () => {
  const issue = { labels: [], labeler: 'me', blockers: [], files: [], body: SPEC };
  const { picked, skipped } = pick([
    { ...issue, number: 1, queued: 0 }, { ...issue, number: 2, stacked: true }, { ...issue, number: 3, blockers: [{ ref: '#9', dropped: null }] }, { ...issue, number: 4 }, { ...issue, number: 5 },
  ], { trusted: () => true, room: 1, waits: 'room', now: 0, pull: () => 'open', ticket: () => null, labels: labelsOf('o/a'), unaccepted: (n) => n < 5 });
  const why = awaitsYes(YES);
  assert.deepEqual([picked, skipped.map((s) => [s.number, s.reason, s.unaccepted])], [[5], [[1, why, true], [2, why, true], [3, 'blocked by #9', undefined], [4, why, true]]]);
});

test('hold: a blocked ticket is not asked for yet', () => withOrigin(async () => {
  configure('high');
  setTickets({ 2: ['cl:risk:low'], 4: ['cl:risk:high'] }, { blocked: 4 });
  assert.deepEqual([(await run()).started, asked(4)], [[2], 0]);
}));

test('yes: the label counts only from an account whose labels count, added after the watcher asked', () => withOrigin(async () => {
  configure('high');
  setTickets({ 2: ['cl:risk:high', YES] });
  assert.deepEqual([(await run()).started, accepted(2), asked(2)], [[], false, 1]);
  label(2, YES, 'stranger');
  assert.deepEqual([(await run()).started, accepted(2), asked(2)], [[], false, 1]);
  label(2, YES);
  assert.deepEqual([(await run()).started, accepted(2), asked(2)], [[2], true, 1]);
}));

test('edit: another text takes the label off and is asked for again, at a read and at the first build step, which gives the ticket back', () => withOrigin(async () => {
  configure('high');
  setTickets({ 2: ['cl:risk:high'] });
  await run();
  label(2, YES);
  edit(2);
  assert.deepEqual([(await run()).started, accepted(2), asked(2)], [[], false, 2]);
  label(2, YES);
  save({ ...read(), editAtClaim: 2 });
  const { started } = await run();
  await run();
  assert.deepEqual([started, openFlowRuns().length, accepted(2), asked(2), ticket(2).labels.includes(READY), ticket(2).labels.includes('cl:session')], [[2], 0, false, 3, true, false]);
  label(2, YES);
  assert.deepEqual([(await run()).started, asked(2)], [[2], 3]);
}));

test('edit: an approval of a text that was edited and asked for again before its label came on starts nothing', () => withOrigin(async () => {
  configure('high');
  setTickets({ 2: ['cl:risk:high'] });
  await run();
  bindAnswer('o/a', 2, textHash(ticket(2)));
  edit(2);
  await run();
  label(2, YES);
  assert.deepEqual([(await run()).started, accepted(2), asked(2)], [[], false, 2]);
  label(2, YES);
  assert.deepEqual((await run()).started, [2]);
}));

test('triage: a ticket without a class is triaged first, then given back and asked for', () => withOrigin(async () => {
  configure('high');
  setTickets({ 2: [] });
  assert.deepEqual([(await run()).started, asked(2)], [[2], 0]);
  await run();
  await run();
  assert.deepEqual([openFlowRuns().length, asked(2), ticket(2).labels.toSorted()], [0, 1, ['cl:p2', READY, 'cl:risk:high']]);
  label(2, YES);
  assert.deepEqual((await run()).started, [2]);
}));

test('batch: only accepted tickets join one, and one whose text changed before the build gives all of them back', () => withOrigin(async () => {
  configure('high', { batch: { enabled: true, flow: 'builtin/implement-review' } });
  setTickets({ 2: ['cl:risk:high', 'cl:batch:x'], 4: ['cl:risk:high', 'cl:batch:x'] });
  await run();
  label(2, YES);
  await run();
  assert.deepEqual(openFlowRuns().map((r) => [r.issue, r.batch]), [[2, null]]);
  stopFlowRun(openFlowRuns()[0]!.runId);
  setTickets({ 2: ['cl:risk:high', 'cl:batch:x'], 4: ['cl:risk:high', 'cl:batch:x'] });
  await run();
  label(2, YES);
  label(4, YES);
  save({ ...read(), editAtClaim: 4 });
  await run();
  assert.deepEqual(openFlowRuns().map((r) => r.batch?.issues), [[4]]);
  await run();
  const batch = [2, 4].map((n) => [ticket(n).labels.includes(READY), ticket(n).labels.includes('cl:session')]);
  assert.deepEqual([batch, [accepted(2), accepted(4)], [asked(2), asked(4)]], [[[true, false], [true, false]], [true, false], [0, 1]]);
}));

test('retry: the same text needs no second yes', () => withOrigin(async () => {
  configure('high');
  setTickets({ 2: ['cl:risk:high'] });
  await run();
  label(2, YES);
  await run();
  const { runId } = openFlowRuns()[0]!;
  stopFlowRun(runId);
  assert.equal(reduceRun(runId, readJournal(runId).events).returned, null);
  act(2, (t) => { t.labels = ['cl:risk:high', YES]; });
  label(2, READY);
  assert.deepEqual([(await run()).started, asked(2)], [[2], 1]);
}));
