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
import * as efficiency from '../src/scorers/efficiency.mts';
import * as procedureCompliance from '../src/scorers/procedure-compliance.mts';
import { untouched } from '../src/scorers/redundant-tests.mts';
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
  return { env, scores: join(root, 'state', 'cedarloom', 'scores.jsonl') };
}

const write = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const scorer = (name: string, labels: string[]) => `---\nname: ${name}\ndescription: "Judges ${name}."\nscopeMode: task\nlabels:\n${labels.map((l, i) => `  - value: ${l}\n    score: ${i ? 0 : 1}\n`).join('')}passingScore: 0.5\n---\nGrade it.\n`;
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

const lockMachine = () => machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['verbosity'] } }, [ended('job-a', ['s-clean'])]);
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
  assert.deepEqual(graded(readFileSync(m.scores, 'utf8').trim().split('\n').map((line) => JSON.parse(line))), [['job-a', 'verbosity', 'concise']]);
});

test('scoring lock stale holder is replaced after the process dies', () => {
  const m = lockMachine();
  const crashed = scoringProcess(m.env, () => process.kill(process.pid, 'SIGKILL'));
  assert.ifError(crashed.error);
  assert.equal(crashed.signal, 'SIGKILL', crashed.stderr);
  assert.ok(existsSync(`${m.scores}.lock`));
  assert.deepEqual(graded(score({ env: m.env, since: SINCE, judge: lockAnswer })), [['job-a', 'verbosity', 'concise']]);
  assert.equal(existsSync(`${m.scores}.lock`), false);
});

test('scorer precedence: a project scorer replaces the user\'s of its name for the project\'s jobs, and a user scorer the plugin\'s', () => {
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['verbosity'] } }, [ended('job-a', ['s-clean']), ended('job-o', ['s-clean'], { repo: 'acme/other' })]);
  write(join(m.env.XDG_CONFIG_HOME, 'cedarloom', 'scorers', 'verbosity', 'scorer.md'), scorer('verbosity', ['user-terse', 'user-wordy']));
  const project = clone('acme/app', { '.cedarloom/scorers/words/scorer.md': scorer('verbosity', ['project-terse', 'project-wordy']) });
  assert.deepEqual(graded(score({ env: m.env, project, since: SINCE, judge: first, now, log: () => {} })), [['job-a', 'verbosity', 'project-terse'], ['job-o', 'verbosity', 'user-terse']]);
});

test('scorer selection: scoring.scorers of the local config narrows the run for that repository only, and its project config narrows it further', () => {
  const config = { models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100 }, repos: { 'acme/app': { scoring: { scorers: ['efficiency', 'verbosity'] } } } };
  const jobs = [ended('job-a', ['s-clean']), ended('job-o', ['s-clean'], { repo: 'acme/other' })];
  const others = [['job-o', 'tests-run', 'failed'], ['job-o', 'efficiency', 'efficient'], ['job-o', 'procedure-compliance', 'compliant'], ['job-o', 'redundant-tests', 'justified'], ['job-o', 'verbosity', 'concise']];
  const local = machine(config, jobs);
  assert.deepEqual(graded(score({ env: local.env, since: SINCE, judge: first, now, log: () => {} })), [['job-a', 'efficiency', 'efficient'], ['job-a', 'verbosity', 'concise'], ...others]);
  // The project config narrows the owner's selection and adds no scorer to it.
  const narrowed = machine(config, jobs);
  const project = clone('acme/app', { 'cedarloom.json': JSON.stringify({ scoring: { scorers: ['verbosity', 'tidy'] } }), '.cedarloom/scorers/tidy/scorer.md': scorer('tidy', ['tidy', 'messy']) });
  assert.deepEqual(graded(score({ env: narrowed.env, project, since: SINCE, judge: first, now, log: () => {} })), [['job-a', 'verbosity', 'concise'], ...others]);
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
  assert.equal(rows[0]!.scoreId, '6fa38ad9930ec646');
  assert.deepEqual(score({ env: m.env, since: SINCE, judge: noJudge, now, log: () => {} }), []);
  assert.equal(readFileSync(m.scores, 'utf8').trim().split('\n').length, 2);
});

