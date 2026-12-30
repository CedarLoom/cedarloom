import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { gitAt } from '../../shared/test/git-repo.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { advanceFlowRun, appendEvent, calls, drop, flowEnded, flows, flowWorktree, readJournal, root, start, startFlowRun, stateOf } from './flow-runner-env.mts';
import { bodyOf } from '../src/runs/facts.mts';
import { change, lastComment, lift, prompts, reply, setTicket, startReady, ticket, withFlow, work } from './flow-runner-ticket-env.mts';

const FLOW = 'builtin/implement';
const enough = { risk: 'medium', enough: true, missing: [], reason: 'A local text change.', priority: 2, value: 'Ordinary work.' };
const thin = { risk: 'high', enough: false, missing: ['Which page it means.'], reason: 'It may touch shared text.', priority: 1, value: 'Users read it first.' };
// A run of the ticket as a ready start makes it: the ready label swapped for the session one.
const ready = (labels: string[] = []) => startFlowRun(start(FLOW, { risk: 'high', branch: 'feat/1-x', labels: ['cl:ready-for-agent', ...labels] }));
const hooks = { ended: (state: Parameters<typeof flowEnded>[0]) => flowEnded(state) };
const steps = (runId: string) => stateOf(runId).steps.map((s: { step: string; status: string }) => `${s.step} ${s.status}`);

test('triage step: a ticket with a risk label builds at once at that class, without a model call, and a sensitive file the build changes raises it', async () => {
  // The text's own class counts for nothing: the label is the class.
  setTicket(['cl:session', 'cl:risk:medium'], { body: '**Risk:** critical\n' });
  const runId = startFlowRun(start(FLOW, { risk: 'medium', labels: ['cl:ready-for-agent', 'cl:risk:medium'] }));
  await advanceFlowRun(runId, hooks);
  assert.deepEqual(steps(runId), ['triage skipped', 'refine skipped', 'write skipped', 'build running']);
  assert.deepEqual([stateOf(runId).risk, prompts().length], ['medium', 0]);
  await work(runId, null, 'Built.', () => {
    const tree = flowWorktree(runId), git = gitAt(tree);
    mkdirSync(join(tree, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(tree, '.github', 'workflows', 'ci.yml'), 'on: push\n');
    git('add', '.github');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'ci');
  });
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([stateOf(runId).risk, ticket().labels.filter((l) => l.startsWith('cl:risk'))], ['critical', ['cl:risk:medium']]);
  drop(runId);
});

test("pictures of a ticket: the brief names each one of the body and of a comment, and the worker may read the step's folder", async () => {
  const upload = 'https://github.com/user-attachments/assets/00000000-0000-0000-0000-000000000001', at = '2026-12-02T00:00:00Z';
  setTicket(['cl:session', 'cl:risk:medium'], { body: 'See ![shot](https://pictures.example/a.png).' });
  change({ comments: [{ author: 'me', body: `<img alt="b"\n src="${upload}" />`, at }] });
  const runId = startFlowRun(start(FLOW, { risk: 'medium', labels: ['cl:ready-for-agent', 'cl:risk:medium'] }));
  await advanceFlowRun(runId, hooks);
  const brief = await work(runId, null, 'Built.');
  const listed = brief.split('\n').filter((l) => l.includes(': not loaded: '));
  assert.equal(listed[0], "- `https://pictures.example/a.png`: not loaded: it is no upload on the tracker's own host");
  // The fake gh signs no link.
  assert.ok(listed.length === 2 && listed[1]!.startsWith(`- \`${upload}\`: not loaded: `), listed.join('\n'));
  assert.ok(readFileSync(calls, 'utf8').includes(`--read ${join(`${flowWorktree(runId)}.out`, 'build')}`));
  drop(runId);
});

test('triage step: a ticket without a risk label gets one from a single call, also over a restart, and its run builds at that class', async () => {
  setTicket(['cl:session'], { triage: [enough] });
  const runId = ready();
  assert.equal(stateOf(runId).risk, null);
  // The tracker refuses the label: the answer is kept, and the next advance only sets it.
  change({ refuse: '-X POST repos/o/r/issues/1/labels' });
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([steps(runId), ticket().labels], [['triage running'], ['cl:session']]);
  change({ refuse: undefined });
  await advanceFlowRun(runId, hooks);
  assert.deepEqual(steps(runId), ['triage ok', 'refine skipped', 'write skipped', 'build running']);
  assert.deepEqual([stateOf(runId).risk, ticket().labels, prompts().length], ['medium', ['cl:session', 'cl:risk:medium', 'cl:p2'], 1]);
  assert.match(prompts()[0] ?? '', /Fix the title of the start page\./);
  drop(runId);
});

