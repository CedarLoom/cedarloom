import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Resolved } from '@cedarloom/config/resolve';
import { parseRecordIssues, recordMatchesGroup } from '@cedarloom/flow/decisions';
import { gitProgram } from '@cedarloom/shared/git';
import type { Risk } from '@cedarloom/shared/ranks';
import type { FlowStart } from '../src/runs/facts.mts';
import { root, gh, status, advanceFlowRun, flowWorktree, localSteps, startFlowRun, appendEvent, readArtifact, readJournal, flowEnded, template, end, skillStep, n, clone, configWith, start, stateOf, drop, poll, starts, jobs, untrusted, inTree, loose } from './flow-runner-env.mts';

test('batch pull request: a batch run\'s pull request closes each issue and holds a row per Done when item of all of them, and a diff past hardFiles opens none', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const risk = ['Alignment: low - as the issue asks.', 'Impact: low - one file.', 'Verification: low - tested.', 'Door: two-way - a revert undoes it.', 'Error detection: low - tests fail.'];
  const batched = async (rows: string, hardFiles: number) => {
    const s = start('shipped', { body: '**Goal:** Build it.\n\n**Done when:**\n- It builds. Check: `true`\n', taskKeys: ['o/r#1', 'o/r#2'], batch: { issues: [{ number: 2, title: 'Second', body: '**Goal:** Build more.\n\n**Done when:**\n- It also builds. Check: `true`\n- It stays built. Check: `true`\n' }], hardFiles } });
    mkdirSync(join(s.clone, '.github'), { recursive: true });
    writeFileSync(join(s.clone, '.github', 'pull_request_template.md'), '## Summary\n\n## Merge risk\n');
    gh({ origin: join(root, `origin-${n}`), branch: s.branch, checks: [] });
    const runId = startFlowRun(s);
    await advanceFlowRun(runId);
    await poll();
    const tree = flowWorktree(runId);
    for (const f of ['a', 'b']) writeFileSync(join(tree, f), f);
    git(tree, 'add', 'a', 'b');
    git(tree, 'commit', '-q', '-m', 'feat: build both');
    mkdirSync(join(tree, '.cedarloom'), { recursive: true });
    writeFileSync(join(tree, '.cedarloom', 'pull-request.json'), JSON.stringify({ title: 'feat: build both', fields: { Summary: 'Builds both.', 'Done when': rows, 'Merge risk': risk.join('\n') } }));
    status(jobs().find((j) => j.flow!.run === runId && j.flow!.step === 'build')!.job, { status: 'done', result: { summary: 'built', reason: null } });
    await poll();
    return advanceFlowRun(runId);
  };
  const three = '- It builds: met.\n- It also builds: met.\n- It stays built: met.';
  const opened = await batched(three, 100);
  assert.deepEqual([opened.status, opened.pr], ['open', 7]);
  assert.match(readFileSync(join(root, 'pr-body.md'), 'utf8'), /^Closes o\/r#1\nCloses o\/r#2\n\n/);
  assert.equal(opened.batch!.issues.join(), '2');
  // One row short of the three items is refused; a diff of 2 files past hardFiles 1 opens no pull request.
  const short = await batched('- It builds: met.\n- It also builds: met.', 100);
  assert.match(short.steps.findLast((x) => x.textRefused)!.reason!, /fail the template check: done: 2 rows, the issue has 3 Done when items/);
  drop(short.runId);
  const wide = await batched(three, 1);
  assert.deepEqual([wide.pr, wide.outcome], [null, 'failed']);
  assert.match(wide.steps.at(-1)!.reason!, /changed 2 files, more than flow\.batch\.hardFiles 1/);
});

