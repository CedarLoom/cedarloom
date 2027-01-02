import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ready } from '@cedarloom/shared/issue-text';
import { SPEC } from '../../shared/test/spec.mts';
import { cycleOnce, providerForge, watcherState, writeConfig } from './watcher-env.mts';

// o/a's tickets, which the fake gh reads and writes: each write is a second after the one before.
type Ticket = { title: string; body: string; labels: string[]; events: { event: string; label: string; actor: string; at: string }[]; comments: { body: string; at: string }[]; updatedAt: string; createdAt?: string };
type Tickets = { now: number; refuse?: true; issues: Record<string, Ticket> };
const { root, dir } = watcherState('approve-plans-refine');
const file = join(root, 'tickets.json'), fake = join(root, 'tickets.cjs');
writeFileSync(fake, `const { readFileSync, writeFileSync } = require('node:fs');
const s = JSON.parse(readFileSync('${file}', 'utf8')), args = process.argv.slice(2), line = args.join(' '), out = (v) => console.log(JSON.stringify(v));
const n = /(?:issues\\/|issue comment |issue edit )(\\d+)/.exec(line)?.[1], t = s.issues[n], url = 'https://github.com/o/a/issues/' + n;
const write = () => { s.now += 1000; return new Date(s.now).toISOString(); };
const touch = () => { const at = write(); t.updatedAt = at; return at; };
const named = (labels) => labels.map((name) => ({ name }));
const listed = ([k, i]) => ({ number: Number(k), title: i.title, body: i.body, labels: named(i.labels), state: 'OPEN', createdAt: '2026-11-01T00:00:00Z', updatedAt: i.updatedAt });
const label = args[args.indexOf('--label') + 1];
if (line.startsWith('issue list')) out(Object.entries(s.issues).filter(([, i]) => !args.includes('--label') || i.labels.includes(label)).map(listed));
else if (line.startsWith('issue create')) {
  const k = Math.max(...Object.keys(s.issues).map(Number)) + 1;
  s.issues[k] = { title: args[args.indexOf('--title') + 1], body: readFileSync(0, 'utf8'), labels: [label], events: [], comments: [], updatedAt: write() };
  console.log('https://github.com/o/a/issues/' + k);
} else if (!t) process.exit(1);
else if (line.startsWith('issue comment')) t.comments.push({ body: readFileSync(0, 'utf8'), at: touch() });
else if (line.startsWith('issue edit')) { if (args.includes('--title')) t.title = args[args.indexOf('--title') + 1]; t.body = readFileSync(0, 'utf8'); touch(); }
else if (line.includes('/dependencies/')) {}
else if (line.includes('-X POST')) {
  if (s.refuse) process.exit(1);
  const added = args.at(-1).replace('labels[]=', '');
  if (!t.labels.includes(added)) { t.labels.push(added); t.events.push({ event: 'labeled', label: added, actor: 'me', at: touch() }); }
} else if (line.includes('-X DELETE')) { t.labels = t.labels.filter((l) => l !== decodeURIComponent(args.at(-1).split('/labels/')[1])); touch(); }
else if (line.includes('/timeline')) t.events.forEach(out);
else if (line.includes('/events')) { console.log('HTTP/2.0 200 OK\\n'); out(t.events.length); t.events.forEach(out); }
else if (line.includes('/comments')) t.comments.forEach((c) => out({ author: 'me', association: 'OWNER', editors: [], url, ...c }));
else out({ number: Number(n), title: t.title, state: 'OPEN', labels: named(t.labels), repo: 'o/a', pullRequest: false, author: 'me', association: 'OWNER', body: t.body, at: t.createdAt ?? '2026-11-01T00:00:00Z', url });
writeFileSync('${file}', JSON.stringify(s));
`);
const { clone, provider, withOrigin } = providerForge(root, `  *'issue(number: $n)'*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  "issue list -R o/a"* | "issue create -R o/a"* | "issue edit "* | *repos/o/a/issues/* | "issue comment "*) echo "$input" | '${process.execPath}' '${fake}' "$@" ;;`);

const { advanceFlowRuns, flowWorktree, localSteps, openFlowRuns, stopFlowRun } = await import('../src/flow-runner.mts');
const { flowHooks } = await import('../src/runs/ended.mts');
const { defaultConfig, plansOf } = await import('../src/runs/briefs.mts');