test('triage step: a build step with a when of a flow of your own also builds at the class the triage gave the ticket', () => withFlow({ triggers: { implement: { flow: 'triage-when' } } }, async () => {
  const shipped = JSON.parse(readFileSync(new URL('../../../plugins/cedarloom/skills/workflow/assets/flows/implement.flow.json', import.meta.url), 'utf8'));
  const built = shipped.steps.map((s: { id: string }) => (s.id === 'build' ? { ...s, when: { labels: { lacks: ['@refine'] } } } : s));
  // A step that writes before the triage and is skipped settles no class.
  built.unshift({ ...built.find((s: { id: string }) => s.id === 'build'), id: 'prep', when: { labels: { has: ['prep'] } }, transitions: { ok: shipped.entry, fail: 'failed' } });
  writeFileSync(join(flows, 'triage-when.flow.json'), JSON.stringify({ ...shipped, id: 'triage-when', entry: 'prep', steps: built }));
  setTicket(['cl:session'], { triage: [enough] });
  const runId = startFlowRun(start('triage-when', { risk: 'high', branch: 'feat/1-x', labels: [] }));
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([steps(runId), stateOf(runId).risk], [['prep skipped', 'triage ok', 'refine skipped', 'write skipped', 'build running'], 'medium']);
  drop(runId);
}));

test('triage step: a ticket too thin to build waits for its owner, and A refines it, writes it back and builds from the new text', async () => {
  setTicket(['cl:session'], { triage: [thin] });
  const runId = ready();
  // The class comes first: where its label fails, no question is asked yet.
  change({ refuse: '-X POST repos/o/r/issues/1/labels' });
  await advanceFlowRun(runId, hooks);
  // The comment fails once: the question is in the journal, so no second call asks the model, and it is posted once.
  change({ refuse: 'issue comment 1' });
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([ticket().comments.length, ticket().labels.includes('cl:needs-human')], [0, false]);
  change({ refuse: undefined });
  await advanceFlowRun(runId, hooks);
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([ticket().labels, ticket().comments.length, prompts().length], [['cl:session', 'cl:risk:high', 'cl:p1', 'cl:needs-human'], 1, 1]);
  assert.match(lastComment(), /Which page it means\./);

  reply('A');
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([steps(runId), ticket().labels], [['triage ok', 'refine running'], ['cl:session', 'cl:risk:high', 'cl:p1', 'cl:refine']]);
  // The account is that of the reply's author, not one the watcher read for itself.
  const answered = readJournal(runId).events.find((e) => e.event === 'question.answered');
  assert.deepEqual(answered?.event === 'question.answered' && answered.account, { host: 'github.com', id: '7', login: 'me' });
  await work(runId, { title: 'Fix the start page title', body: 'The title of /start is wrong.', risk: 'critical' }, 'Named the page.');
  await advanceFlowRun(runId, hooks);
  assert.deepEqual(steps(runId), ['triage ok', 'refine ok', 'write ok', 'build running']);
  const { title, body, labels } = ticket();
  assert.deepEqual([title, body, labels, stateOf(runId).risk], ['Fix the start page title', 'The title of /start is wrong.', ['cl:session', 'cl:p1', 'cl:risk:critical'], 'critical']);
  assert.match(lastComment(), /Named the page\./);
  assert.match(await work(runId, null, 'built'), /The title of \/start is wrong\./);
  drop(runId);
});

test('triage step: B, and the owner lifting the label by hand, build a thin ticket as it is', async () => {
  for (const answer of [() => reply('B'), () => lift('cl:needs-human')]) {
    setTicket(['cl:session'], { triage: [thin] });
    const runId = ready();
    await advanceFlowRun(runId, hooks);
    answer();
    await advanceFlowRun(runId, hooks);
    assert.deepEqual(steps(runId), ['triage ok', 'refine skipped', 'write skipped', 'build running']);
    assert.deepEqual([ticket().labels, stateOf(runId).risk], [['cl:session', 'cl:risk:high', 'cl:p1'], 'high']);
    drop(runId);
  }
});

