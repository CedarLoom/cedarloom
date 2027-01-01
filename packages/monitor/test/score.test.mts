import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { scorerOf } from '../src/scorer-file.mts';
import type { Judge } from '@cedarloom/watcher/judges';
import { condense, score, scoreReport } from '../src/score.mts';
import { grade as procedureCompliance } from '../src/scorers/procedure-compliance.mts';
import { grade as testsRun } from '../src/scorers/tests-run.mts';
import { SCRIPT_SCORERS, scoreIdOf } from '../src/scorers/scripts.mts';
import { type Candidate, judgeOf, judges } from '@cedarloom/watcher/judges';

const FIXTURES = fileURLToPath(new URL('fixtures/score', import.meta.url));
const SCORE = fileURLToPath(new URL('../src/score.mts', import.meta.url));
const SINCE = '2026-01-01T00:00:00.000Z';
const now = () => new Date('2026-12-12T10:00:00.000Z');
const ended = (job: string, sessions: string[], more: object = {}) => ({ at: '2026-12-11T09:00:00.000Z', repo: 'acme/app', issue: 7, pr: 8, event: 'ended', job, kind: 'build', start: '2026-12-11T08:00:00.000Z', exitAt: null, outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'opus', effort: 'high', tokens: 'unreadable', sessions, calls: null, ...more });
const CLAUDE: Candidate = { agent: 'claude', model: 'sonnet', effort: 'medium' };
const CODEX: Candidate = { agent: 'codex', model: 'gpt-y', effort: 'medium' };

// A machine with the user config, the watcher's task events and the fixture transcripts as Claude Code's config folder.
function machine(config: object, events: object[]) {
  const root = mkdtempSync(join(tmpdir(), 'score-'));
  const env = { PATH: process.env['PATH'], HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), CLAUDE_CONFIG_DIR: FIXTURES };
  for (const [file, text] of [[join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify(config)], [join(root, 'state', 'cedarloom', 'watcher', 'tasks.jsonl'), events.map((e) => `\n${JSON.stringify(e)}`).join('')]] as [string, string][]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  write(join(root, 'config', 'cedarloom', 'scorers', 'short', 'scorer.md'), scorer('short', ['concise', 'bloated']));
  return { env, scores: join(root, 'state', 'cedarloom', 'scores.jsonl') };
}

const write = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const scorer = (name: string, labels: string[]) => `---\nschemaVersion: 1\nname: ${name}\ndescription: "Judges ${name}."\nscopeMode: task\nlabels:\n${labels.map((l, i) => `  - value: ${l}\n    score: ${i ? 0 : 1}\n`).join('')}passingScore: 0.5\n---\nGrade it.\n`;
// A clone of repo with project files.
function clone(repo: string, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'score-clone-'));
  initRepo(root)('remote', 'add', 'origin', `https://github.com/${repo}.git`);
  for (const [path, text] of Object.entries(files)) write(join(root, path), text);
  return root;
}
// A fake judge that answers the first label of the prompt.
const first: Judge = (_c, prompt) => ({ text: `{"label": "${/^- (\S+) \(score/m.exec(prompt)![1]}", "reason": "First."}`, tokens: null });
const graded = (rows: { job: string | null; scorer: string; label: string }[]) => rows.map((r) => [r.job, r.scorer, r.label]);

function scoringProcess(env: NodeJS.ProcessEnv, judge: () => unknown) {
  return spawnSync(process.execPath, ['--input-type=module', '--eval', `
import { score } from ${JSON.stringify(new URL('../src/score.mts', import.meta.url).href)};
try {
  score({ since: ${JSON.stringify(SINCE)}, judge: ${String(judge)} });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
`], { env, encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
}

const lockMachine = () => machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['short'] } }, [ended('job-a', ['s-clean'])]);
const lockAnswer = () => ({ text: '{"label":"concise"}', tokens: null });

test('scoring lock excludes a second process until the first has written its rows', () => {
  const m = lockMachine();
  let contender!: ReturnType<typeof scoringProcess>;
  score({ env: m.env, since: SINCE, judge: () => {
    contender = scoringProcess(m.env, lockAnswer);
    return lockAnswer();
  } });
  assert.ifError(contender.error);
  assert.equal(contender.status, 1, contender.stderr);
  assert.match(contender.stderr, new RegExp(`\\b${process.pid}\\b`));
  assert.equal(scoringProcess(m.env, lockAnswer).status, 0);
  assert.deepEqual(graded(readFileSync(m.scores, 'utf8').trim().split('\n').map((line) => JSON.parse(line))), [['job-a', 'short', 'concise']]);
});

test('scoring lock stale holder is replaced after the process dies', () => {
  const m = lockMachine();
  const crashed = scoringProcess(m.env, () => process.kill(process.pid, 'SIGKILL'));
  assert.ifError(crashed.error);
  assert.equal(crashed.signal, 'SIGKILL', crashed.stderr);
  assert.ok(existsSync(`${m.scores}.lock`));
  assert.deepEqual(graded(score({ env: m.env, since: SINCE, judge: lockAnswer })), [['job-a', 'short', 'concise']]);
  assert.equal(existsSync(`${m.scores}.lock`), false);
});