// The body of a ready issue of a risk class.
const plainBody = (risk: Risk) => `**Goal:** Build it.\n\n**Done when:**\n- It builds. Check: \`true\`\n\n**Risk:** ${risk}\n\n**Size:** S\n`;
// The start of an Implement run of an issue of risk, in a clone whose pull request template has a Summary and a Merge risk section.
const plainStart = (risk: Risk, extra: Partial<FlowStart> = {}) => {
  const s = start('builtin/implement', { risk, body: plainBody(risk), labels: [`cl:risk:${risk}`], ...extra });
  mkdirSync(join(s.clone, '.github'), { recursive: true });
  writeFileSync(join(s.clone, '.github', 'pull_request_template.md'), '## Summary\n\n## Merge risk\n');
  return s;
};
// What a build's worker leaves in tree: a commit of file, and the fields of the run's pull request.
const buildIn = (tree: string, file: string, title: string) => {
  const git = (...args: string[]) => execFileSync(gitProgram()!, ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args]);
  writeFileSync(join(tree, file), `${title}\n`);
  git('add', file);
  git('commit', '-q', '-m', title);
  mkdirSync(join(tree, '.cedarloom'), { recursive: true });
  writeFileSync(join(tree, '.cedarloom', 'pull-request.json'), JSON.stringify({ title, fields: { Summary: 'Builds it.', 'Done when': '- It builds: met, `true` passes.', 'Merge risk': ['Alignment: low - as the issue asks.', 'Impact: low - one file.', 'Verification: low - tested.', 'Door: two-way - a revert undoes it.', 'Error detection: low - tests fail.'].join('\n') } }));
};
test('Implement flow: the build step runs on the build model of the run\'s current risk class, at its start and after the class rose', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), models: { build: { low: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }], medium: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }], high: [{ agent: 'claude', model: 'sonnet', effort: 'high' }], critical: [{ agent: 'claude', model: 'opus', effort: 'high' }] } } }));
  const buildModel = async (risk: Risk, raiseTo?: Risk) => {
    gh({ issue: { labels: [{ name: `cl:risk:${risk}` }] } });
    const s = start('builtin/implement', { risk, labels: [`cl:risk:${risk}`] });
    const runId = startFlowRun(s);
    await advanceFlowRun(runId);
    // A rise before the worker starts, as a build's changed files cause after a step that writes: the step reads the class it holds now.
    if (raiseTo) appendEvent(runId, { event: 'run.escalated', fromRisk: risk, toRisk: raiseTo, reason: 'it changed a sensitive path', changedPaths: [] });
    await poll();
    const [, model] = /--model (\S+)/.exec(starts().at(-1)!) ?? [];
    const effort = /--effort (\S+)/.exec(starts().at(-1)!)?.[1];
    drop(runId);
    return `${model} ${effort}`;
  };
  try {
    assert.deepEqual([await buildModel('medium'), await buildModel('high'), await buildModel('critical'), await buildModel('medium', 'critical')], ['sonnet medium', 'sonnet high', 'opus high', 'opus high']);
  } finally { writeFileSync(config, before); gh({}); }
});

test('batch ready check: a batch of two ready issues passes, and one whose second issue has no Size line ends not ready and names that issue', async (t) => {
  const batched = async (body: string) => {
    const runId = startFlowRun(start('builtin/implement-review', { body: plainBody('medium'), taskKeys: ['o/r#1', 'o/r#2'], batch: { issues: [{ number: 2, title: 'Second', body }], hardFiles: 100 } }));
    t.after(() => drop(runId));
    return advanceFlowRun(runId);
  };
  const both = await batched(plainBody('high'));
  assert.deepEqual([both.steps[0]!.step, both.steps[0]!.transition], ['ready', 'ok']);
  const bad = await batched(plainBody('medium').replace('**Size:** S\n', '').replace(' Check: `true`', ''));
  assert.equal(bad.outcome, 'not-ready');
  assert.equal(bad.reason, 'o/r#2: size: no Size line, not S, M or L; done[0]: no Check: with the command in a code span');
});

test('batch stale work: a ticket done elsewhere leaves its batch, and the others get their ready label back, at the stale check and before the pull request', async () => {
  template('stale-first', 'stale', [{ id: 'stale', kind: 'script', script: 'stale-check', writeAccess: 'read-only', transitions: { ok: 'look', rejected: 'stopped', fail: 'failed' } }, skillStep('look', 'read-only', 'done'), end('done', 'done'), end('stopped', 'stopped'), end('failed', 'failed')]);
  const body = '**Goal:** Build it.\n', ticket = [' n=2', { data: { repository: { issue: { state: 'CLOSED', labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } } } } }];
  for (const id of ['stale-first', 'checks']) {
    const run = loose(id, { taskKeys: ['o/r#1', 'o/r#2'], batch: { issues: [{ number: 2, title: 'Second', body }], hardFiles: 100 } });
    run.forge({ answers: [ticket] });
    const { outcome, pr } = await advanceFlowRun(run.runId, { ended: flowEnded });
    assert.deepEqual([outcome, pr], ['stopped', null], id);
    const sent = readFileSync(join(root, 'gh.log'), 'utf8'), ready = (n: number) => sent.includes(`api -X POST repos/o/r/issues/${n}/labels -f labels[]=cl:ready-for-agent`);
    assert.deepEqual([ready(1), ready(2)], [true, false], sent);
  }
  // A branch on origin, as after a push whose pull request was not opened, holds the work of both: a next run would go on from it.
  const pushed = loose('checks', { taskKeys: ['o/r#1', 'o/r#2'], batch: { issues: [{ number: 2, title: 'Second', body }], hardFiles: 100 } });
  inTree(pushed.tree, 'push', '-q', join(root, `origin-${n}`), `HEAD:refs/heads/${stateOf(pushed.runId).branch}`);
  pushed.forge({ answers: [ticket] });
  assert.equal((await advanceFlowRun(pushed.runId, { ended: flowEnded })).outcome, 'stopped');
  assert.doesNotMatch(readFileSync(join(root, 'gh.log'), 'utf8'), /labels\[\]=cl:ready-for-agent/);
});