test('triage step: a large ticket whose triage suggests cl:p3 waits for its owner, who has it made smaller, builds it as it is or drops it', async () => {
  const low = { ...enough, priority: 3, value: 'Nobody waits for it.' }, body = '**Size:** L\n\nFix every title.';
  for (const [answer, after, labels] of [
    ['A', ['triage ok', 'refine running'], ['cl:session', 'cl:risk:medium', 'cl:p3', 'cl:refine']],
    ['B', ['triage ok', 'refine skipped', 'write skipped', 'build running'], ['cl:session', 'cl:risk:medium', 'cl:p3']],
  ] as const) {
    setTicket(['cl:session'], { body, triage: [low] });
    const runId = ready();
    await advanceFlowRun(runId, hooks);
    assert.deepEqual([steps(runId), ticket().labels], [['triage running'], ['cl:session', 'cl:risk:medium', 'cl:p3', 'cl:needs-human']]);
    assert.match(lastComment(), /Nobody waits for it\./);
    reply(answer);
    await advanceFlowRun(runId, hooks);
    assert.deepEqual([steps(runId), ticket().labels, prompts().length], [after, labels, 1]);
    drop(runId);
  }
  setTicket(['cl:session'], { body, triage: [low] });
  const runId = ready();
  await advanceFlowRun(runId, hooks);
  reply('C');
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([stateOf(runId).outcome, ticket().labels], ['escalated', ['cl:risk:medium', 'cl:p3', 'cl:needs-human']]);
});

test('triage step: a priority its owner set stands, and a large ticket with it builds without a question', async () => {
  setTicket(['cl:session', 'cl:p3'], { body: '**Size:** L\n\nFix every title.', triage: [{ ...enough, priority: 3 }] });
  const runId = ready(['cl:p3']);
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([steps(runId).at(-1), ticket().labels, ticket().comments.length], ['build running', ['cl:session', 'cl:p3', 'cl:risk:medium'], 0]);
  drop(runId);
});

test('triage step: at autonomy full a thin ticket is refined without a question', async () => {
  setTicket(['cl:session'], { triage: [thin] });
  const user = join(root, 'config', 'cedarloom', 'cedarloom.json'), kept = readFileSync(user, 'utf8');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(kept), autonomy: { level: 'full' } }));
  try {
    const runId = ready();
    await advanceFlowRun(runId, hooks);
    assert.deepEqual([steps(runId), ticket().labels], [['triage ok', 'refine running'], ['cl:session', 'cl:risk:high', 'cl:p1', 'cl:refine']]);
    drop(runId);
  } finally { writeFileSync(user, kept); }
});

test('triage step: a thin ticket of an outside tracker goes to its owner there with what is missing, and no question', async () => {
  setTicket(['cl:session'], { triage: [thin] });
  const user = join(root, 'config', 'cedarloom', 'cedarloom.json'), kept = readFileSync(user, 'utf8');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(kept), trustedAuthors: ['me'], providers: { issueMap: { 'o/tracker': { issues: 'github', repo: 'o/r' } } } }));
  try {
    const runId = startFlowRun(start(FLOW, { branch: 'feat/1-x', tracker: 'o/tracker', key: false, taskKeys: ['o/tracker#1'], labels: ['cl:ready-for-agent'] }));
    await advanceFlowRun(runId, hooks);
    assert.deepEqual([stateOf(runId).outcome, ticket().labels, ticket().comments.length], ['escalated', ['cl:risk:high', 'cl:p1', 'cl:needs-human'], 1]);
    assert.match(lastComment(), /Which page it means\./);
    assert.doesNotMatch(lastComment(), /^\W*A[.)]/m);
  } finally { writeFileSync(user, kept); }
});