test('a scorer file is read by its format, and names what breaks it', () => {
  const good = '---\nname: tidy\ndescription: "Tidy runs."\nscopeMode: task\nx-team: core\nlabels:\n  - value: tidy\n    score: 1\n    description: "No mess: none."\n  - value: messy\n    score: 0.25\npassingScore: 0.5\n---\nGrade the mess.\n';
  assert.deepEqual(scorerOf('tidy', good), { findings: [], scorer: { name: 'tidy', description: 'Tidy runs.', labels: [{ value: 'tidy', score: 1, description: 'No mess: none.' }, { value: 'messy', score: 0.25, description: '' }], passingScore: 0.5, samplingRate: 100, rubric: 'Grade the mess.' } });
  const bad = '---\nname: bad\nscopeMode: task\nweight: 2\nlabels:\n  - value: good\n    score: 2\n  - value: good\n    score: 0\n    description: [x]\npassingScore: 0.5\n---\n';
  assert.deepEqual(scorerOf('scorers/bad/scorer.md', bad).findings.map((f) => `${f.rule} ${f.file}:${f.line} ${f.message}`), [
    'scorer-key scorers/bad/scorer.md:4 weight is no scorer front matter key',
    'scorer-value scorers/bad/scorer.md:5 label good: score must be a number from 0 to 1',
    'scorer-value scorers/bad/scorer.md:5 label good: a value is not a scalar',
    'scorer-value scorers/bad/scorer.md:5 label values must differ',
    'scorer-value scorers/bad/scorer.md:null the rubric, the text after the front matter, is empty',
  ]);
});

const LABELS = 'labels:\n  - value: tidy\n    score: 1\n  - value: messy\n    score: 0\npassingScore: 0.5\n';

test('a scorer description that is no string is refused, and a block scalar is read', () => {
  const read = (description: string) => scorerOf('tidy', `---\nname: tidy\n${description}scopeMode: task\n${LABELS}---\nGrade the mess.\n`);
  assert.deepEqual(read('description: [tidy]\n').findings.map((f) => `${f.line} ${f.message}`), ['3 description must be a string']);
  assert.equal(read('description: |\n  Tidy runs.\n').scorer!.description, 'Tidy runs.');
});

test('a label\'s x- value is checked as its other keys are', () => {
  const text = '---\nname: tidy\nscopeMode: task\nlabels:\n  - value: tidy\n    score: 1\n    x-note: {a: 1}\n  - value: messy\n    score: 0\npassingScore: 0.5\n---\nGrade the mess.\n';
  assert.deepEqual(scorerOf('tidy', text).findings.map((f) => `${f.line} ${f.message}`), ['4 label tidy: a value is not a scalar']);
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
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['verbosity'] } }, [ended('job-a', ['s-clean']), ended('job-b', ['s-errors']), ended('job-d0', ['s-clean'], { outcome: 'limit' }), ended('job-d', ['s-meta'], { first: 'job-d0' })]);
  // A fake judge: a run with a failed call is wasteful.
  const judge: Judge = (_c, prompt) => ({ text: `Graded.\n{"label": "${/^error /m.test(prompt) ? 'bloated' : 'concise'}", "reason": "Read\\u0007 the calls."}`, tokens: null });
  const rows = score({ env: m.env, since: SINCE, judge, now, log: () => {} });
  const row = (job: string, sessions: string[], label: string, s: number) => ({ at: '2026-12-12T10:00:00.000Z', scorer: 'verbosity', label, score: s, reason: 'Read  the calls.', passed: s >= 0.5, repo: 'acme/app', issue: 7, pr: 8, job, sessions, judge: CLAUDE, tokens: null });
  const expected = [row('job-a', ['s-clean'], 'concise', 1), row('job-b', ['s-errors'], 'bloated', 0), row('job-d', ['s-clean', 's-meta'], 'bloated', 0)];
  assert.deepEqual(rows, expected);
  assert.deepEqual(readFileSync(m.scores, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), expected);
  assert.deepEqual(score({ env: m.env, since: SINCE, judge, now, log: () => {} }), []);
});