const { planWaits, refineAdded, waitingPlan } = await import('../src/approve-plans.mts');
const { notes, trackerOf } = await import('../src/common.mts');
const { chainLinks } = await import('../src/select/chains.mts');
const { recordRead } = await import('../src/runs/ticket.mts');
const { appendEvent, readJournal, reduceRun } = await import('@cedarloom/flow/journal');
const { unsettled } = await import('../src/runs/ended.mts');
const YES = 'cl:plan-accepted', READY = 'cl:ready-for-agent', REFINE = 'cl:refine';
const PART = '## How it will be built\n\nOne file, then its test. Risk: none.\n';
const read = (): Tickets => JSON.parse(readFileSync(file, 'utf8'));
const ticket = (n: number) => read().issues[n]!;
const label = (n: number, name: string) => {
  const s = read(), at = new Date(s.now += 1000).toISOString(), t = s.issues[n]!;
  t.labels.push(name);
  t.events.push({ event: 'labeled', label: name, actor: 'me', at });
  t.updatedAt = at;
  writeFileSync(file, JSON.stringify(s));
};
const setTickets = (labels: Record<number, string[]>) => {
  for (const r of openFlowRuns()) stopFlowRun(r.runId);
  writeFileSync(join(dir, 'plan-asks.json'), '{}');
  writeFileSync(file, JSON.stringify({ now: Date.now(), issues: Object.fromEntries(Object.keys(labels).map((n) => [n, { title: `Issue ${n}`, body: SPEC, labels: [], events: [], comments: [], updatedAt: '' }])) }));
  for (const [n, names] of Object.entries(labels)) for (const name of [READY, ...names]) label(Number(n), name);
};
const configure = (approvePlans: string, triggers = {}, own = {}) => writeConfig({ maxWorkers: 2, session: provider, sandbox: 'none', autonomy: { level: 'full', approvePlans }, repos: { 'o/a': { workMode: 'active', path: clone, ...own } }, flow: { triggers } });
const asked = (n: number) => ticket(n).comments.filter((c) => c.body.includes('autonomy.approvePlans')).length;
const advance = () => advanceFlowRuns({ ...flowHooks, appBot: null }, () => {});
// Ends the one agent step of run runId as a worker that wrote draft would, and gives its brief.
function work(runId: string, draft?: object, n = 2) {
  const [step] = localSteps(runId, defaultConfig({ configs: new Map() }, 'o/a'), { ...flowHooks, appBot: null });
  if (draft) {
    // The watcher's own start records the text the draft is made from.
    const { title, body } = ticket(n);
    recordRead(reduceRun(runId, readJournal(runId).events), 'refine', { title, body });
    mkdirSync(join(step!.tree, '.cedarloom'), { recursive: true });
    writeFileSync(join(step!.tree, '.cedarloom', 'draft.json'), JSON.stringify(draft));
    step!.end({ status: 'done', result: { summary: 'Added how it will be built.', reason: null, question: null } });
  }
  assert.equal(step!.tree.startsWith(flowWorktree(runId)), true);
  return step!.brief;
}

test('words: the part counts apart from the ticket, up to 150', () => {
  const filler = (count: number) => Array(count).fill('word').join(' ');
  const body = (own: number, part: number) => `${SPEC}\n${filler(own)}\n\n## How it will be built\n\n${filler(part)}\n`;
  const over = (own: number, part: number) => ready(body(own, part)).map((p) => p.replace(/\d+ words, /, ''));
  assert.deepEqual([over(150, 150), over(150, 151), over(200, 10)], [[], ['How it will be built: over 150'], ['body: over 200']]);
});

test('refine: a ticket without the part is refined once despite its ready label, then asked for; a split leaves the other parts to plan', () => withOrigin(async () => {
  configure('high');
  setTickets({ 2: ['cl:risk:high'] });
  await cycleOnce(dir);
  assert.deepEqual([openFlowRuns().length, ticket(2).labels.includes(REFINE), asked(2)], [0, true, 0]);
  await cycleOnce(dir);
  const [run] = openFlowRuns();
  assert.equal(run?.template, 'builtin/refine');
  await advance();
  const brief = work(run.runId, { ticket: { body: `${SPEC}\n${PART}`, risk: 'high' }, parts: [{ id: 'web', title: 'Second part', body: SPEC }] });
  assert.match(brief, /end `ticket\.body` with a last part `## How it will be built`/);
  for (let i = 0; i < 3; i++) await advance();
  await cycleOnce(dir);
  await cycleOnce(dir);
  assert.deepEqual([openFlowRuns().length, asked(2), ticket(2).labels.includes(REFINE), ticket(2).labels.includes(READY)], [0, 1, false, true]);
  assert.deepEqual([ticket(3).labels, asked(3)], [['cl:plan'], 0]);
  // The owner's yes starts the build, whose brief names the part.
  label(2, YES);
  await cycleOnce(dir);
  const [build] = openFlowRuns();
  assert.equal(build?.template, 'builtin/implement');
  await advance();
  assert.match(work(build.runId), /`## How it will be built` is the way to build it.*Risk part/);
}));