for (const [text, by] of [['body', { editor: 'stranger' }], ['title', { renamer: 'stranger' }]] as const) test(`triage step: a ticket of an outside tracker whose ${text} someone untrusted changed reaches no model and goes to its owner`, async () => {
  setTicket(['cl:session'], { triage: [enough] });
  change(by);
  const user = join(root, 'config', 'cedarloom', 'cedarloom.json'), kept = readFileSync(user, 'utf8');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(kept), trustedAuthors: ['me'], providers: { issueMap: { 'o/tracker': { issues: 'github', repo: 'o/r' } } } }));
  try {
    const runId = startFlowRun(start(FLOW, { branch: 'feat/1-x', tracker: 'o/tracker', key: false, taskKeys: ['o/tracker#1'], labels: ['cl:ready-for-agent'] }));
    await advanceFlowRun(runId, hooks);
    assert.deepEqual([stateOf(runId).outcome, ticket().labels, prompts().length], ['escalated', ['cl:needs-human'], 0]);
    // A risk label would not start it: the start refuses the text too.
    assert.doesNotMatch(lastComment(), /cl:risk:/);
  } finally { writeFileSync(user, kept); }
});

test('triage step: a ticket of the repository itself reaches the model after an edit of an account with write access, and goes to its owner after any other', async () => {
  for (const [editor, asked] of [['me', 1], ['stranger', 0]] as const) {
    setTicket(['cl:session'], { triage: [enough] });
    change({ editor });
    const runId = ready();
    await advanceFlowRun(runId, hooks);
    assert.equal(prompts().length, asked, editor);
    if (asked) drop(runId);
    else assert.deepEqual([stateOf(runId).outcome, ticket().labels], ['escalated', ['cl:needs-human']]);
  }
});

test('triage step: without a usable answer after one retry the ticket goes to its owner without a class', async () => {
  setTicket(['cl:session'], { triage: ['It is medium.', { ...enough, labels: ['cl:risk:medium'] }] });
  const runId = ready();
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([stateOf(runId).outcome, ticket().labels, prompts().length], ['escalated', ['cl:needs-human'], 2]);
  assert.match(lastComment(), /cl:risk:critical/);
});

test('triage step: a class the owner sets while the question is open is the run\'s, not the triage\'s', async () => {
  setTicket(['cl:session'], { triage: [thin] });
  const runId = ready();
  await advanceFlowRun(runId, hooks);
  change({ labels: ['cl:session', 'cl:needs-human', 'cl:risk:high', 'cl:risk:critical'] });
  reply('B');
  await advanceFlowRun(runId, hooks);
  assert.equal(stateOf(runId).risk, 'critical');
  drop(runId);
});

test('refine step: a ticket its owner changed meanwhile is not overwritten and waits for the owner', async () => {
  setTicket(['cl:session', 'cl:refine', 'cl:risk:medium']);
  const runId = startFlowRun(start(FLOW, { risk: 'medium', branch: 'feat/1-x', labels: ['cl:ready-for-agent', 'cl:refine', 'cl:risk:medium'] }));
  await advanceFlowRun(runId, hooks);
  assert.deepEqual(steps(runId), ['triage skipped', 'refine running']);
  await work(runId, { body: 'The draft.' }, 'Drafted.', () => change({ body: 'The owner wrote this.' }));
  await advanceFlowRun(runId, hooks);
  assert.deepEqual([stateOf(runId).outcome, ticket().body, ticket().labels], ['escalated', 'The owner wrote this.', ['cl:risk:medium', 'cl:needs-human']]);
});

test('refine step: the checks of the build read the refined text only where every account that edited the ticket has write access', async () => {
  for (const [editor, body] of [['me', 'The draft.'], ['stranger', 'not a ready spec\n']] as const) {
    setTicket(['cl:session', 'cl:refine', 'cl:risk:medium']);
    const runId = startFlowRun(start(FLOW, { risk: 'medium', branch: 'feat/1-x', labels: ['cl:ready-for-agent', 'cl:refine', 'cl:risk:medium'] }));
    await advanceFlowRun(runId, hooks);
    await work(runId, { body: 'The draft.' }, 'Drafted.', () => change({ editor }));
    await advanceFlowRun(runId, hooks);
    assert.deepEqual([ticket().body, bodyOf(stateOf(runId))], ['The draft.', body], editor);
    drop(runId);
  }
});

test('run of a ready ticket: a class its owner sets before the triage sends it back where flow.select picks another flow for that class', async () => {
  setTicket(['cl:session', 'cl:risk:critical']);
  const user = join(root, 'config', 'cedarloom', 'cedarloom.json'), kept = readFileSync(user, 'utf8');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(kept), flow: { select: [{ when: { risk: ['critical'] }, template: 'builtin/implement-review' }] } }));
  try {
    const runId = ready();
    await advanceFlowRun(runId, hooks);
    assert.deepEqual([stateOf(runId).returned, prompts().length], ['builtin/implement-review builds this critical ticket', 0]);
  } finally { writeFileSync(user, kept); }
});