test('the runner reads a sandboxed job\'s transcripts in its private home, and no project folder there that is a link', () => {
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['efficiency'] } }, [ended('job-h', ['s-home']), ended('job-l', ['s-linked'])]);
  const projects = (job: string) => join(m.env.XDG_STATE_HOME, 'cedarloom', 'session', 'plain', job, 'home', '.claude', 'projects');
  const transcript = readFileSync(join(FIXTURES, 'projects', '-work-alpha', 's-clean.jsonl'), 'utf8');
  write(join(projects('job-h'), '-w-job-h', 's-home.jsonl'), transcript);
  write(join(m.env.HOME, 'outside', 's-linked.jsonl'), transcript);
  mkdirSync(projects('job-l'), { recursive: true });
  symlinkSync(join(m.env.HOME, 'outside'), join(projects('job-l'), '-w-job-l'));
  const logged: string[] = [];
  assert.deepEqual(graded(score({ env: m.env, since: SINCE, judge: () => ({ text: '{"label": "efficient"}', tokens: null }), now, log: (line) => logged.push(line) })), [['job-h', 'efficiency', 'efficient']]);
  assert.deepEqual(logged, ['job-l: a transcript of its sessions cannot be read, not graded']);
});

test('the judge switch: off grades nothing; on, the judge role\'s other vendor grades the sampled jobs by the chosen scorers', () => {
  const answer = () => ({ text: '{"label": "concise", "reason": "Short {ok}."}', tokens: null });
  const jobs = ['job-1', 'job-2', 'job-3', 'job-4'].map((j) => ended(j, ['s-clean']));
  const off = machine({}, jobs);
  assert.deepEqual(score({ env: off.env, since: SINCE, judge: answer, now, log: () => {} }), []);
  assert.equal(existsSync(off.scores), false);
  const on = machine({ agents: ['claude', 'codex'], models: { judge: [CLAUDE, CODEX] }, features: { judge: true }, scoring: { sample: 50, scorers: ['verbosity'] } }, jobs);
  const rows = score({ env: on.env, since: SINCE, judge: answer, now, log: () => {} });
  assert.deepEqual(rows.map((r) => [r.job, r.scorer, r.label, r.reason, r.judge]), [['job-2', 'verbosity', 'concise', 'Short {ok}.', CODEX], ['job-4', 'verbosity', 'concise', 'Short {ok}.', CODEX]]);
  // The user config's section of the repository turns the judge off there.
  const local = machine({ features: { judge: true }, repos: { 'acme/app': { features: { judge: false } } } }, jobs);
  assert.deepEqual(score({ env: local.env, since: SINCE, judge: answer, now, log: () => {} }), []);
  assert.deepEqual(judgeOf({ candidates: [CLAUDE, CODEX] }, 'codex'), CLAUDE);
});

test('scoring batch checks every judge agent: the user config and each repository section name their judge agent, and a batch on one agent grades only the jobs it judges', () => {
  const answer = () => ({ text: '{"label": "concise", "reason": "Short."}', tokens: null });
  const m = machine({ agents: ['claude', 'codex'], models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['verbosity'] }, repos: { 'acme/other': { models: { judge: [CODEX] } } } }, [ended('job-a', ['s-clean']), ended('job-o', ['s-clean'], { repo: 'acme/other' })]);
  assert.deepEqual(judges(m.env), [CLAUDE, CODEX]);
  assert.deepEqual(graded(score({ env: m.env, agents: ['codex'], since: SINCE, judge: answer, now, log: () => {} })), [['job-o', 'verbosity', 'concise']]);
  assert.deepEqual(graded(score({ env: m.env, agents: ['claude'], since: SINCE, judge: answer, now, log: () => {} })), [['job-a', 'verbosity', 'concise']]);
});