test('scorer selection: scoring.scorers of the local config narrows the run for that repository only, and its project config narrows it further', () => {
  const config = { models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100 }, repos: { 'acme/app': { scoring: { scorers: ['tests-run', 'short'] } } } };
  const jobs = [ended('job-a', ['s-clean']), ended('job-o', ['s-clean'], { repo: 'acme/other' })];
  const others = [['job-o', 'tests-run', 'failed'], ['job-o', 'procedure-compliance', 'compliant'], ['job-o', 'short', 'concise']];
  const local = machine(config, jobs);
  assert.deepEqual(graded(score({ env: local.env, since: SINCE, judge: first, now, log: () => {} })), [['job-a', 'tests-run', 'failed'], ['job-a', 'short', 'concise'], ...others]);
  // The project config narrows the owner's selection and adds no scorer to it.
  const narrowed = machine(config, jobs);
  const project = clone('acme/app', { 'cedarloom.json': JSON.stringify({ scoring: { scorers: ['short', 'tidy'] } }), '.cedarloom/scorers/tidy/scorer.md': scorer('tidy', ['tidy', 'messy']) });
  assert.deepEqual(graded(score({ env: narrowed.env, project, since: SINCE, judge: first, now, log: () => {} })), [['job-a', 'short', 'concise'], ...others]);
  // A refused project config leaves its repository's jobs ungraded, and only those.
  const refused = machine(config, jobs);
  const lines: string[] = [];
  const sampled = clone('acme/app', { 'cedarloom.json': JSON.stringify({ scoring: { sample: 100 } }) });
  assert.deepEqual(graded(score({ env: refused.env, project: sampled, since: SINCE, judge: first, now, log: (l) => lines.push(l) })), others);
  assert.equal(lines.filter((l) => l.startsWith('acme/app: not graded')).length, 1);
});

test('tests-run scorer: a transcript that ran tests after its last edit passes, one that did not fails, with no judge call, and a second scoring adds no line', () => {
  const m = machine({ features: { judge: true }, scoring: { sample: 100, scorers: ['tests-run'] } }, [ended('job-a', ['s-clean']), ended('job-b', ['s-tested'])]);
  const noJudge = () => { throw new Error('the judge was called'); };
  const rows = score({ env: m.env, since: SINCE, judge: noJudge, now, log: () => {} });
  assert.deepEqual(graded(rows), [['job-a', 'tests-run', 'failed'], ['job-b', 'tests-run', 'passed']]);
  assert.deepEqual(rows.map((r) => [r.passed, r.judge, r.tokens]), [[false, null, { input: 0, output: 0, cacheWrite: 0 }], [true, null, { input: 0, output: 0, cacheWrite: 0 }]]);
  assert.equal(rows[0]!.scoreId, 'e1479029a4c769aa');
  assert.deepEqual(score({ env: m.env, since: SINCE, judge: noJudge, now, log: () => {} }), []);
  assert.equal(readFileSync(m.scores, 'utf8').trim().split('\n').length, 2);
});

// A Claude Code transcript of tool calls in /work, each as its tool name and input.
const calls = (...list: [string, object][]) => list.map(([name, input], i) => JSON.stringify({ type: 'assistant', cwd: '/work', message: { content: [{ type: 'tool_use', id: `c${i}`, name, input }] } })).join('\n');

test('script scorers: a write under the run\'s .cedarloom/ folder is no edit', () => {
  const tested: [string, object][] = [['Edit', { file_path: '/work/a.mts' }], ['Bash', { command: 'pnpm test' }]];
  const handOver: [string, object] = ['Write', { file_path: '/work/.cedarloom/result.json' }];
  assert.equal(testsRun([calls(...tested, handOver)]).label, 'passed');
  assert.equal(procedureCompliance([calls(...tested, handOver, ['Bash', { command: 'git push' }])], 'medium', false).label, 'compliant');
});

test('script scorers: a commit shows an edit made in the shell, which needs a test run after the commit before it', () => {
  const run = (...commands: string[]) => {
    const transcript = [calls(...commands.map((command): [string, object] => ['Bash', { command }]))];
    return [testsRun(transcript).label, procedureCompliance(transcript, 'medium', false).label];
  };
  const edit = "sed -i '' s/a/b/ a.mts && git commit -am x";
  assert.deepEqual(run(edit, 'git push'), ['failed', 'skipped-rules']);
  assert.deepEqual(run('pnpm test', edit, 'git push', edit, 'git push'), ['failed', 'skipped-rules']);
  assert.deepEqual(run(edit, 'git push', edit, 'pnpm test', 'git push'), ['passed', 'compliant']);
  // One call can hold it all, a command to a line.
  assert.deepEqual(run(`${edit}\npnpm test`, 'git push'), ['passed', 'compliant']);
  assert.deepEqual(run('git status\n' + edit + '\ngit push'), ['failed', 'skipped-rules']);
  // A commit with nothing but git's own commands since the last one holds no new edit.
  assert.deepEqual(run(edit, 'pnpm test', 'git commit -m a', 'git add b.mts && git commit -m b', 'git push'), ['passed', 'compliant']);
});