test('run of a ready ticket: once its triage gave it a class, it goes back to its start where a batch may take it', async () => {
  setTicket(['cl:session'], { triage: [enough] });
  const user = join(root, 'config', 'cedarloom', 'cedarloom.json'), kept = readFileSync(user, 'utf8');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(kept), flow: { batch: { enabled: true } } }));
  try {
    const runId = ready();
    await advanceFlowRun(runId, hooks);
    assert.deepEqual([stateOf(runId).outcome, steps(runId), ticket().labels.toSorted()], ['done', ['triage ok', 'refine skipped', 'write skipped'], ['cl:p2', 'cl:ready-for-agent', 'cl:risk:medium']]);
    // The next start, with the label on, builds.
    change({ labels: ['cl:session', 'cl:risk:medium'] });
    const next = startFlowRun(start(FLOW, { risk: 'medium', branch: 'feat/1-x', labels: ['cl:ready-for-agent', 'cl:risk:medium'] }));
    await advanceFlowRun(next, hooks);
    assert.equal(steps(next).at(-1), 'build running');
    drop(next);
  } finally { writeFileSync(user, kept); }
});

test('ready ticket without a risk label: after its triage the next start runs the flow its class picks', () => withFlow({ default: 'builtin/implement-review', select: [{ when: { risk: ['high'] }, template: 'builtin/shape' }] }, async () => {
  setTicket(['cl:ready-for-agent'], { body: SPEC, triage: [enough] });
  const first = await startReady();
  await advanceFlowRun(first, hooks);
  assert.deepEqual([stateOf(first).template, stateOf(first).returned, ticket().labels.toSorted()], ['builtin/implement', 'builtin/implement-review builds this medium ticket', ['cl:p2', 'cl:ready-for-agent', 'cl:risk:medium']]);
  const next = await startReady();
  assert.deepEqual([stateOf(next).template, stateOf(next).risk, prompts().length], ['builtin/implement-review', 'medium', 1]);
  drop(next);
}));

test('run of a ready ticket: after its triage it builds nothing where its class picks a step of its own or a flow that is not there', async () => {
  for (const [rule, why] of [
    [{ template: FLOW, step: 'build' }, /^builtin\/implement builds this medium ticket from its step build$/],
    [{ template: 'gone' }, /^the flow of this medium ticket cannot be picked: template gone: /],
  ] as const) await withFlow({ select: [{ when: { risk: ['medium'] }, ...rule }] }, async () => {
    setTicket(['cl:session'], { triage: [enough] });
    const runId = ready();
    await advanceFlowRun(runId, hooks);
    assert.match(stateOf(runId).returned ?? '', why);
    assert.deepEqual([stateOf(runId).outcome, steps(runId)], ['done', ['triage ok', 'refine skipped', 'write skipped']]);
  });
});

test('run of a ready ticket: where its risk label is off again after the triage and another flow builds its class, it goes to its owner', async () => {
  const goes = (risk: string, runs: (runId: string) => void) => withFlow({ select: [{ when: { risk: [risk] }, template: 'builtin/implement-review' }] }, async () => {
    setTicket(['cl:session'], { triage: [enough] });
    change({ loses: 'cl:risk:medium' });
    const runId = ready();
    runs(runId);
    await advanceFlowRun(runId, hooks);
    assert.deepEqual([stateOf(runId).outcome, stateOf(runId).risk, steps(runId), ticket().labels.includes('cl:needs-human')], ['failed', risk, ['triage ok', 'refine skipped', 'write skipped'], true]);
  });
  // Off before the run took its class, which then counts as critical.
  await goes('critical', () => {});
  // Off once the run took it, as over a restart of the watcher.
  await goes('medium', (runId) => {
    for (const [step, outcome] of [['triage', 'ok'], ['refine', 'skipped'], ['write', 'skipped']] as const) {
      appendEvent(runId, { event: 'step.started', step, kind: step === 'refine' ? 'skill' : 'script' });
      appendEvent(runId, { event: 'step.ended', step, outcome, transition: 'ok' });
    }
    appendEvent(runId, { event: 'run.classified', risk: 'medium' });
  });
});