test('a repository whose judge candidates run on no agent that judges leaves its jobs ungraded, and the scoring pass goes on', () => {
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['verbosity'] }, repos: { 'acme/app': { models: { judge: [{ agent: 'opencode', model: 'openai/gpt-x' }] } } } }, [ended('job-a', ['s-clean']), ended('job-o', ['s-clean'], { repo: 'acme/other' })]);
  const lines: string[] = [];
  assert.deepEqual(graded(score({ env: m.env, since: SINCE, judge: first, now, log: (l) => lines.push(l) })), [['job-o', 'verbosity', 'concise']]);
  assert.equal(lines.filter((l) => l.startsWith('job-a: not graded: models.judge names no candidate')).length, 1);
});

test('a dry run without a judge plans the script scorers the scoring pass records, at no tokens, and leaves out the rubric ones', () => {
  const m = machine({ models: { judge: [{ agent: 'opencode', model: 'openai/gpt-x' }] }, features: { judge: true }, scoring: { sample: 100, scorers: ['tests-run', 'verbosity'] } }, [ended('job-a', ['s-clean'])]);
  const plan: { job: string | null; scorers: string[]; tokens: number }[] = [];
  score({ env: m.env, since: SINCE, plan, now, log: () => {} });
  assert.deepEqual(plan, [{ job: 'job-a', scorers: ['tests-run'], tokens: 0 }]);
  assert.deepEqual(graded(score({ env: m.env, since: SINCE, now, log: () => {} })), [['job-a', 'tests-run', 'failed']]);
});

test('a batch provider\'s judge grades every due prompt of a scoring pass in one batch, and a prompt it gave no answer stays ungraded', (t) => {
  const before = process.env['XDG_STATE_HOME'];
  t.after(() => { if (before === undefined) delete process.env['XDG_STATE_HOME']; else process.env['XDG_STATE_HOME'] = before; });
  process.env['XDG_STATE_HOME'] = mkdtempSync(join(tmpdir(), 'score-ext-'));
  installSessionProvider('', { id: 'gpu', provider: 'run', capability: 'batch' });
  const BATCH: Candidate = { agent: 'opencode', model: 'gpu/run/Qwen/Qwen3.6-27B-FP8' };
  const m = machine({ models: { judge: [BATCH] }, features: { judge: true }, scoring: { sample: 100, scorers: ['verbosity'] } }, [ended('job-a', ['s-clean']), ended('job-b', ['s-clean'])]);
  const batches: [Candidate, number][] = [];
  const batch = (c: Candidate, prompts: string[]) => {
    batches.push([c, prompts.length]);
    return prompts.map((p, i) => (i === 1 ? { error: 'the batch gave no answer' } : { text: first(c, p).text, tokens: { input: 7, output: 3, cacheWrite: 0 } }));
  };
  const logged: string[] = [];
  const rows = score({ env: m.env, since: SINCE, judge: () => assert.fail('no single judge call'), batch, now, log: (l) => logged.push(l) });
  assert.deepEqual(batches, [[BATCH, 2]]);
  assert.deepEqual(rows.map((r) => [r.job, r.scorer, r.label, r.judge, r.tokens]), [
    ['job-a', 'verbosity', 'concise', BATCH, { input: 7, output: 3, cacheWrite: 0 }],
  ]);
  assert.deepEqual(logged, ['job-b: verbosity not graded: the batch gave no answer']);
});