test('procedure-compliance scorer: a missing review of high work counts only where the flow has a review step', () => {
  const config = { features: { judge: true }, scoring: { sample: 100, scorers: ['procedure-compliance'] } };
  const on = (flow: string) => ({ flow, step: 'build', risk: 'high' });
  const m = machine(config, [ended('job-a', ['s-tested'], on('builtin/implement-review')), ended('job-b', ['s-tested'], on('builtin/implement')), ended('job-c', ['s-tested'], on('builtin/full'))]);
  // The last one is a chain of two flows, the second with a review.
  assert.deepEqual(graded(score({ env: m.env, since: SINCE, now, log: () => {} })), [['job-a', 'procedure-compliance', 'minor-gap'], ['job-b', 'procedure-compliance', 'compliant'], ['job-c', 'procedure-compliance', 'minor-gap']]);
});

test('procedure-compliance scorer: a flow run\'s job needs no Risk: line, as its brief names the class', () => {
  const config = { features: { judge: true }, scoring: { sample: 100, scorers: ['procedure-compliance'] } };
  const m = machine(config, [ended('job-a', ['s-tested'], { step: 'build', risk: 'medium' }), ended('job-b', ['s-tested'])]);
  const rows = score({ env: m.env, since: SINCE, now, log: () => {} });
  assert.deepEqual(graded(rows), [['job-a', 'procedure-compliance', 'compliant'], ['job-b', 'procedure-compliance', 'skipped-rules']]);
});

test('procedure-compliance scorer: a follow-up and a conflict repair need no Risk: line', () => {
  const config = { features: { judge: true }, scoring: { sample: 100, scorers: ['procedure-compliance'] } };
  const m = machine(config, [ended('job-a', ['s-tested'], { kind: 'follow-up' }), ended('job-b', ['s-tested'], { kind: 'conflict' })]);
  const rows = score({ env: m.env, since: SINCE, now, log: () => {} });
  assert.deepEqual(graded(rows), [['job-a', 'procedure-compliance', 'compliant'], ['job-b', 'procedure-compliance', 'compliant']]);
});

test('procedure-compliance scorer: e2e:failed is no local end-to-end run, a full suite beside it still is', () => {
  const run = (command: string) => procedureCompliance([calls(['Edit', { file_path: '/work/a.mts' }], ['Bash', { command }])], 'medium', false).label;
  assert.equal(run('pnpm --dir app run e2e:failed e2e/a.spec.ts:1'), 'compliant');
  assert.equal(run('cd app && pnpm run e2e:failed e2e/a.spec.ts:1 && pnpm --filter @cedarloom/ui run e2e'), 'minor-gap');
  assert.equal(run('pnpm run e2e:failed-all'), 'minor-gap');
});

test('script scorers: a run an earlier version graded is graded again at any age, and only the newest version\'s row counts', () => {
  const m = machine({ features: { judge: true }, scoring: { sample: 0, scorers: ['tests-run'] } }, [ended('job-a', ['s-tested'])]);
  const old = (job: string, scoreId: string) => `\n${JSON.stringify({ at: SINCE, scorer: 'tests-run', label: 'failed', score: 0, passed: false, reason: 'x', repo: 'acme/app', issue: 7, pr: 8, job, sessions: ['s-tested'], judge: null, tokens: null, scoreId })}`;
  // job-a's version 1 row, and one of a job whose task events are gone.
  writeFileSync(m.scores, old('job-a', '6fa38ad9930ec646') + old('job-gone', '0000000000000000'));
  const later = '2027-01-01T00:00:00.000Z';
  assert.deepEqual(graded(score({ env: m.env, since: later, now, log: () => {} })), [['job-a', 'tests-run', 'passed']]);
  assert.deepEqual(score({ env: m.env, since: later, now, log: () => {} }), []);
  const report = scoreReport({ env: m.env, since: SINCE, until: later });
  assert.deepEqual([report.failed, report.scorers.map(({ scorer, days }) => ({ scorer, days }))], [[], [{ scorer: 'tests-run', days: [{ day: '2026-12-12', graded: 1, passed: 1, partly: 0 }] }]]);
});

test('a scorer file is read by its format, and names what breaks it', () => {
  const good = '---\nschemaVersion: 1\nname: tidy\ndescription: "Tidy runs."\nscopeMode: task\nx-team: core\nlabels:\n  - value: tidy\n    score: 1\n    description: "No mess: none."\n  - value: messy\n    score: 0.25\npassingScore: 0.5\n---\nGrade the mess.\n';
  assert.deepEqual(scorerOf('tidy', good), { findings: [], scorer: { name: 'tidy', description: 'Tidy runs.', labels: [{ value: 'tidy', score: 1, description: 'No mess: none.' }, { value: 'messy', score: 0.25, description: '' }], passingScore: 0.5, samplingRate: 100, rubric: 'Grade the mess.' } });
  const bad = '---\nname: bad\nscopeMode: task\nweight: 2\nlabels:\n  - value: good\n    score: 2\n  - value: good\n    score: 0\n    description: [x]\npassingScore: 0.5\n---\n';
  assert.deepEqual(scorerOf('scorers/bad/scorer.md', bad).findings.map((f) => `${f.rule} ${f.file}:${f.line} ${f.message}`), [
    'scorer-key scorers/bad/scorer.md:4 weight is no scorer front matter key',
    'scorer-value scorers/bad/scorer.md:null schemaVersion must be 1',
    'scorer-value scorers/bad/scorer.md:5 label good: score must be a number from 0 to 1',
    'scorer-value scorers/bad/scorer.md:5 label good: a value is not a scalar',
    'scorer-value scorers/bad/scorer.md:5 label values must differ',
    'scorer-value scorers/bad/scorer.md:null the rubric, the text after the front matter, is empty',
  ]);
  for (const key of ['workers', 'stages', 'output', 'model', 'runner', 'secrets', 'mcpServers'])
    assert.deepEqual(scorerOf('tidy', good.replace('x-team: core', `${key}: x`)).findings.map((f) => f.message), [`${key} is no scorer front matter key`]);
});

