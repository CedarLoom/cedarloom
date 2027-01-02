import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { IssueProvider } from '@cedarloom/contracts/tracker';
import { hosted } from '@cedarloom/providers/registry';
import { runIssue } from '@cedarloom/providers/tracker/issue';
import { type Job, remember } from '../src/common.mts';
import { localSteps, runDraft } from '../src/flow-runner.mts';
import { recordJson } from '../src/runs/facts.mts';
import { withGitlab, type Write } from './fake-gitlab.mts';
import {
  advanceFlowRun,
  appendEvent,
  configWith,
  drop,
  end,
  flowEnded,
  flowWorktree,
  gh,
  jobs,
  poll,
  resolveConfig,
  root,
  skillStep,
  start,
  startFlowRun,
  stateOf,
  status,
  template,
} from './flow-runner-env.mts';

// Its workers run without a sandbox, where a run with an owner gate starts only for a caller that answers the gate itself.
const answered = { approve: () => false };
const DRAFT_FILE = '.cedarloom/draft.json';
// The draft the steps of a run share, as far as these tests read and write it.
type Draft = { ticket: { title: string; body: string }; decisions: string[]; parts: { id: string; title: string; body: string; blockedBy?: string[]; repository?: string }[] };
const writeDraft = (tree: string, value: Partial<Draft>) => {
  mkdirSync(join(tree, '.cedarloom'), { recursive: true });
  writeFileSync(join(tree, DRAFT_FILE), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
};
const readDraft = (tree: string): Draft => JSON.parse(readFileSync(join(tree, DRAFT_FILE), 'utf8'));
const briefOf = (job: Job) => readFileSync(join(root, `brief-${job.job}`), 'utf8');

const readyBody = (goal: string, doneItem: string, size = 'M') => [
  `**Goal:** ${goal}`,
  '',
  '**Why:** Verified by flow draft tests.',
  '',
  '**Done when:**',
  `- ${doneItem}`,
  '',
  '**Risk:** medium (local test fixture)',
  '',
  `**Size:** ${size}`,
  '',
].join('\n');

type LocalStep = ReturnType<typeof localSteps>[number];
type Ending = Parameters<LocalStep['end']>[0];
// An issue provider that fails on every call a test does not replace.
const noCalls = hosted({ repository: 'github', issues: 'github' }, () => { throw new Error('unexpected tracker call'); }).issues;
const installShapeSkills = (t: TestContext) => {
  const skills = join(root, 'skills-shape-draft');
  mkdirSync(join(skills, 'skills', 'research'), { recursive: true });
  mkdirSync(join(skills, 'skills', 'refine'), { recursive: true });
  writeFileSync(join(skills, 'package.json'), '{"name": "skills", "version": "0.0.0"}');
  writeFileSync(join(skills, 'skills', 'research', 'SKILL.md'), '---\nname: research\ndescription: Research.\n---\nResearch.\n');
  writeFileSync(join(skills, 'skills', 'refine', 'SKILL.md'), '---\nname: refine\ndescription: Refine.\n---\nRefine.\n');
  process.env['CEDARLOOM_SKILLS_DIR'] = skills;
  t.after(() => { delete process.env['CEDARLOOM_SKILLS_DIR']; });
};

test('flow draft: step 1 writes fields to the shared draft and step 2 receives them in file and brief and updates them for step 3', async () => {
  template('draft-chain', 'one', [
    skillStep('one', 'read-only', 'two'),
    skillStep('two', 'read-only', 'three'),
    skillStep('three', 'read-only', 'done'),
    end('done', 'done'),
    end('failed', 'failed'),
  ]);
  const runId = startFlowRun(start('draft-chain'));
  const tree = flowWorktree(runId);

  await advanceFlowRun(runId);
  await poll();
  const job1 = jobs().find((j) => j.flow?.run === runId && j.flow.step === 'one')!;
  assert.ok(job1);
  assert.equal(existsSync(join(tree, DRAFT_FILE)), false);
  writeDraft(tree, {
    ticket: { title: 'Add shared draft', body: readyBody('Share draft across steps.', 'Draft persists. Check: `npm test`') },
    decisions: ['Store draft as versioned journal artifacts'],
  });
  status(job1.job, { status: 'done', result: { summary: 'step one drafted', reason: null } });
  await poll();
  assert.equal(stateOf(runId).steps[0]!.transition, 'ok');

  await advanceFlowRun(runId);
  await poll();
  const job2 = jobs().find((j) => j.flow?.run === runId && j.flow.step === 'two')!;
  assert.ok(job2);
  const seenByStep2 = readDraft(tree);
  assert.equal(seenByStep2.ticket.title, 'Add shared draft');
  assert.deepEqual(seenByStep2.decisions, ['Store draft as versioned journal artifacts']);
  assert.ok(briefOf(job2).includes('Store draft as versioned journal artifacts'));
  assert.ok(briefOf(job2).includes('Add shared draft'));

  writeDraft(tree, {
    ...seenByStep2,
    decisions: [...seenByStep2.decisions, 'Keep .cedarloom/draft.json excluded from git'],
  });
  status(job2.job, { status: 'done', result: { summary: 'step two updated', reason: null } });
  await poll();

  await advanceFlowRun(runId);
  await poll();
  const job3 = jobs().find((j) => j.flow?.run === runId && j.flow.step === 'three')!;
  assert.ok(job3);
  assert.deepEqual(readDraft(tree).decisions, [
    'Store draft as versioned journal artifacts',
    'Keep .cedarloom/draft.json excluded from git',
  ]);
  assert.ok(briefOf(job3).includes('Keep .cedarloom/draft.json excluded from git'));
  status(job3.job, { status: 'done', result: { summary: 'step three done', reason: null } });
  await poll();
  assert.equal((await advanceFlowRun(runId)).outcome, 'done');
});

test('flow draft builtin/shape split: parts proposed by split reach ready-check, owner approval and file step, and are filed as linked issues with blocked-by edges', async (t) => {
  installShapeSkills(t);
  gh({});
  const own = resolveConfig({ project: null, repo: 'o/r' }), cfg = { ...own, autonomy: { ...own.autonomy, approvePlans: 'high' as const } };
  // The steps told to write the part the owner accepts with the ticket.
  const planned: string[] = [];
  const runStep = async (runId: string, expectedStep: string, act: (step: LocalStep) => Ending) => {
    await advanceFlowRun(runId);
    const step = localSteps(runId, cfg, {})[0]!;
    assert.equal(step?.step, expectedStep);
    if (step.brief.includes('with a last part `## How it will be built`')) planned.push(step.step);
    const result = act(step);
    step.end(result);
  };

  const runId = startFlowRun(start('builtin/shape', { body: 'Build the whole reporting subsystem (large).\n' }), answered);
  const tree = flowWorktree(runId);

  // Step 1: plan records a decision.
  await runStep(runId, 'plan', () => {
    writeDraft(tree, { decisions: ['Separate storage from UI'] });
    return { status: 'done', result: { summary: 'planned', question: null, reason: null } };
  });

  // Step 2: refine drafts an L ticket without touching the tracker.
  await runStep(runId, 'refine', () => {
    assert.deepEqual(readDraft(tree).decisions, ['Separate storage from UI']);
    writeDraft(tree, {
      decisions: ['Separate storage from UI'],
      ticket: {
        title: 'feat: reporting subsystem',
        body: readyBody('Build reporting storage and dashboard.', 'Storage and UI ship. Check: `npm test`', 'L'),
      },
    });
    return { status: 'done', result: { summary: 'refined L ticket', question: null, reason: null } };
  });

  // Step 3: split reads refine's L ticket and writes two linked parts (part-2 blocked by part-1).
  await runStep(runId, 'split', () => {
    assert.match(readDraft(tree).ticket.body, /\*\*Size:\*\* L/);
    writeDraft(tree, {
      ...readDraft(tree),
      parts: [
        {
          id: 'part-1',
          title: 'feat: reporting storage layer',
          body: readyBody('Add reporting storage.', 'Storage persists rows. Check: `npm test -- storage`', 'M'),
        },
        {
          id: 'part-2',
          title: 'feat: reporting dashboard view',
          body: readyBody('Add reporting dashboard.', 'Dashboard renders rows. Check: `npm test -- dashboard`', 'M'),
          blockedBy: ['part-1'],
        },
      ],
    });
    return { status: 'done', result: { summary: 'split into 2 parts', question: null, reason: null } };
  });

  // Step 4 & 5: ready-check validates both parts in the draft and opens the owner approval gate.
  let state = await advanceFlowRun(runId);
  assert.deepEqual(
    state.steps.slice(-2).map((s) => [s.step, s.status, s.transition]),
    [['ready', 'ok', 'ok'], ['approve', 'running', undefined]],
  );
  assert.doesNotMatch(readFileSync(join(root, 'gh.log'), 'utf8'), /issue (create|edit)/);

  // Owner approves the gate -> file step receives the split parts and files them with blocked-by edge.
  appendEvent(runId, {
    event: 'gate.resolved',
    gateId: 'approve.1',
    decision: 'approved',
    actor: 'owner',
    authenticated: true,
    headSha: state.gates['approve.1']!.headSha,
  });
  const created: { repo: string; num: number; title: string; body: string }[] = [];
  const blockers: { repo: string; num: number; blockerId: string }[] = [];
  await runStep(runId, 'file', (step) => {
    const approvedDraft = readDraft(tree);
    assert.equal(approvedDraft.parts.length, 2);
    assert.deepEqual(approvedDraft.parts[1]!.blockedBy, ['part-1']);
    assert.ok(step.brief.includes('reporting storage layer'));
    assert.ok(step.brief.includes('reporting dashboard view'));
    const partFiles = approvedDraft.parts.map((p) => {
      const file = join(root, `${p.id}.md`);
      writeFileSync(file, `# ${p.title}\n\n${p.body}\n`);
      return file;
    });
    const mockTracker = () => ({
      name: 'github',
      session: 'cl:session',
      claims: null,
      issues: {
        ...noCalls,
        id: (repo: string, num: number) => `id-${repo}-${num}`,
        create: (repo: string, title: string, _labels: string[], body: string) => {
          const num = 100 + created.length + 1;
          created.push({ repo, num, title, body });
          return `https://github.com/${repo}/issues/${num}`;
        },
        addBlocker: (repo: string, num: number, blockerId: string) => { blockers.push({ repo, num, blockerId }); },
      },
    });
    assert.equal(
      runIssue(['split', 'o/r#1', ...partFiles, '--chain', '--json'], {
        provider: mockTracker,
        guardPolicy: { guard: false, passes: () => true, owners: null },
        print: () => {},
      }),
      0,
    );
    return { status: 'done', result: { summary: 'filed parts 101, 102', question: null, filed: [101, 102], reason: null } };
  });
  assert.deepEqual(created.map((c) => [c.num, c.title]), [
    [101, 'feat: reporting storage layer'],
    [102, 'feat: reporting dashboard view'],
  ]);
  assert.deepEqual(blockers, [{ repo: 'o/r', num: 102, blockerId: 'id-o/r-101' }]);

  state = await advanceFlowRun(runId);
  assert.equal(state.outcome, 'done');
  assert.deepEqual(state.steps.at(-1)!.filed, [101, 102]);
  assert.deepEqual(planned, ['refine']);

  // Negative check: an unready split part causes ready-check to reject and end with outcome not-ready.
  const badRunId = startFlowRun(start('builtin/shape', { body: 'Large unready.\n' }), answered);
  const badTree = flowWorktree(badRunId);
  await runStep(badRunId, 'plan', () => ({ status: 'done', result: { summary: 'p', question: null, reason: null } }));
  await runStep(badRunId, 'refine', () => ({ status: 'done', result: { summary: 'r', question: null, reason: null } }));
  await runStep(badRunId, 'split', () => {
    writeDraft(badTree, {
      parts: [
        { id: 'good', title: 'Good part', body: readyBody('Good goal.', 'Passes. Check: `true`', 'S') },
        { id: 'bad', title: 'Bad part', body: 'Missing goal and done when.\n' },
      ],
    });
    return { status: 'done', result: { summary: 'split', question: null, reason: null } };
  });
  const badState = await advanceFlowRun(badRunId);
  assert.equal(badState.steps.find((s) => s.step === 'ready')?.transition, 'rejected');
  assert.equal(badState.outcome, 'not-ready');
});

test('flow draft builtin/shape refine: refine Done when items reach file without an interim tracker write', async (t) => {
  installShapeSkills(t);
  gh({});
  const cfg = resolveConfig({ project: null, repo: 'o/r' });
  const runStep = async (runId: string, expectedStep: string, act: (step: LocalStep) => Ending) => {
    await advanceFlowRun(runId);
    const step = localSteps(runId, cfg, {})[0]!;
    assert.equal(step?.step, expectedStep);
    step.end(act(step));
  };

  const runId = startFlowRun(start('builtin/shape', { body: 'Rough unready note.\n' }), answered);
  const tree = flowWorktree(runId);
  const refinedDoneWhen = 'Widget exports valid CSV. Check: `node --test widget.test.mjs`';

  await runStep(runId, 'plan', () => ({ status: 'done', result: { summary: 'planned', question: null, reason: null } }));
  await runStep(runId, 'refine', () => {
    writeDraft(tree, {
      ticket: { title: 'feat: widget CSV export', body: readyBody('Export widgets to CSV.', refinedDoneWhen, 'M') },
    });
    return { status: 'done', result: { summary: 'refined M ticket', question: null, reason: null } };
  });
  await runStep(runId, 'split', () => ({ status: 'done', result: { summary: 'no split needed', question: null, reason: null } }));

  assert.doesNotMatch(readFileSync(join(root, 'gh.log'), 'utf8'), /issue (create|edit)/);

  let state = await advanceFlowRun(runId);
  assert.equal(state.steps.find((s) => s.step === 'ready')?.transition, 'ok');

  appendEvent(runId, {
    event: 'gate.resolved',
    gateId: 'approve.1',
    decision: 'approved',
    actor: 'owner',
    authenticated: true,
    headSha: state.gates['approve.1']!.headSha,
  });
  const edits: { repo: string; num: number; change: Parameters<IssueProvider['edit']>[2] }[] = [];
  await runStep(runId, 'file', (step) => {
    const draftAtFile = readDraft(tree);
    assert.ok(draftAtFile.ticket.body.includes(refinedDoneWhen));
    assert.ok(step.brief.includes(refinedDoneWhen));
    const editTracker = () => ({
      name: 'github',
      session: 'cl:session',
      claims: null,
      issues: {
        ...noCalls,
        view: () => ({ state: 'OPEN', stateReason: null, title: 'Old', body: 'Rough unready note.', labels: [], milestone: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }),
        edit: (repo: string, num: number, change: Parameters<IssueProvider['edit']>[2]) => { edits.push({ repo, num, change }); },
      },
    });
    assert.equal(
      runIssue(['edit', 'o/r#1', '--title', draftAtFile.ticket.title, '--body', draftAtFile.ticket.body], {
        provider: editTracker,
        guardPolicy: { guard: false, passes: () => true, owners: null },
        print: () => {},
      }),
      0,
    );
    return { status: 'done', result: { summary: 'filed #1', question: null, filed: [1], reason: null } };
  });
  assert.equal(edits.length, 1);
  assert.ok(edits[0]!.change.body!.includes(refinedDoneWhen));

  state = await advanceFlowRun(runId);
  assert.equal(state.outcome, 'done');
});

test('flow draft failure and resume: a failed middle step leaves the draft unchanged and a resumed step continues from it', async () => {
  template('draft-resume', 'first', [
    skillStep('first', 'read-only', 'middle'),
    { id: 'middle', kind: 'skill', writeAccess: 'read-only', skill: 'workflow', agent: 'claude', model: 'opus', transitions: { ok: 'done', fail: 'recover' } },
    skillStep('recover', 'read-only', 'done'),
    end('done', 'done'),
    end('failed', 'failed'),
  ]);
  const cfg = resolveConfig({ project: null, repo: 'o/r' });
  const runId = startFlowRun(start('draft-resume'));
  const tree = flowWorktree(runId);

  // Step 1 commits a valid draft.
  await advanceFlowRun(runId);
  const first = localSteps(runId, cfg, {})[0]!;
  const committed = {
    ticket: { title: 'Original title', body: 'Original body' },
    decisions: ['keep-this-decision'],
  };
  writeDraft(tree, committed);
  first.end({ status: 'done', result: { summary: 'first done', question: null, reason: null } });
  assert.deepEqual(runDraft(stateOf(runId)), committed);

  // Middle step corrupts .cedarloom/draft.json and fails.
  await advanceFlowRun(runId);
  const mid = localSteps(runId, cfg, {})[0]!;
  writeDraft(tree, {
    ticket: { title: 'Broken partial edit', body: 'Should be discarded' },
    decisions: ['discard-me'],
  });
  mid.end({ status: 'failed', result: { summary: null, question: null, reason: 'step crashed mid-way' } });
  assert.deepEqual(runDraft(stateOf(runId)), committed);
  assert.deepEqual(readDraft(tree), committed);

  // Simulate a directory left at .cedarloom/draft.json by a failed step and resume into recover.
  rmSync(join(tree, DRAFT_FILE), { force: true });
  mkdirSync(join(tree, DRAFT_FILE), { recursive: true });
  await advanceFlowRun(runId);
  const recover = localSteps(runId, cfg, {})[0]!;
  assert.equal(recover.step, 'recover');
  assert.deepEqual(readDraft(tree), committed);
  assert.ok(recover.brief.includes('keep-this-decision'));
  assert.doesNotMatch(recover.brief, /discard-me/);

  // Writing an invalid draft (cycle in blockedBy) fails the step and leaves committed draft intact.
  writeDraft(tree, {
    parts: [
      { id: 'a', title: 'Part A', body: 'Body A', blockedBy: ['b'] },
      { id: 'b', title: 'Part B', body: 'Body B', blockedBy: ['a'] },
    ],
  });
  recover.end({ status: 'done', result: { summary: 'bad cycle', question: null, reason: null } });
  const recoverStep = stateOf(runId).steps.find((s) => s.step === 'recover')!;
  assert.equal(recoverStep.transition, 'fail');
  assert.match(recoverStep.reason!, /cycle/);
  assert.deepEqual(runDraft(stateOf(runId)), committed);
  assert.deepEqual(readDraft(tree), committed);
  drop(runId);
});

test('flow draft: a draft that a step which writes the worktree leaves unreadable is not taken, and the step keeps its end', async () => {
  const cfg = resolveConfig({ project: null, repo: 'o/r' });
  const runId = startFlowRun(start('skill-build'));
  const tree = flowWorktree(runId);
  await advanceFlowRun(runId);
  const build = localSteps(runId, cfg, {})[0]!;
  // The shape of the brief, filled in by a worker with no ticket text.
  writeDraft(tree, { ticket: {}, parts: [], decisions: ['passed on by nobody'] } as never);
  build.end({ status: 'done', result: { summary: 'built', question: null, reason: null } });
  const ended = stateOf(runId).steps.find((s) => s.step === 'build')!;
  assert.equal(ended.transition, 'ok');
  assert.match(ended.reason!, /draft\.json.*ticket\.body/);
  assert.equal(runDraft(stateOf(runId)), null);
  assert.equal(existsSync(join(tree, DRAFT_FILE)), false);
  drop(runId);
});

test('flow draft builtin/refine parts: a repeated write files no part twice, and a changed ticket or a run the refine label did not start files none', async (t) => {
  installShapeSkills(t);
  gh({});
  const config = configWith(), idea = { title: 'Reports', body: 'Export reports, and mail them.' };
  // The issues on another host than the repository, where the watcher's own account is in no trustedAuthors.
  remember('o/r', { ...config, providers: { ...config.providers, issues: 'gitlab' } });
  t.after(() => { remember('o/r', config); });
  // A run whose refine step split the idea in three, up to its write step.
  const split = async (branch: string) => {
    const runId = startFlowRun(start('builtin/refine', { branch, body: idea.body, labels: ['cl:refine'] }));
    await advanceFlowRun(runId);
    const step = localSteps(runId, config, {})[0]!;
    recordJson(runId, 'ticket-read-refine.json', 'ticket-read', 'refine', idea);
    writeDraft(flowWorktree(runId), {
      ticket: { title: 'Export reports', body: 'The export.', risk: 'low' },
      parts: [{ id: 'mail', title: 'Mail reports', body: 'The mail.', blockedBy: ['ticket', 'format'] }, { id: 'format', title: 'Format reports', body: 'The format.' }],
    } as Partial<Draft>);
    step.end({ status: 'done', result: { summary: 'split in three', question: null, reason: null } });
    return runId;
  };
  const issue = { title: idea.title, description: idea.body, labels: ['cl:refine'] };

  // Both parts are filed, then a link is refused: the step waits, and the next poll runs it again.
  await withGitlab({ issues: { 1: issue }, refuse: '/issues/2/links' }, async (writes) => {
    const runId = await split('refine/1');
    assert.equal((await advanceFlowRun(runId)).status, 'open');
    assert.equal((await advanceFlowRun(runId)).outcome, 'done');
    const sent = await writes(), to = (path: string) => sent.filter((w) => w.method === 'POST' && w.path === path).map((w) => w.body);
    assert.deepEqual(to('/issues').map((b) => [b['title'], b['labels']]), [['Mail reports', 'cl:plan'], ['Format reports', 'cl:plan']]);
    assert.deepEqual(to('/issues/2/links').map((b) => Number(b['target_issue_iid'])), [1, 3]);
    assert.equal(to('/issues/1/notes').length, 1);
    assert.match(to('/issues/1/notes')[0]!['body']!, /- o\/r#2, blocked by o\/r#1, o\/r#3\n- o\/r#3\n/);
  });

  await withGitlab({ issues: { 1: { ...issue, description: 'Only the export.' } } }, async (writes) => {
    assert.equal((await advanceFlowRun(await split('refine/1'))).outcome, 'escalated');
    assert.deepEqual((await writes()).filter((w) => w.method === 'POST' || w.body['description'] !== undefined), []);
  });

  await withGitlab({ issues: { 1: issue } }, async (writes) => {
    assert.equal((await advanceFlowRun(await split('cedarloom/1-x'))).outcome, 'failed');
    assert.deepEqual(await writes(), []);
  });
});

test('flow draft builtin/refine repositories: the parts land in the repositories the idea names, once each, with line, label and order, and none where a check fails', async (t) => {
  installShapeSkills(t);
  gh({});
  const config = configWith(), named = ['o/r', 'o/web', 'o/app'];
  const idea = { title: 'Add dates', body: 'The API gives dates and its clients show them.\n\n**Repositories:** o/r, o/web, `o/app`' };
  const user = join(root, 'config', 'cedarloom', 'cedarloom.json'), kept = readFileSync(user, 'utf8'), own = JSON.parse(kept);
  writeFileSync(user, JSON.stringify({ ...own, repos: { ...own.repos, 'o/web': { workMode: 'maintain' }, 'o/app': { workMode: 'maintain' } } }));
  for (const repo of named) remember(repo, { ...config, providers: { ...config.providers, repository: 'gitlab', issues: 'gitlab' } });
  t.after(() => {
    writeFileSync(user, kept);
    for (const repo of named) remember(repo, config);
  });
  const split = async () => {
    const runId = startFlowRun(start('builtin/refine', { branch: 'refine/1', body: idea.body, labels: ['cl:refine'] }));
    await advanceFlowRun(runId);
    const step = localSteps(runId, config, {})[0]!;
    recordJson(runId, 'ticket-read-refine.json', 'ticket-read', 'refine', idea);
    writeDraft(flowWorktree(runId), {
      ticket: { title: 'Give dates', body: 'The API.', risk: 'low' },
      parts: [
        { id: 'web', title: 'Show dates on the web', body: 'The web.', blockedBy: ['ticket'], repository: 'o/web' },
        { id: 'app', title: 'Show dates in the app', body: 'The app.', blockedBy: ['ticket', 'web'], repository: 'o/app' },
      ],
    } as Partial<Draft>);
    step.end({ status: 'done', result: { summary: 'split in three', question: null, reason: null } });
    return runId;
  };
  const issues = { 1: { title: idea.title, description: idea.body, labels: ['cl:refine'] } };
  const to = (sent: Write[], method: string, path: string) => sent.filter((w) => w.method === method && w.path === path).map((w) => w.body);

  // Both parts are filed, then a link is refused: the step waits, and the next poll runs it again.
  await withGitlab({ issues, projects: { 'o/web': {}, 'o/app': {} }, refuse: '/issues/1/links' }, async (writes) => {
    const runId = await split();
    assert.equal((await advanceFlowRun(runId)).status, 'open');
    assert.equal((await advanceFlowRun(runId)).outcome, 'done');
    const sent = await writes();
    assert.deepEqual(['o/web', 'o/app'].map((repo) => to(sent, 'POST', `${repo}/issues`).map((b) => [b['title'], b['labels'], b['description']!.split('\n').slice(0, 3)])), [
      [['Show dates on the web', 'cl:plan', ['The web.', '', '**Part of:** o/r#1']]],
      [['Show dates in the app', 'cl:plan', ['The app.', '', '**Part of:** o/r#1']]],
    ]);
    // o/r is project 1, o/web 2.
    assert.deepEqual(['o/web', 'o/app'].map((repo) => to(sent, 'POST', `${repo}/issues/1/links`).map((b) => `${b['target_project_id']}:${b['target_issue_iid']}`)), [['1:1'], ['1:1', '2:1']]);
    assert.deepEqual(to(sent, 'POST', '/issues'), []);
    assert.match(to(sent, 'POST', '/issues/1/notes')[0]!['body']!, /- o\/web#1, blocked by o\/r#1\n- o\/app#1, blocked by o\/r#1, o\/web#1\n/);
  });

  // A tracker without blockers, whose comment fails once: the line that stands for them is written once.
  await withGitlab({ issues, projects: { 'o/web': {}, 'o/app': {} }, noLinks: true, refuse: '/issues/1/notes' }, async (writes) => {
    const runId = await split();
    assert.equal((await advanceFlowRun(runId)).status, 'open');
    assert.equal((await advanceFlowRun(runId)).outcome, 'done');
    const sent = await writes();
    assert.deepEqual(['o/web', 'o/app'].map((repo) => to(sent, 'PUT', `${repo}/issues/1`).map((b) => b['description']!.split('\n')[0])), [['**Starts after:** o/r#1 closed'], ['**Starts after:** o/r#1 closed, o/web#1 closed']]);
  });

  await withGitlab({ issues, projects: { 'o/web': { visibility: 'public' }, 'o/app': {} } }, async (writes) => {
    const ended = await advanceFlowRun(await split());
    assert.equal(ended.outcome, 'escalated');
    flowEnded(ended);
    const sent = await writes();
    assert.deepEqual(sent.filter((w) => w.body['description'] !== undefined), []);
    assert.match(to(sent, 'POST', '/issues/1/notes')[0]!['body']!, /no part was filed:\n> \n> ```text\n> the repositories are not all public or all private: o\/r is private, o\/web is public, o\/app is private\n> ```/);
  });
});