test('judge records tokens: a Claude Code or Codex judge\'s input, output and cache write tokens go on its row', () => {
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['verbosity'] } }, [ended('job-a', ['s-clean'])]);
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
  assert.deepEqual(rows.map((r) => [r.job, r.scorer, r.tokens]), [['job-a', 'verbosity', { input: 1200, output: 80, cacheWrite: 300 }]]);

  // Codex's exec --json JSONL answer, with cached reads subtracted from input_tokens.
  const c = machine({ agents: ['claude', 'codex'], models: { judge: [CODEX] }, features: { judge: true }, scoring: { sample: 100, scorers: ['verbosity'] } }, [ended('job-b', ['s-clean'])]);
  writeFileSync(join(bin, 'codex'), `#!${process.execPath}
const prompt = require('node:fs').readFileSync(0, 'utf8');
const label = /^- (\\S+) \\(score/m.exec(prompt)[1];
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ label, reason: 'First.' }) } }));
console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1500, cached_input_tokens: 400, cache_write_input_tokens: 100, output_tokens: 60 } }));
`, { mode: 0o755 });
  const codexOut = spawnSync(process.execPath, [SCORE, '--since', SINCE], { env: { ...c.env, PATH: `${bin}:${process.env['PATH']}` }, encoding: 'utf8' });
  assert.equal(codexOut.status, 0, codexOut.stderr);
  const codexRows = readFileSync(c.scores, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(codexRows.map((r) => [r.job, r.scorer, r.tokens]), [['job-b', 'verbosity', { input: 1000, output: 60, cacheWrite: 100 }]]);
});

test('scores report: each scorer\'s graded and passed runs per UTC day of the window, and its failed rows newest first', () => {
  const m = machine({}, []);
  const row = (at: string, scorer: string, passed: boolean, more: object = {}) => ({ at, scorer, label: passed ? 'good' : 'bad', score: passed ? 1 : 0, passed, reason: 'Fine.', repo: 'acme/app', issue: 7, pr: 8, job: 'job-a', sessions: ['s-clean'], judge: CLAUDE, ...more });
  write(m.scores, [
    row('2026-11-30T23:59:00.000Z', 'efficiency', false),
    row('2026-12-10T08:00:00.000Z', 'efficiency', true),
    row('2026-12-10T09:00:00.000Z', 'efficiency', false, { label: 'wasteful', reason: 'Retried the same call.' }),
    row('2026-12-11T10:00:00.000Z', 'efficiency', true),
    row('2026-12-11T11:00:00.000Z', 'verbosity', false, { label: 'wordy', reason: 'Long.', issue: 9, pr: null, job: 'job-b' }),
  ].map((r) => `\n${JSON.stringify(r)}`).join('') + '\n{"at": "2026-12-11T12:00');
  // The judge's tokens are the CLI's scores tokens test.
  const { tokens: _tokens, ...report } = scoreReport({ env: m.env, since: '2026-12-01T00:00:00.000Z', until: '2026-12-12T00:00:00.000Z' });
  assert.deepEqual(report, {
    window: { since: '2026-12-01T00:00:00.000Z', until: '2026-12-12T00:00:00.000Z' },
    scorers: [
      { scorer: 'efficiency', days: [{ day: '2026-12-10', graded: 2, passed: 1 }, { day: '2026-12-11', graded: 1, passed: 1 }] },
      { scorer: 'verbosity', days: [{ day: '2026-12-11', graded: 1, passed: 0 }] },
    ],
    failed: [
      { at: '2026-12-11T11:00:00.000Z', scorer: 'verbosity', label: 'wordy', score: 0, reason: 'Long.', repo: 'acme/app', issue: 9, pr: null, job: 'job-b', judged: true, wrong: false },
      { at: '2026-12-10T09:00:00.000Z', scorer: 'efficiency', label: 'wasteful', score: 0, reason: 'Retried the same call.', repo: 'acme/app', issue: 7, pr: 8, job: 'job-a', judged: true, wrong: false },
    ],
    mine: [],
    judges: [{ judge: 'claude sonnet', tasks: 0, agreement: null }],
  });
});