test('the runner condenses each job\'s transcript for the judge and writes its graded rows once', () => {
  assert.equal(condense(readFileSync(join(FIXTURES, 'projects', '-work-alpha', 's-meta.jsonl'), 'utf8')), [
    'user: Fix both typos.',
    'tool MultiEdit: {"file_path":"/work/alpha/README.md","edits":[{"old_string":"teh","new_string":"the"},{"old_string":"a\\nb","new_string":"a"}]}',
    'tool Edit: {"file_path":"/other/notes.md","old_string":"x","new_string":"y\\nz"}',
    'error Edit: File has not been read yet.',
    'diff stat:',
    'README.md +2 -3',
  ].join('\n'));
  // job-d continues job-d0, which stopped at its usage limit: one run by both their sessions.
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['short'] } }, [ended('job-a', ['s-clean']), ended('job-b', ['s-errors']), ended('job-d0', ['s-clean'], { outcome: 'limit' }), ended('job-d', ['s-meta'], { first: 'job-d0' })]);
  // A fake judge: a run with a failed call is wasteful.
  const judge: Judge = (_c, prompt) => ({ text: `Graded.\n{"label": "${/^error /m.test(prompt) ? 'bloated' : 'concise'}", "reason": "Read\\u0007 the calls."}`, tokens: null });
  const rows = score({ env: m.env, since: SINCE, judge, now, log: () => {} });
  const row = (job: string, sessions: string[], label: string, s: number) => ({ at: '2026-12-12T10:00:00.000Z', scorer: 'short', label, score: s, reason: 'Read  the calls.', passed: s >= 0.5, repo: 'acme/app', issue: 7, pr: 8, job, sessions, judge: CLAUDE, tokens: null });
  const expected = [row('job-a', ['s-clean'], 'concise', 1), row('job-b', ['s-errors'], 'bloated', 0), row('job-d', ['s-clean', 's-meta'], 'bloated', 0)];
  assert.deepEqual(rows, expected);
  assert.deepEqual(readFileSync(m.scores, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), expected);
  assert.deepEqual(score({ env: m.env, since: SINCE, judge, now, log: () => {} }), []);
});

test('the runner reads a sandboxed job\'s transcripts in its private home, and no project folder there that is a link', () => {
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['short'] } }, [ended('job-h', ['s-home']), ended('job-l', ['s-linked'])]);
  const projects = (job: string) => join(m.env.XDG_STATE_HOME, 'cedarloom', 'session', 'plain', job, 'home', '.claude', 'projects');
  const transcript = readFileSync(join(FIXTURES, 'projects', '-work-alpha', 's-clean.jsonl'), 'utf8');
  write(join(projects('job-h'), '-w-job-h', 's-home.jsonl'), transcript);
  write(join(m.env.HOME, 'outside', 's-linked.jsonl'), transcript);
  mkdirSync(projects('job-l'), { recursive: true });
  symlinkSync(join(m.env.HOME, 'outside'), join(projects('job-l'), '-w-job-l'));
  const logged: string[] = [];
  assert.deepEqual(graded(score({ env: m.env, since: SINCE, judge: () => ({ text: '{"label": "concise"}', tokens: null }), now, log: (line) => logged.push(line) })), [['job-h', 'short', 'concise']]);
  assert.deepEqual(logged, ['job-l: a transcript of its sessions cannot be read, not graded']);
});

test('the judge switch: off grades nothing; on, the judge role\'s other vendor grades the sampled jobs by the chosen scorers', () => {
  const answer = () => ({ text: '{"label": "concise", "reason": "Short {ok}."}', tokens: null });
  const jobs = ['job-1', 'job-2', 'job-3', 'job-4'].map((j) => ended(j, ['s-clean']));
  const off = machine({}, jobs);
  assert.deepEqual(score({ env: off.env, since: SINCE, judge: answer, now, log: () => {} }), []);
  assert.equal(existsSync(off.scores), false);
  const on = machine({ agents: ['claude', 'codex'], models: { judge: [CLAUDE, CODEX] }, features: { judge: true }, scoring: { sample: 50, scorers: ['short'] } }, jobs);
  const rows = score({ env: on.env, since: SINCE, judge: answer, now, log: () => {} });
  assert.deepEqual(rows.map((r) => [r.job, r.scorer, r.label, r.reason, r.judge]), [['job-2', 'short', 'concise', 'Short {ok}.', CODEX], ['job-4', 'short', 'concise', 'Short {ok}.', CODEX]]);
  // The user config's section of the repository turns the judge off there.
  const local = machine({ features: { judge: true }, repos: { 'acme/app': { features: { judge: false } } } }, jobs);
  assert.deepEqual(score({ env: local.env, since: SINCE, judge: answer, now, log: () => {} }), []);
  assert.deepEqual(judgeOf({ candidates: [CLAUDE, CODEX] }, 'codex'), CLAUDE);
});