test('refine: once only, then the text is asked for as it is; with the trigger off or never, no refine label and no brief line', () => withOrigin(async () => {
  configure('high');
  setTickets({ 2: ['cl:risk:high'] });
  await cycleOnce(dir);
  await cycleOnce(dir);
  const [run] = openFlowRuns();
  await advance();
  work(run!.runId, { ticket: { body: SPEC, risk: 'high' } });
  for (let i = 0; i < 3; i++) await advance();
  await cycleOnce(dir);
  await cycleOnce(dir);
  assert.deepEqual([asked(2), ticket(2).labels.includes(REFINE)], [1, false]);

  configure('high', { refine: { enabled: false } });
  setTickets({ 2: ['cl:risk:high'] });
  await cycleOnce(dir);
  assert.deepEqual([asked(2), ticket(2).labels.includes(REFINE)], [1, false]);

  configure('never');
  assert.equal(plansOf(defaultConfig({ configs: new Map() }, 'o/a'), [{ body: PART }]), null);
}));

test('refine label: the watcher records it as its own before it adds it, tries again where either failed, and keeps the record past 90 days', () => {
  configure('high');
  setTickets({ 2: ['cl:risk:high'], 3: ['cl:risk:high'] });
  const cfg = defaultConfig({ configs: new Map() }, 'o/a') as unknown as Parameters<typeof planWaits>[3];
  const waits = (n: number) => planWaits('o/a', trackerOf('o/a').read('o/a', n, true), 'high', cfg, { labels: () => true, counts: () => true, waits: () => false } as unknown as Parameters<typeof planWaits>[4]);
  chmodSync(dir, 0o500);
  try { assert.throws(() => waits(2)); } finally { chmodSync(dir, 0o700); }
  assert.equal(ticket(2).labels.includes(REFINE), false);
  const refuse = (on: boolean) => { const { refuse: _, ...s } = read(); writeFileSync(file, JSON.stringify(on ? { ...s, refuse: true } : s)); };
  refuse(true);
  assert.throws(() => waits(2));
  refuse(false);
  waits(2);
  assert.deepEqual([ticket(2).labels.includes(REFINE), asked(2), refineAdded('o/a', 2)], [true, 0, true]);
  const asks = join(dir, 'plan-asks.json'), all = JSON.parse(readFileSync(asks, 'utf8'));
  for (const a of Object.values<{ at: string }>(all)) a.at = new Date(Date.now() - 91 * 86_400_000).toISOString();
  writeFileSync(asks, JSON.stringify(all));
  waits(3);
  assert.equal(refineAdded('o/a', 2), true);
});

// With whoseWork mine, as its tickets are assigned to nobody: the chain picked the part, so its refine run starts all the same.
test('chain: a part its run filed is refined before its yes, and the chain waits for that run instead of giving the part up', () => withOrigin(async () => {
  configure('high', {}, { whoseWork: 'mine' });
  setTickets({ 2: ['cl:risk:high', 'cl:session'], 3: ['cl:risk:high'] });
  const s = read();
  for (const t of Object.values(s.issues)) t.labels = t.labels.filter((l) => l !== READY);
  // Filed once the chain's step ran.
  s.issues[3]!.createdAt = new Date(Date.now() + 60_000).toISOString();
  writeFileSync(file, JSON.stringify(s));
  const parent = 'flow-1798000000000-c4a10001';
  appendEvent(parent, { event: 'run.started', repo: 'o/a', template: 'builtin/shape', risk: 'high', issue: 2, pr: null, branch: 'shape/2', taskKeys: ['o/a#2'], chainOf: 'builtin/full', next: ['builtin/implement'] });
  appendEvent(parent, { event: 'step.started', step: 'file', kind: 'skill' });
  appendEvent(parent, { event: 'step.ended', step: 'file', outcome: 'ok', transition: 'ok', filed: [3] });
  appendEvent(parent, { event: 'run.ended', outcome: 'done' });
  unsettled(parent, false);
  await cycleOnce(dir);
  assert.deepEqual([ticket(3).labels.includes(REFINE), asked(3)], [true, 0]);
  await cycleOnce(dir);
  const [run] = openFlowRuns();
  assert.deepEqual([run?.template, run?.issue], ['builtin/refine', 3]);
  await cycleOnce(dir);
  await advance();
  work(run!.runId, { ticket: { body: `${SPEC}\n${PART}`, risk: 'high' } }, 3);
  for (let i = 0; i < 3; i++) await advance();
  await cycleOnce(dir);
  assert.equal(asked(3), 1);
  // It is the owner's plan step, once, also after a read of the ready tickets, which do not name it.
  await cycleOnce(dir);
  const steps = () => [...notes.values()].filter((n) => n.hold === 'owner' && n.key.startsWith('o/a#3')).map((n) => n.key);
  const plan = waitingPlan('o/a', trackerOf('o/a').read('o/a', 3, true), defaultConfig({ configs: new Map() }, 'o/a'), chainLinks('o/a').get('o/a#3'));
  assert.deepEqual([steps(), typeof plan === 'string' ? plan : plan.risk], [['o/a#3 plan'], 'high']);
  label(3, YES);
  await cycleOnce(dir);
  assert.deepEqual(steps(), []);
  assert.deepEqual(openFlowRuns().map((r) => [r.issue, r.template, r.parentRunId]), [[3, 'builtin/implement', parent]]);
}));