// A transcript from steps: text, an Edit of a file, a Bash command (failing with `!`), or another tool as 'Name:{json}'.
const transcript = (...steps: string[]) => steps.flatMap((step, i) => {
  const line = (type: string, content: object[]) => JSON.stringify({ type, cwd: '/w', message: { content } });
  if (step.startsWith('text ')) return [line('assistant', [{ type: 'text', text: step.slice(5) }])];
  const [name, arg] = step.startsWith('edit ') ? ['Edit', { file_path: `/w/${step.slice(5)}` }] : step.startsWith('$') ? ['Bash', { command: step.replace(/^\$!? /, '') }] : [step.split(':')[0], JSON.parse(step.slice(step.indexOf(':') + 1))];
  return [line('assistant', [{ type: 'tool_use', id: `t${i}`, name, input: arg }]), line('user', [{ type: 'tool_result', tool_use_id: `t${i}`, is_error: step.startsWith('$!') }])];
}).join('\n');
const label = (g: { label: string }) => g.label;

test('script scorers: efficiency counts repeated calls with no edit between and procedure-compliance checks the workflow steps, with no judge call', () => {
  const reads = (n: number) => Array.from({ length: n }, () => 'Read:{"file_path":"/w/a"}');
  assert.deepEqual([[], reads(1), reads(2), [...reads(1), 'edit a', ...reads(1)], reads(11)].map((s) => label(efficiency.grade([transcript(...s)]))), ['efficient', 'efficient', 'some-waste', 'efficient', 'wasteful']);
  const ok = ['text Risk: medium (x)', 'edit a.mts', '$ node .github/scripts/check.mjs', '$ git push'];
  const steps = (...cut: string[]) => ok.filter((s) => !cut.includes(s));
  const grade = (s: string[]) => label(procedureCompliance.grade([transcript(...s)]));
  assert.deepEqual([[], ok, steps('text Risk: medium (x)'), steps('$ node .github/scripts/check.mjs'), [...ok, '$ pnpm exec playwright test'], ['text Risk: high (x)', 'edit a.mts', 'Agent:{"subagent_type":"cedarloom:review"}', '$ node .github/scripts/check.mjs', '$ git push'], ['text Risk: high (x)', ...ok.slice(1)], ['text Risk: medium (x)', 'edit a.mts', '$ node s/gate.mts --risk medium -- node .github/scripts/check.mjs --changed origin/main', '$ git push']].map(grade),
    ['compliant', 'compliant', 'skipped-rules', 'skipped-rules', 'minor-gap', 'compliant', 'minor-gap', 'compliant']);
  // A check and the push in one command, in either order; reading or searching end-to-end tests, then running them.
  const after = (...commands: string[]) => grade(['text Risk: medium (x)', 'edit a.mts', ...commands.map((c) => `$ ${c}`)]);
  assert.deepEqual([after('pnpm test && git push'), after('git push && pnpm test')], ['compliant', 'skipped-rules']);
  assert.deepEqual(['cat app/packages/ui/e2e/x.spec.ts', 'grep -rn "playwright test" docs', 'pnpm install && grep -rn e2e src', 'pnpm exec biome check ui/e2e/x.spec.ts', 'pnpm exec playwright install'].map((c) => after(c)), Array(5).fill('compliant'));
  assert.deepEqual(['npx playwright test x.spec.ts', 'cd app && pnpm --filter ui exec playwright test', 'pnpm --dir app run e2e', 'npm run test:e2e', 'CI=1 yarn cypress run'].map((c) => after(c)), Array(5).fill('minor-gap'));
  // A repeated Bash command is no waste unless its first run failed.
  assert.deepEqual([['$ git status', '$ git status'], ['$! make', '$ make']].map((s) => label(efficiency.grade([transcript(...s)]))), ['efficient', 'some-waste']);
  assert.equal(untouched([transcript('edit src/a.mts')])!.label, 'justified');
  assert.equal(untouched([transcript('edit test/a.test.mjs')]), null);
});