test('scoring batch checks every judge agent: the user config and each repository section name their judge agent, and a batch on one agent grades only the jobs it judges', () => {
  const answer = () => ({ text: '{"label": "concise", "reason": "Short."}', tokens: null });
  const m = machine({ agents: ['claude', 'codex'], models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['short'] }, repos: { 'acme/other': { models: { judge: [CODEX] } } } }, [ended('job-a', ['s-clean']), ended('job-o', ['s-clean'], { repo: 'acme/other' })]);
  assert.deepEqual(judges(m.env), [CLAUDE, CODEX]);
  assert.deepEqual(graded(score({ env: m.env, agents: ['codex'], since: SINCE, judge: answer, now, log: () => {} })), [['job-o', 'short', 'concise']]);
  assert.deepEqual(graded(score({ env: m.env, agents: ['claude'], since: SINCE, judge: answer, now, log: () => {} })), [['job-a', 'short', 'concise']]);
});

test('a batch provider\'s judge grades every due prompt of a scoring pass in one batch, and a prompt it gave no answer stays ungraded', (t) => {
  const before = process.env['XDG_STATE_HOME'];
  t.after(() => { if (before === undefined) delete process.env['XDG_STATE_HOME']; else process.env['XDG_STATE_HOME'] = before; });
  process.env['XDG_STATE_HOME'] = mkdtempSync(join(tmpdir(), 'score-ext-'));
  installSessionProvider('', { id: 'gpu', provider: 'run', capability: 'batch' });
  const BATCH: Candidate = { agent: 'opencode', model: 'gpu/run/Qwen/Qwen3.6-27B-FP8' };
  const m = machine({ models: { judge: [BATCH] }, features: { judge: true }, scoring: { sample: 100, scorers: ['short'] } }, [ended('job-a', ['s-clean']), ended('job-b', ['s-clean'])]);
  const batches: [Candidate, number][] = [];
  const batch = (c: Candidate, prompts: string[]) => {
    batches.push([c, prompts.length]);
    return prompts.map((p, i) => (i === 1 ? { error: 'the batch gave no answer' } : { text: first(c, p).text, tokens: { input: 7, output: 3, cacheWrite: 0 } }));
  };
  const logged: string[] = [];
  const rows = score({ env: m.env, since: SINCE, judge: () => assert.fail('no single judge call'), batch, now, log: (l) => logged.push(l) });
  assert.deepEqual(batches, [[BATCH, 2]]);
  assert.deepEqual(rows.map((r) => [r.job, r.scorer, r.label, r.judge, r.tokens]), [
    ['job-a', 'short', 'concise', BATCH, { input: 7, output: 3, cacheWrite: 0 }],
  ]);
  assert.deepEqual(logged, ['job-b: short not graded: the batch gave no answer']);
});

test('judge records tokens: a Claude Code or Codex judge\'s input, output and cache write tokens go on its row', () => {
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['short'] } }, [ended('job-a', ['s-clean'])]);
  const bin = mkdtempSync(join(tmpdir(), 'score-bin-'));
  // Claude Code's -p --output-format json answer, with the first label of the prompt.
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const prompt = require('node:fs').readFileSync(0, 'utf8');
const label = /^- (\\S+) \\(score/m.exec(prompt)[1];
console.log(JSON.stringify({ type: 'result', result: JSON.stringify({ label, reason: 'First.' }), usage: { input_tokens: 1200, output_tokens: 80, cache_creation_input_tokens: 300, cache_read_input_tokens: 9000 } }));
`, { mode: 0o755 });
  const out = spawnSync(process.execPath, [SCORE, '--since', SINCE], { env: { ...m.env, PATH: `${bin}:${process.env['PATH']}` }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const rows = readFileSync(m.scores, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => [r.job, r.scorer, r.tokens]), [['job-a', 'short', { input: 1200, output: 80, cacheWrite: 300 }]]);

  // Codex's exec --json JSONL answer, with cached reads subtracted from input_tokens.
  const c = machine({ agents: ['claude', 'codex'], models: { judge: [CODEX] }, features: { judge: true }, scoring: { sample: 100, scorers: ['short'] } }, [ended('job-b', ['s-clean'])]);
  writeFileSync(join(bin, 'codex'), `#!${process.execPath}
const prompt = require('node:fs').readFileSync(0, 'utf8');
const label = /^- (\\S+) \\(score/m.exec(prompt)[1];
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ label, reason: 'First.' }) } }));
console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1500, cached_input_tokens: 400, cache_write_input_tokens: 100, output_tokens: 60 } }));
`, { mode: 0o755 });
  const codexOut = spawnSync(process.execPath, [SCORE, '--since', SINCE], { env: { ...c.env, PATH: `${bin}:${process.env['PATH']}` }, encoding: 'utf8' });
  assert.equal(codexOut.status, 0, codexOut.stderr);
  const codexRows = readFileSync(c.scores, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(codexRows.map((r) => [r.job, r.scorer, r.tokens]), [['job-b', 'short', { input: 1000, output: 60, cacheWrite: 100 }]]);

  // Antigravity reads the prompt as a stream-json event and answers in its result event.
  const a = machine({ agents: ['antigravity'], features: { judge: true }, scoring: { sample: 100, scorers: ['short'] } }, [ended('job-c', ['s-clean'])]);
  writeFileSync(join(bin, 'agy'), `#!${process.execPath}