// An Implement run of a medium issue whose build, on model, ended with a changed CODEOWNERS file, which is critical.
const builtPlain = async (t: TestContext, model: string) => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), models: { build: { low: [{ agent: 'claude', model, effort: 'medium' }], medium: [{ agent: 'claude', model, effort: 'medium' }], high: [{ agent: 'claude', model, effort: 'high' }], critical: [{ agent: 'claude', model: 'opus', effort: 'high' }] } } }));
  t.after(() => writeFileSync(config, before));
  const s = plainStart('medium', { config: configWith({ decisions: { target: 'repo' } }) });
  gh({ issue: { labels: [{ name: 'cl:risk:medium' }] }, origin: join(root, `origin-${n}`), branch: s.branch, checks: [] });
  const runId = startFlowRun(s);
  t.after(() => { drop(runId); gh({}); });
  await advanceFlowRun(runId);
  await poll();
  const build = jobs().find((j) => j.flow?.run === runId)!;
  assert.deepEqual([build.flow!.step, build.model], ['build', model]);
  buildIn(flowWorktree(runId), 'CODEOWNERS', 'feat: name the owners');
  status(build.job, { status: 'done', result: { summary: 'built', reason: null } });
  await poll();
  return runId;
};

test('Implement flow second build: a build below the critical model whose files raise the run to critical is built once more on that model, on the first build\'s commits, and never a third time', async (t) => {
  const runId = await builtPlain(t, 'sonnet'), tree = flowWorktree(runId);
  await advanceFlowRun(runId);
  await poll();
  const again = jobs().find((j) => j.flow?.run === runId && j.flow.step === 'rebuild')!;
  assert.deepEqual([again.model, again.worktree, readFileSync(join(tree, 'CODEOWNERS'), 'utf8')], ['opus', tree, 'feat: name the owners\n']);
  // The second build changes the sensitive file too: the run goes on to its checks.
  buildIn(tree, 'CODEOWNERS', 'fix: correct the owners');
  status(again.job, { status: 'done', result: { summary: 'corrected', reason: null } });
  await poll();
  const state = await advanceFlowRun(runId);
  assert.deepEqual([state.pr, state.steps.map((s) => s.step)], [7, ['triage', 'refine', 'write', 'build', 'rebuild', 'checks']]);
  // The run's decision record is the second build's.
  assert.match(readFileSync(join(tree, 'docs', 'decisions', '0001-build-it.md'), 'utf8'), /## Decision\n\ncorrected\n/);
});

test('Implement flow second build: a build on the critical model gets none when its files are critical', async (t) => {
  const state = await advanceFlowRun(await builtPlain(t, 'opus'));
  assert.deepEqual([state.risk, state.steps.map((s) => s.step)], ['critical', ['triage', 'refine', 'write', 'build', 'checks']]);
});

test('Implement flow: builtin/implement takes a ready issue with a risk label to its worker, whose fields open the pull request, skips triage and refine, runs no spec, review, fix or recheck step, and ends merged once the poll merged it', async () => {
  const issue = { labels: [{ name: 'cl:risk:high' }] }, s = plainStart('high');
  const origin = join(root, `origin-${n}`);
  gh({ issue, origin, branch: s.branch, checks: [] });
  const runId = startFlowRun(s);
  assert.deepEqual((await advanceFlowRun(runId)).steps.map((x) => [x.step, x.status]), [['triage', 'skipped'], ['refine', 'skipped'], ['write', 'skipped'], ['build', 'running']]);
  await poll();
  // The build worker's brief is the instruction step's: the issue's thread, the step's text and the pull request fields, with no skill.
  const build = jobs().find((j) => j.flow?.run === runId)!;
  const brief = readFileSync(join(root, `brief-${build.job}`), 'utf8');
  for (const part of ['Thread:', 'pull-request.json', 'scripts/gate.mts --risk high']) assert.ok(brief.includes(part), part);
  assert.doesNotMatch(brief, /^Skill: /m);
  buildIn(flowWorktree(runId), 'b.js', 'feat: build it');
  status(build.job, { status: 'done', result: { summary: 'built', reason: null } });
  await poll();
  const opened = await advanceFlowRun(runId);
  assert.deepEqual([opened.status, opened.pr, opened.steps.map((x) => x.step)], ['open', 7, ['triage', 'refine', 'write', 'build', 'checks']]);
  assert.match(readFileSync(join(root, 'gh.log'), 'utf8'), /pr create .*--title feat: build it/);
  // Green checks pass its gate, and the pull request, merged at the head the run pushed, ends it.
  gh({ issue, origin, branch: s.branch, checks: [{ name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }] });
  assert.equal((await advanceFlowRun(runId)).steps.at(-1)!.step, 'merge');
  gh({ issue, origin, branch: s.branch, checks: [], state: 'MERGED' });
  const ended = await advanceFlowRun(runId);
  assert.equal(ended.outcome, 'merged');
  assert.deepEqual(ended.steps.map((x) => x.step), ['triage', 'refine', 'write', 'build', 'checks', 'merge']);
});

test('decision record: with decisions.target repo a critical run and a spec-step run add one numbered file under docs/decisions/, while off and plain medium runs add none', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const withTarget = (target: 'off' | 'repo') => configWith({ decisions: { target } });
  const addedDecisions = (origin: string, branch: string) => git(origin, 'diff', '--name-only', '--diff-filter=A', 'main', branch).split('\n').filter((p) => /^docs\/decisions\/\d{4}-.+\.md$/.test(p));

  // With decisions.target "repo", a critical run adds one numbered file under docs/decisions/ into its pull request.
  const critStart = start('checks', { risk: 'critical', body: '**Goal:** Rotate signing keys safely.\n', config: withTarget('repo') });
  const critOrigin = join(root, `origin-${n}`);
  mkdirSync(join(critOrigin, 'docs', 'decisions'), { recursive: true });
  writeFileSync(join(critOrigin, 'docs', 'decisions', '0003-existing.md'), '# 0003: Existing\n');
  git(critOrigin, 'add', 'docs');
  git(critOrigin, 'commit', '-q', '-m', 'existing adr');
  gh({ origin: critOrigin, branch: critStart.branch, checks: [] });
  const critRun = startFlowRun(critStart);
  const critTree = flowWorktree(critRun);
  git(critTree, 'commit', '-q', '--allow-empty', '-m', 'Critical work');
  assert.equal((await advanceFlowRun(critRun)).pr, 7);
  const critFiles = addedDecisions(critOrigin, critStart.branch);
  assert.equal(critFiles.length, 1);
  assert.match(critFiles[0]!, /^docs\/decisions\/0004-rotate-signing-keys-safely\.md$/);

  // With decisions.target "off", a critical run adds none.
  const offStart = start('checks', { risk: 'critical', body: '**Goal:** Off target.\n', config: withTarget('off') });
  const offOrigin = join(root, `origin-${n}`);
  gh({ origin: offOrigin, branch: offStart.branch, checks: [] });
  const offRun = startFlowRun(offStart);
  git(flowWorktree(offRun), 'commit', '-q', '--allow-empty', '-m', 'Critical off work');
  assert.equal((await advanceFlowRun(offRun)).pr, 7);
  assert.deepEqual(addedDecisions(offOrigin, offStart.branch), []);

  // With decisions.target "repo", a medium run without a spec step or group adds none.
  const plainStart = start('checks', { risk: 'medium', body: '**Goal:** Medium tweak.\n', config: withTarget('repo') });
  const plainOrigin = join(root, `origin-${n}`);
  gh({ origin: plainOrigin, branch: plainStart.branch, checks: [] });
  const plainRun = startFlowRun(plainStart);
  git(flowWorktree(plainRun), 'commit', '-q', '--allow-empty', '-m', 'Medium work');
  assert.equal((await advanceFlowRun(plainRun)).pr, 7);
  assert.deepEqual(addedDecisions(plainOrigin, plainStart.branch), []);

  // With decisions.target "repo", a medium run whose template has a spec step adds one numbered file under docs/decisions/.
  template('spec-shipped', 'spec', [
    { id: 'spec', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'spec', agent: 'claude', model: 'opus', text: 'Write spec.', transitions: { ok: 'build', fail: 'failed' } },
    skillStep('build', 'workspace', 'checks'),
    { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', rejected: 'failed' } },
    end('done', 'escalated'), end('failed', 'failed'),
  ], { medium: { spec: true } });
  const specConfig = withTarget('repo');
  const specStart = start('spec-shipped', { risk: 'medium', body: '**Goal:** Add caching layer.\n', config: specConfig });
  const specOrigin = join(root, `origin-${n}`);
  gh({ origin: specOrigin, branch: specStart.branch, checks: [] });
  const specRun = startFlowRun(specStart);
  await advanceFlowRun(specRun);
  const [specStep] = localSteps(specRun, specConfig, {});
  assert.match(specStep!.brief, /docs\/decisions\/0001-add-caching-layer\.md/);
  specStep!.end({ status: 'done', result: { summary: 'Use bounded LRU cache in memory.', question: null, reason: null } });
  await advanceFlowRun(specRun);
  const [buildStep] = localSteps(specRun, specConfig, {});
  writeFileSync(join(buildStep!.tree, 'src', 'a.js'), 'cached\n');
  git(buildStep!.tree, 'add', 'src/a.js');
  git(buildStep!.tree, 'commit', '-q', '-m', 'Add cache');
  buildStep!.end({ status: 'done', result: { summary: 'Implemented LRU cache.', question: null, reason: null } });
  assert.equal((await advanceFlowRun(specRun)).pr, 7);
  const specFiles = addedDecisions(specOrigin, specStart.branch);
  assert.equal(specFiles.length, 1);
  assert.match(specFiles[0]!, /^docs\/decisions\/0001-add-caching-layer\.md$/);
  const content = git(specOrigin, 'show', `${specStart.branch}:${specFiles[0]}`);
  assert.match(content, /Use bounded LRU cache in memory\./);

  drop(critRun, offRun, plainRun, specRun);
});

test('decision record of an outside tracker\'s issue names it by its reference, holds none of its text and belongs to no issue group of the repository', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  template('outside-shipped', 'build', [
    skillStep('build', 'workspace', 'checks'),
    { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', rejected: 'failed' } },
    end('done', 'escalated'), end('failed', 'failed'),
  ]);
  const config = configWith({ decisions: { target: 'repo' } });
  // A run of PROJ-12 in a repository that holds one record, whose worker changes the tree by work: the run's state after its build step.
  const built = async (work: (tree: string, origin: string) => void) => {
    const outside = start('outside-shipped', { risk: 'critical', issue: 12, tracker: 'PROJ', key: true, taskKeys: ['PROJ#12'], branch: 'cedarloom/proj-12', body: '**Goal:** Contoso lost its invoices.\n\nTheir admin is Jo Doe.\n', config });
    const origin = join(root, `origin-${n}`);
    mkdirSync(join(origin, 'docs', 'decisions'), { recursive: true });
    writeFileSync(join(origin, 'docs', 'decisions', '0003-existing.md'), `# 0003: Existing\n${'\nA settled line.\n'.repeat(20)}`);
    git(origin, 'add', 'docs');
    git(origin, 'commit', '-q', '-m', 'Existing record');
    gh({ origin, branch: outside.branch, checks: [] });
    const runId = startFlowRun(outside);
    await advanceFlowRun(runId);
    const [build] = localSteps(runId, config, {});
    writeFileSync(join(build!.tree, 'src', 'a.js'), 'kept\n');
    git(build!.tree, 'add', 'src/a.js');
    git(build!.tree, 'commit', '-q', '-m', 'Keep invoices');
    work(build!.tree, origin);
    build!.end({ status: 'done', result: { summary: 'Invoices are append-only.', question: null, reason: null } });
    return { runId, brief: build!.brief, origin, state: await advanceFlowRun(runId) };
  };

  // Main gains a record meanwhile, which the worker merges in: the run writes its own beside it.
  const { runId, brief, state } = await built((tree: string, origin: string) => {
    writeFileSync(join(origin, 'docs', 'decisions', '0004-other.md'), '# 0004: Other\n');
    git(origin, 'add', 'docs');
    git(origin, 'commit', '-q', '-m', 'Other record');
    git(tree, 'fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main');
    git(tree, 'merge', '-q', '--no-edit', 'refs/remotes/origin/main');
  });
  assert.match(brief, /the watcher writes it.*Write no file under `docs\/decisions\/`/);
  assert.doesNotMatch(brief, /-proj-12\.md/);
  assert.equal(state.pr, 7);
  assert.equal(git(flowWorktree(runId), 'ls-files', 'docs/decisions'), 'docs/decisions/0003-existing.md\ndocs/decisions/0004-other.md\ndocs/decisions/0005-proj-12.md');
  const content = git(flowWorktree(runId), 'show', 'HEAD:docs/decisions/0005-proj-12.md');
  assert.match(content, /^# 0005: PROJ-12\n\nIssues: PROJ-12\n\n## Context\n\nDecision record for PROJ-12\.\n\n## Decision\n\nInvoices are append-only\.\n/);
  assert.doesNotMatch(content, /Contoso|Jo Doe|#12/);
  const record = JSON.parse(readArtifact(runId, stateOf(runId).artifacts.findLast((a) => a.kind === 'decision-record')!.id).toString('utf8'));
  assert.deepEqual(record.issues, []);
  for (const issues of [record, parseRecordIssues('o/r', content)]) assert.equal(recordMatchesGroup(issues, { issues: [12, 13] }), false);
  drop(runId);

  // A record its worker wrote in any commit, also one it took back, may hold the issue's text: the run fails and pushes nothing.
  const text = 'Contoso lost its invoices.\n';
  const commit = (tree: string, message: string) => { git(tree, 'add', '-A', 'docs'); git(tree, 'commit', '-q', '-m', message); };
  const at = (tree: string, name: string) => join(tree, 'docs', 'decisions', name);
  for (const [name, work] of Object.entries({
    'a new record': (tree: string) => { writeFileSync(at(tree, '0004-invoices.md'), text); commit(tree, 'Add'); },
    'a changed record': (tree: string) => { writeFileSync(at(tree, '0003-existing.md'), text); commit(tree, 'Change'); },
    'a renamed record': (tree: string) => { git(tree, 'mv', 'docs/decisions/0003-existing.md', 'docs/decisions/0003-invoices.md'); writeFileSync(at(tree, '0003-invoices.md'), `${readFileSync(at(tree, '0003-invoices.md'), 'utf8')}${text}`); commit(tree, 'Rename'); },
    'a record taken back': (tree: string) => { writeFileSync(at(tree, '0004-invoices.md'), text); commit(tree, 'Add'); git(tree, 'revert', '--no-edit', 'HEAD'); },
  })) {
    const { runId: id, origin, state: ended } = await built(work);
    assert.deepEqual([ended.outcome, ended.pr, git(origin, 'branch', '--list', 'cedarloom/proj-12')], ['failed', null, ''], name);
    assert.match(stateOf(id).steps.findLast((s) => s.step === 'build')!.reason!, /its decision record was not written: commit [0-9a-f]{12} changes a file under docs\/decisions\/, but/, name);
    drop(id);
  }
});

test('decision record group: issues linked by blocked-by or one cl:plan issue share one record whose first run writes it and whose later run writes none and holds it in its brief', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  template('group-shipped', 'build', [
    skillStep('build', 'workspace', 'checks'),
    { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', rejected: 'failed' } },
    end('done', 'escalated'), end('failed', 'failed'),
  ]);
  const baseCfg = configWith({ decisions: { target: 'repo' } });
  const addedDecisions = (origin: string, branch: string) => git(origin, 'diff', '--name-only', '--diff-filter=A', 'main', branch).split('\n').filter((p) => /^docs\/decisions\/\d{4}-.+\.md$/.test(p));

  // 1) Group linked by blocked-by: issue #12 is blocked by #11.
  const firstStart = start('group-shipped', { issue: 11, taskKeys: ['o/r#11'], branch: 'cedarloom/11-first', body: '**Goal:** Auth token format.\n', config: baseCfg });
  const origin1 = join(root, `origin-${n}`);
  gh({
    origin: origin1,
    branch: firstStart.branch,
    checks: [],
    answers: [
      ['repos/o/r/issues/11/dependencies/blocking', JSON.stringify({ repo: 'o/r', number: 12, state: 'OPEN' })],
      ['repos/o/r/issues/12/dependencies/blocked_by', JSON.stringify({ repo: 'o/r', number: 11, state: 'CLOSED' })],
    ],
  });
  const firstRun = startFlowRun(firstStart);
  await advanceFlowRun(firstRun);
  const [build1] = localSteps(firstRun, baseCfg, {});
  writeFileSync(join(build1!.tree, 'src', 'a.js'), 'token v1\n');
  git(build1!.tree, 'add', 'src/a.js');
  git(build1!.tree, 'commit', '-q', '-m', 'Auth token format');
  build1!.end({ status: 'done', result: { summary: 'Signed Ed25519 bearer tokens.', question: null, reason: null } });
  assert.equal((await advanceFlowRun(firstRun)).pr, 7);
  const firstFiles = addedDecisions(origin1, firstStart.branch);
  assert.equal(firstFiles.length, 1);
  const groupRecordPath = firstFiles[0];
  const groupRecordText = git(origin1, 'show', `${firstStart.branch}:${groupRecordPath}`);
  assert.match(groupRecordText, /Signed Ed25519 bearer tokens\./);

  // Merge first run's decision record onto main, then run the dependent issue #12 on a clone from origin1.
  git(origin1, 'merge', '--ff-only', firstStart.branch);
  const secondStart = start('group-shipped', { clone: firstStart.clone, issue: 12, taskKeys: ['o/r#12'], branch: 'cedarloom/12-second', body: '**Goal:** Verify auth tokens.\n', config: baseCfg });
  gh({
    origin: origin1,
    branch: secondStart.branch,
    checks: [],
    answers: [
      ['repos/o/r/issues/12/dependencies/blocked_by', JSON.stringify({ repo: 'o/r', number: 11, state: 'CLOSED' })],
      ['repos/o/r/issues/11/dependencies/blocking', JSON.stringify({ repo: 'o/r', number: 12, state: 'OPEN' })],
    ],
  });
  const secondRun = startFlowRun(secondStart);
  await advanceFlowRun(secondRun);
  const [build2] = localSteps(secondRun, baseCfg, {});
  assert.ok(build2!.brief.includes(groupRecordPath!), build2!.brief);
  assert.ok(build2!.brief.includes('Signed Ed25519 bearer tokens.'), build2!.brief);
  writeFileSync(join(build2!.tree, 'src', 'a.js'), 'verify v1\n');
  git(build2!.tree, 'add', 'src/a.js');
  git(build2!.tree, 'commit', '-q', '-m', 'Verify tokens');
  build2!.end({ status: 'done', result: { summary: 'Verified Ed25519 tokens.', question: null, reason: null } });
  assert.equal((await advanceFlowRun(secondRun)).pr, 7);
  assert.deepEqual(addedDecisions(origin1, secondStart.branch), []);

  // 2) Group listed in one cl:plan issue (#99 lists #21 and #22): trusted plan author joins the group; untrusted plan is ignored.
  const planAnswers = [
    ['--label cl:plan', JSON.stringify([{ number: 99, title: 'Plan: storage', state: 'OPEN', body: 'Split issues:\n- o/r#21\n- o/r#22\n', url: 'https://github.com/o/r/issues/99', labels: [{ name: 'cl:plan' }], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', closedAt: null }])],
    ['repos/o/r/issues/99', JSON.stringify({ author: 'me', association: 'OWNER', editors: [], body: 'Split issues:\n- o/r#21\n- o/r#22\n', at: '2026-12-01T00:00:00Z', url: 'https://github.com/o/r/issues/99', number: 99, title: 'Plan: storage', state: 'OPEN', labels: [{ name: 'cl:plan' }], repo: 'o/r', pullRequest: false })],
  ];
  const planFirstStart = start('group-shipped', { issue: 21, taskKeys: ['o/r#21'], branch: 'cedarloom/21-plan-a', body: '**Goal:** Storage schema.\n', config: baseCfg });
  const origin2 = join(root, `origin-${n}`);
  gh({ origin: origin2, branch: planFirstStart.branch, checks: [], answers: planAnswers });
  const planFirstRun = startFlowRun(planFirstStart);
  await advanceFlowRun(planFirstRun);
  const [planBuild1] = localSteps(planFirstRun, baseCfg, {});
  writeFileSync(join(planBuild1!.tree, 'src', 'a.js'), 'schema\n');
  git(planBuild1!.tree, 'add', 'src/a.js');
  git(planBuild1!.tree, 'commit', '-q', '-m', 'Storage schema');
  planBuild1!.end({ status: 'done', result: { summary: 'Append-only JSONL storage.', question: null, reason: null } });
  assert.equal((await advanceFlowRun(planFirstRun)).pr, 7);
  const planFiles = addedDecisions(origin2, planFirstStart.branch);
  assert.equal(planFiles.length, 1);

  const planSecondStart = start('group-shipped', { clone: planFirstStart.clone, issue: 22, taskKeys: ['o/r#22'], branch: 'cedarloom/22-plan-b', body: '**Goal:** Storage reader.\n', config: baseCfg });
  gh({ origin: origin2, branch: planSecondStart.branch, checks: [], answers: planAnswers });
  const planSecondRun = startFlowRun(planSecondStart);
  await advanceFlowRun(planSecondRun);
  const [planBuild2] = localSteps(planSecondRun, baseCfg, {});
  assert.ok(planBuild2!.brief.includes(planFiles[0]!), planBuild2!.brief);
  assert.ok(planBuild2!.brief.includes('Append-only JSONL storage.'), planBuild2!.brief);
  writeFileSync(join(planBuild2!.tree, 'src', 'a.js'), 'reader\n');
  git(planBuild2!.tree, 'add', 'src/a.js');
  git(planBuild2!.tree, 'commit', '-q', '-m', 'Storage reader');
  planBuild2!.end({ status: 'done', result: { summary: 'Reads JSONL storage.', question: null, reason: null } });
  assert.equal((await advanceFlowRun(planSecondRun)).pr, 7);
  assert.deepEqual(addedDecisions(origin2, planSecondStart.branch), []);

  drop(firstRun, secondRun, planFirstRun, planSecondRun);
});

test('decision record change asks once: a later run that changes a group decision asks the owner once at the level of autonomy, recorded in its run journal', async () => {
  const git = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  const recordPath = 'docs/decisions/0001-queue-format.md';
  const groupAnswers = [
    ['repos/o/r/issues/32/dependencies/blocked_by', JSON.stringify({ repo: 'o/r', number: 31, state: 'CLOSED' })],
  ];
  const makeGroupRepo = () => {
    const dir = clone(), origin = join(root, `origin-${n}`);
    mkdirSync(join(origin, 'docs', 'decisions'), { recursive: true });
    writeFileSync(join(origin, recordPath), '# 0001: Queue format\n\nIssues: o/r#31, o/r#32\n\n## Decision\n\nUse FIFO queue.\n');
    git(origin, 'add', 'docs');
    git(origin, 'commit', '-q', '-m', 'group decision');
    return { dir, origin };
  };
  const cfgWithQuestions = (questions: Resolved['answers']['questions']) => configWith({ decisions: { target: 'repo' }, answers: { ...configWith().answers, questions } });

  // At autonomy medium, a high run that changes the group decision asks the owner once, recorded in its run journal.
  const { dir: dir1, origin: origin1 } = makeGroupRepo();
  const askCfg = cfgWithQuestions({ low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' });
  const askStart = start('checks', { clone: dir1, issue: 32, taskKeys: ['o/r#32'], branch: 'cedarloom/32-change', risk: 'high', config: askCfg });
  gh({ origin: origin1, branch: askStart.branch, checks: [], answers: groupAnswers });
  const askRun = startFlowRun(askStart);
  const askTree = flowWorktree(askRun);
  writeFileSync(join(askTree, recordPath), '# 0001: Queue format\n\nIssues: o/r#31, o/r#32\n\n## Decision\n\nSwitch to priority queue.\n');
  git(askTree, 'add', recordPath);
  git(askTree, 'commit', '-q', '-m', 'Change group decision');
  // First advance asks once and waits; repeated advances while unanswered ask no second time and push no PR.
  for (let i = 0; i < 3; i++) {
    const st = await advanceFlowRun(askRun);
    assert.equal(st.status, 'open');
    assert.equal(st.pr, null);
  }
  const askedEvents = readJournal(askRun).events.filter((e) => e.event === 'question.asked');
  assert.equal(askedEvents.length, 1);
  assert.equal(askedEvents[0]!.questionId, 'decision-change');
  assert.match(askedEvents[0]!.prompt, /docs\/decisions\/0001-queue-format\.md/);
  // Once the owner approves, the run proceeds to open its PR without asking again.
  appendEvent(askRun, { event: 'question.answered', questionId: 'decision-change', answer: 'Approve decision change', actor: 'owner' });
  const resumed = await advanceFlowRun(askRun);
  assert.equal(resumed.pr, 7);
  assert.equal(readJournal(askRun).events.filter((e) => e.event === 'question.asked').length, 1);

  // At autonomy high (medium does not ask), a medium run that changes the group decision asks nothing.
  const { dir: dir2, origin: origin2 } = makeGroupRepo();
  const noAskCfg = cfgWithQuestions({ low: 'notify', medium: 'notify', high: 'notify', critical: 'ask' });
  const noAskStart = start('checks', { clone: dir2, issue: 32, taskKeys: ['o/r#32'], branch: 'cedarloom/32-medium', risk: 'medium', config: noAskCfg });
  gh({ origin: origin2, branch: noAskStart.branch, checks: [], answers: groupAnswers });
  const noAskRun = startFlowRun(noAskStart);
  const noAskTree = flowWorktree(noAskRun);
  writeFileSync(join(noAskTree, recordPath), '# 0001: Queue format\n\nIssues: o/r#31, o/r#32\n\n## Decision\n\nMedium change.\n');
  git(noAskTree, 'add', recordPath);
  git(noAskTree, 'commit', '-q', '-m', 'Medium decision update');
  assert.equal((await advanceFlowRun(noAskRun)).pr, 7);
  assert.equal(readJournal(noAskRun).events.filter((e) => e.event === 'question.asked').length, 0);

  // Unrecognized or negative answers fail closed (e.g. "B" or "Decline" rejects without opening a PR).
  const { dir: dir3, origin: origin3 } = makeGroupRepo();
  const rejStart = start('checks', { clone: dir3, issue: 32, taskKeys: ['o/r#32'], branch: 'cedarloom/32-reject', risk: 'high', config: askCfg });
  gh({ origin: origin3, branch: rejStart.branch, checks: [], answers: groupAnswers });
  const rejRun = startFlowRun(rejStart);
  const rejTree = flowWorktree(rejRun);
  writeFileSync(join(rejTree, recordPath), '# 0001: Queue format\n\nIssues: o/r#31, o/r#32\n\n## Decision\n\nRejected change.\n');
  git(rejTree, 'add', recordPath);
  git(rejTree, 'commit', '-q', '-m', 'Rejected update');
  assert.equal((await advanceFlowRun(rejRun)).pr, null);
  appendEvent(rejRun, { event: 'question.answered', questionId: 'decision-change', answer: 'B', actor: 'owner' });
  const failed = await advanceFlowRun(rejRun);
  assert.equal(failed.outcome, 'failed');
  assert.equal(failed.pr, null);
  assert.equal(readJournal(rejRun).events.filter((e) => e.event === 'question.asked').length, 1);

  // Once a worker outside a sandbox could write the answer, the change fails the run, unasked and without a pull request.
  const { dir: dir4, origin: origin4 } = makeGroupRepo();
  const looseStart = start('checks', { clone: dir4, issue: 32, taskKeys: ['o/r#32'], branch: 'cedarloom/32-loose', risk: 'high', config: askCfg });
  gh({ origin: origin4, branch: looseStart.branch, checks: [], answers: groupAnswers });
  const looseRun = startFlowRun(looseStart), looseTree = flowWorktree(looseRun);
  writeFileSync(join(looseTree, recordPath), '# 0001: Queue format\n\nIssues: o/r#31, o/r#32\n\n## Decision\n\nLoose change.\n');
  git(looseTree, 'add', recordPath);
  git(looseTree, 'commit', '-q', '-m', 'Loose update');
  const loose = await advanceFlowRun(looseRun, { untrusted });
  assert.deepEqual([loose.outcome, loose.pr, readJournal(looseRun).events.some((e) => e.event === 'question.asked')], ['failed', null, false]);
  assert.match(loose.reason!, /^decision change: worker w/);

  drop(askRun, noAskRun, rejRun);
});