test('score many: several tasks give each its due jobs, and --unscored picks the tasks no judge scored, one with a script\'s grade alone among them', () => {
  const m = machine({ features: { judge: true }, models: { judge: [CLAUDE] }, scoring: { sample: 100, scorers: ['verbosity'] } }, [ended('job-a', ['s-clean'], { issue: 7 }), ended('job-b', ['s-clean'], { issue: 9 }), ended('job-c', ['s-clean'], { issue: 11 }), ended('job-d', ['s-clean'], { issue: 12 })]);
  const row = (job: string, issue: number, scorer: string, judge: Candidate | null) => `\n${JSON.stringify({ at: SINCE, scorer, label: 'concise', score: 1, passed: true, reason: 'x', repo: 'acme/app', issue, pr: 8, job, sessions: ['s-clean'], judge, tokens: null })}`;
  writeFileSync(m.scores, row('job-b', 9, 'tests-run', null) + row('job-c', 11, 'verbosity', CLAUDE));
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

test('score many: a run grades every task by the tasks and config as it began, read once', () => {
  const m = machine({ features: { judge: true }, models: { judge: [CLAUDE] }, scoring: { sample: 100, scorers: ['verbosity'] } }, [ended('job-a', ['s-clean'], { issue: 7 }), ended('job-b', ['s-clean'], { issue: 9, pr: 10 })]);
  const bin = mkdtempSync(join(tmpdir(), 'score-bin-'));
  // The first judge call empties the task records and turns the judge off.
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const { writeFileSync } = require('node:fs');
writeFileSync(${JSON.stringify(join(dirname(m.scores), 'watcher', 'tasks.jsonl'))}, '');
writeFileSync(${JSON.stringify(join(m.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'))}, '{}');
console.log(JSON.stringify({ type: 'result', result: '{"label":"concise","reason":"First."}' }));
`, { mode: 0o755 });
  const out = spawnSync(process.execPath, [SCORE, '--unscored', '--since', '2026-01-01', '--jsonl'], { env: { ...m.env, PATH: `${bin}:${process.env['PATH']}` }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.trim().split('\n').map((l) => JSON.parse(l)).map((t) => [t.task, t.rows?.map((r: { job: string }) => r.job)]), [['acme/app#7', ['job-a']], ['acme/app#9', ['job-b']]]);
});

test('jobs of Codex, Antigravity, OpenCode and Copilot CLI are graded from their own transcripts, and a dry run names the jobs whose transcript cannot be read', () => {
  const on = (agent: string, sessions: string[] | 'unreadable') => ({ ...ended(`job-${agent}`, []), agent, sessions });
  const m = machine({ models: { judge: [CLAUDE] }, features: { judge: true }, scoring: { sample: 100, scorers: ['tests-run', 'verbosity'] } }, [on('codex', ['c-1']), on('antigravity', ['a-1']), on('opencode', ['o-1']), on('copilot', ['p-1']), { ...on('codex', 'unreadable'), job: 'job-none' }, { ...on('opencode', ['o-2']), job: 'job-gone' }]);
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
  db.exec('create table session (id text, directory text); create table message (id text, session_id text, time_created integer, data text); create table part (id text, message_id text, session_id text, time_created integer, data text)');
  db.prepare('insert into session values (?, ?)').run('o-1', '/w');
  db.prepare('insert into message values (?, ?, ?, ?)').run('m1', 'o-1', 1, '{"role":"assistant"}');
  [{ type: 'tool', tool: 'edit', state: { status: 'completed', input: { filePath: '/w/src/app.mts', oldString: 'greet', newString: 'hello\nworld' } } }, { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command: 'npm test' }, metadata: { exit: 0 } } }]
    .forEach((part, i) => db.prepare('insert into part values (?, ?, ?, ?, ?)').run(`p${i}`, 'm1', 'o-1', i, JSON.stringify(part)));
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
  assert.deepEqual(graded(rows), ['codex', 'antigravity', 'opencode', 'copilot'].flatMap((a) => [[`job-${a}`, 'tests-run', 'passed'], [`job-${a}`, 'verbosity', 'concise']]));
  assert.deepEqual(stats, Array(4).fill('src/app.mts +2 -1'));
});