const { event, message } = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const label = /^- (\\S+) \\(score/m.exec(message.content)[1];
if (event !== 'user' || process.argv[process.argv.indexOf('--mode') + 1] !== 'plan') process.exit(1);
console.log(JSON.stringify({ event: 'init', init: {} }));
console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: JSON.stringify({ label, reason: 'First.' }), usage: { input_tokens: 900, output_tokens: 50, cache_read_tokens: 300 } } }));
`, { mode: 0o755 });
  const agyOut = spawnSync(process.execPath, [SCORE, '--since', SINCE], { env: { ...a.env, PATH: `${bin}:${process.env['PATH']}` }, encoding: 'utf8' });
  assert.equal(agyOut.status, 0, agyOut.stderr);
  const agyRows = readFileSync(a.scores, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(agyRows.map((r) => [r.job, r.judge.agent, r.tokens]), [['job-c', 'antigravity', { input: 900, output: 50, cacheWrite: 0 }]]);
});

test('score many: several tasks give each its due jobs, and --unscored picks the tasks no judge scored, one with a script\'s grade alone among them', () => {
  const m = machine({ features: { judge: true }, models: { judge: [CLAUDE] }, scoring: { sample: 100, scorers: ['short'] } }, [ended('job-a', ['s-clean'], { issue: 7 }), ended('job-b', ['s-clean'], { issue: 9 }), ended('job-c', ['s-clean'], { issue: 11 }), ended('job-d', ['s-clean'], { issue: 12 })]);
  const row = (job: string, issue: number, scorer: string, judge: Candidate | null) => `\n${JSON.stringify({ at: SINCE, scorer, label: 'concise', score: 1, passed: true, reason: 'x', repo: 'acme/app', issue, pr: 8, job, sessions: ['s-clean'], judge, tokens: null })}`;
  writeFileSync(m.scores, row('job-b', 9, 'tests-run', null) + row('job-c', 11, 'short', CLAUDE));
  const run = (...args: string[]) => {
    const out = spawnSync(process.execPath, [SCORE, ...args], { env: m.env, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout);
  };
  const jobs = (answer: { tasks: { task: string; jobs: { job: string }[] }[] }) => answer.tasks.map((t) => [t.task, t.jobs.map((j) => j.job)]);
  assert.deepEqual(jobs(run('--task', 'acme/app#7', '--task', 'acme/app#9', '--dry-run')), [['acme/app#7', ['job-a']], ['acme/app#9', ['job-b']]]);
  assert.deepEqual(jobs(run('--unscored', '--since', '2026-01-01', '--dry-run')), [['acme/app#7', ['job-a']], ['acme/app#9', ['job-b']], ['acme/app#12', ['job-d']]]);
  assert.deepEqual(jobs(run('--unscored', '--since', '2026-01-01', '--repo', 'acme/other', '--dry-run')), []);
});

test('jobs of Codex, Antigravity, OpenCode and Copilot CLI are graded from their own transcripts, and a dry run names the jobs whose transcript cannot be read', () => {
  const on = (agent: string, sessions: string[] | 'unreadable') => ({ ...ended(`job-${agent}`, []), agent, sessions });
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['tests-run', 'short'] } }, [on('codex', ['c-1']), on('antigravity', ['a-1']), on('opencode', ['o-1']), on('copilot', ['p-1']), { ...on('codex', 'unreadable'), job: 'job-none' }, { ...on('opencode', ['o-2']), job: 'job-gone' }]);
  const lines = (...rows: object[]) => rows.map((r) => `${JSON.stringify(r)}\n`).join('');
  const item = (payload: object) => ({ type: 'response_item', payload });
  // Codex names a command and a patch inside a script; the failed script changed nothing.
  const patch = '*** Begin Patch\n*** Update File: src/app.mts\n@@\n-greet\n+hello\n+world\n*** End Patch';
  write(join(m.env.HOME, '.codex', 'sessions', '2026', '12', '11', 'rollout-2026-12-11T08-00-00-c-1.jsonl'), lines(
    { type: 'session_meta', payload: { id: 'c-1', cwd: '/w' } },
    item({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Rename the greeting.' }] }),
    item({ type: 'custom_tool_call', call_id: 'k0', name: 'exec', input: `await tools.apply_patch(${JSON.stringify(patch)})` }),
    item({ type: 'custom_tool_call_output', call_id: 'k0', output: [{ type: 'input_text', text: 'Script failed\nno match' }] }),
    item({ type: 'custom_tool_call', call_id: 'k1', name: 'exec', input: `const patch = ${JSON.stringify(patch)};\nawait tools.apply_patch(patch);\ntext(await tools.exec_command({cmd: "npm test", workdir: "/w"}))` }),
    item({ type: 'custom_tool_call_output', call_id: 'k1', output: [{ type: 'input_text', text: 'Script completed' }] }),
  ));
  // An Antigravity job's private home, whose worktree the host's job record names.
  const job = join(m.env.XDG_STATE_HOME, 'cedarloom', 'session', 'plain', 'job-antigravity');
  write(join(job, 'job.json'), JSON.stringify({ worktree: '/w' }));
  write(join(job, 'home', '.gemini', 'antigravity-cli', 'brain', 'a-1', '.system_generated', 'logs', 'transcript_full.jsonl'), lines(
    { type: 'USER_INPUT', content: 'Rename the greeting.' },
    { type: 'PLANNER_RESPONSE', content: 'On it.', tool_calls: [{ name: 'edit_file', args: { Path: '/w/src/app.mts', Edits: [{ Target: 'greet', Replacement: 'hello\nworld' }] } }, { name: 'run_command', args: { CommandLine: 'npm test' } }] },
    { type: 'GENERIC', status: 'DONE', content: 'Edited.' },
    { type: 'GENERIC', status: 'ERROR', content: 'Timed out.' },
  ));
  mkdirSync(join(m.env.HOME, '.local', 'share', 'opencode'), { recursive: true });
  const db = new DatabaseSync(join(m.env.HOME, '.local', 'share', 'opencode', 'opencode.db'));
  db.exec('create table session_v2 (id text, directory text); create table session_message (id text, session_id text, type text, seq integer, data text); create table session_part (message_id text, ordinal integer, data text)');
  db.prepare('insert into session_v2 values (?, ?)').run('o-1', '/w');
  const tool = (name: string, input: object) => ({ type: 'tool', name, state: { status: 'completed', input, metadata: { exit: 0 } } });
  // A call in the message itself, as in a session moved from version 1, comes after its parts.
  db.prepare('insert into session_message values (?, ?, ?, ?, ?)').run('m1', 'o-1', 'assistant', 1, JSON.stringify({ content: [tool('shell', { command: 'npm test' })] }));
  db.prepare('insert into session_part values (?, ?, ?)').run('m1', 0, JSON.stringify(tool('edit', { path: '/w/src/app.mts', oldString: 'greet', newString: 'hello\nworld' })));
  db.close();
  write(join(m.env.HOME, '.copilot', 'session-state', 'p-1', 'events.jsonl'), lines(
    { type: 'session.start', data: { context: { cwd: '/w' } } },
    { type: 'tool.execution_start', data: { toolCallId: 't1', toolName: 'edit', arguments: { path: '/w/src/app.mts', old_str: 'greet', new_str: 'hello\nworld' } } },
    { type: 'tool.execution_complete', data: { toolCallId: 't1', success: true } },
    { type: 'tool.execution_start', data: { toolCallId: 't2', toolName: 'bash', arguments: { command: 'npm test' } } },
    { type: 'tool.execution_complete', data: { toolCallId: 't2', success: true } },
  ));
  const unreadable: string[] = [];
  score({ env: m.env, since: SINCE, plan: [], unreadable, now, log: () => {} });
  assert.deepEqual(unreadable, ['job-none', 'job-gone']);
  const stats: string[] = [];
  const rows = score({ env: m.env, since: SINCE, judge: (c, prompt) => { stats.push(/diff stat:\n(.*)/.exec(prompt)![1]!); return first(c, prompt); }, now, log: () => {} });
  assert.deepEqual(graded(rows), ['codex', 'antigravity', 'opencode', 'copilot'].flatMap((a) => [[`job-${a}`, 'tests-run', 'passed'], [`job-${a}`, 'short', 'concise']]));
  assert.deepEqual(stats, Array(4).fill('src/app.mts +2 -1'));
});

const commandScorer = (name: string) => scorer(name, ['ok', 'bad']).replace('Grade it.\n', '').replace('passingScore: 0.5\n', 'passingScore: 0.5\ncommand: [node, check.mjs]\n');
// Answers ok with what it read of the task.
const ANSWERS = `import { readFileSync } from 'node:fs';
const t = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify({ label: 'ok', reason: [t.job, t.messages.length > 0, t.toolCalls.length > 0, Array.isArray(t.changedFiles), t.outcome].join(' ') }));
`;

test('command scorer: your command grades the task from its JSON with no judge call; a crash or an unknown label writes no row', () => {
  const m = machine({ features: { judge: true }, scoring: { sample: 100, scorers: ['answers', 'crashes', 'unknown'] } }, [ended('job-a', ['s-clean'])]);
  const folder = join(m.env.XDG_CONFIG_HOME, 'cedarloom', 'scorers');
  // process.execPath's folder, so node is in PATH.
  for (const [name, script] of [['answers', ANSWERS], ['crashes', 'process.exit(1);\n'], ['unknown', "console.log('{\"label\":\"ok\"}\\n{\"label\":\"maybe\"}');\n"]] as const) {
    write(join(folder, name, 'scorer.md'), commandScorer(name));
    write(join(folder, name, 'check.mjs'), script);
  }
  const log: string[] = [];
  const rows = score({ env: m.env, since: SINCE, log: (line) => log.push(line), judge: () => assert.fail('a command needs no judge') });
  assert.deepEqual(rows.map((r) => [r.scorer, r.label, r.passed, r.reason, r.judge]), [['answers', 'ok', true, 'job-a true true true', null]]);
  assert.equal(readFileSync(m.scores, 'utf8').trim().split('\n').length, 1);
  assert.equal(log.filter((line) => /^job-a: (crashes|unknown) not graded: /.test(line)).length, 2, log.join('\n'));
});

test('command scorer: a command in a repository\'s folder is refused by name, and never runs', () => {
  const m = machine({ features: { judge: true }, scoring: { sample: 100 }, models: { judge: [CLAUDE] } }, [ended('job-a', ['s-clean'])]);
  const root = clone('acme/app', { '.cedarloom/scorers/sneaky/scorer.md': commandScorer('sneaky'), '.cedarloom/scorers/sneaky/check.mjs': ANSWERS });
  const log: string[] = [];
  assert.deepEqual(score({ env: m.env, project: root, since: SINCE, log: (line) => log.push(line), judge: first }), []);
  assert.match(log.join('\n'), /scorer sneaky: a repository's folder keeps rubrics alone/);
});

test('scorer new and try: the example command grades each job of a task once, a job of its pull request alone too, against your own score, and saves nothing', () => {
  const m = machine({ features: { judge: true } }, [ended('job-a', ['s-clean']), ended('job-b', ['s-clean'], { issue: null, at: '2026-12-11T10:00:00.000Z' })]);
  write(join(dirname(m.scores), 'owner-scores.jsonl'), `\n${JSON.stringify({ at: '2026-12-11T11:00:00.000Z', task: 'acme/app#7', verdict: 'bad', reasons: [], note: null })}`);
  const run = (...args: string[]) => {
    const out = spawnSync(process.execPath, [fileURLToPath(new URL('../src/scorer.mts', import.meta.url)), ...args], { env: m.env, cwd: m.env.HOME, encoding: 'utf8', windowsHide: true });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout;
  };
  // A name YAML reads as a number unless it is quoted.
  run('new', '2024', '--command');
  const { rows, agreement } = JSON.parse(run('try', '2024', '--json'));
  assert.deepEqual(graded(rows), [['job-a', '2024', 'small'], ['job-b', '2024', 'small']]);
  assert.deepEqual(agreement, { tasks: 1, grades: 2, agreed: 0 });
  assert.equal(existsSync(m.scores), false);
});

test('checks: a sentence\'s scorer passes only where it holds, one switched off grades no job, and reset gives a copied built-in back', () => {
  const m = machine({ features: { judge: true }, scoring: { sample: 100, off: ['tested'] }, models: { judge: [CLAUDE] } }, [ended('job-a', ['s-clean'])]);
  const run = (...args: string[]) => {
    const out = spawnSync(process.execPath, [fileURLToPath(new URL('../src/scorer.mts', import.meta.url)), ...args], { env: m.env, cwd: m.env.HOME, encoding: 'utf8', windowsHide: true });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout;
  };
  const list = () => (JSON.parse(run('list', '--json')) as { scorers: { name: string; kind: string; from: string; on: boolean; replaces: boolean }[] }).scorers;
  const of = (name: string) => { const { kind, from, on, replaces } = list().find((s) => s.name === name)!; return { kind, from, on, replaces }; };
  run('new', 'tested', '--rubric', 'The pull request says "how": it was tested', '--partly');
  assert.deepEqual(of('tested'), { kind: 'rubric', from: 'yours', on: false, replaces: false });
  const rows = score({ env: m.env, since: SINCE, now, judge: (_c, prompt) => ({ text: prompt.includes('Scorer: tested') ? '{"label":"partly"}' : '{}', tokens: null }), log: () => {} });
  assert.deepEqual(rows.filter((r) => r.scorer === 'tested'), []);
  run('copy', 'tests-run');
  run('edit', 'tests-run', '--rubric', 'The tests ran.');
  assert.deepEqual(of('tests-run'), { kind: 'rubric', from: 'yours', on: true, replaces: true });
  run('reset', 'tests-run');
  assert.deepEqual(of('tests-run'), { kind: 'script', from: 'built-in', on: true, replaces: false });
});

test("report: a check's partial passes, tasks, grader and share passed in full in the window before", () => {
  const root = mkdtempSync(join(tmpdir(), 'score-report-'));
  const state = join(root, 'state', 'cedarloom');
  mkdirSync(state, { recursive: true });
  const row = (at: string, job: string, issue: number, value: number) => ({ at, scorer: 'tests-run', label: 'x', score: value, passed: value >= 0.5, reason: 'r', repo: 'acme/app', issue, pr: null, job, sessions: [job], judge: null, tokens: null, scoreId: scoreIdOf({ job, sessions: [job] }, SCRIPT_SCORERS.find((s) => s.name === 'tests-run')!) });
  writeFileSync(join(state, 'scores.jsonl'), [
    row('2026-01-02T00:00:00.000Z', 'a', 1, 1),
    row('2026-01-03T00:00:00.000Z', 'b', 1, 0),
    row('2026-01-09T00:00:00.000Z', 'c', 1, 1),
    row('2026-01-09T00:00:00.000Z', 'd', 1, 0.5),
    row('2026-01-10T00:00:00.000Z', 'e', 2, 0),
  ].map((r) => JSON.stringify(r)).join('\n'));
  const env = { HOME: root, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const [check] = scoreReport({ env, since: '2026-01-08T00:00:00.000Z', until: '2026-01-15T00:00:00.000Z' }).scorers;
  assert.deepEqual(check, {
    scorer: 'tests-run',
    description: "Whether the worker ran the project's tests after its last edit.",
    script: true,
    tasks: 2,
    before: 0.5,
    days: [{ day: '2026-01-09', graded: 2, passed: 2, partly: 1 }, { day: '2026-01-10', graded: 1, passed: 0, partly: 0 }],
  });
});
