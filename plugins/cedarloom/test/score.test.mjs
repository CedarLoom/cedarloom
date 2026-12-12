import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lint, scorerOf } from '../lint.mts';
import { condense, judgeOf, score } from '../score.mts';

const FIXTURES = fileURLToPath(new URL('fixtures/score', import.meta.url));
const SINCE = '2026-01-01T00:00:00.000Z';
const now = () => new Date('2026-12-12T10:00:00.000Z');
const ended = (job, sessions, host = 'claude') => ({ at: '2026-12-11T09:00:00.000Z', repo: 'acme/app', issue: 7, pr: 8, event: 'ended', job, kind: 'build', start: '2026-12-11T08:00:00.000Z', exitAt: null, outcome: null, runtime: 'plain', host, model: 'opus', effort: 'high', tokens: null, sessions, calls: null });

// A machine with the user config, the watcher's task events and the fixture transcripts as Claude Code's config folder.
function machine(config, events) {
  const root = mkdtempSync(join(tmpdir(), 'score-'));
  const env = { PATH: process.env.PATH, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), CLAUDE_CONFIG_DIR: FIXTURES };
  for (const [file, text] of [[join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify(config)], [join(root, 'state', 'cedarloom', 'watcher', 'tasks.jsonl'), events.map((e) => `\n${JSON.stringify(e)}`).join('')]]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  mkdirSync(join(root, 'project'));
  return { env, project: join(root, 'project'), scores: join(root, 'state', 'cedarloom', 'scores.jsonl') };
}

test('a scorer file is read in the Open Factory Spec shape, and lint names what breaks it', () => {
  const { scorer, findings } = scorerOf('efficiency', readFileSync(fileURLToPath(new URL('../scorers/efficiency/scorer.md', import.meta.url)), 'utf8'));
  assert.deepEqual(findings, []);
  assert.deepEqual(scorer.labels.map(({ value, score }) => [value, score]), [['efficient', 1], ['some-waste', 0.5], ['wasteful', 0]]);
  assert.deepEqual([scorer.name, scorer.passingScore, scorer.samplingRate], ['efficiency', 0.5, 100]);
  const root = mkdtempSync(join(tmpdir(), 'scorer-'));
  mkdirSync(join(root, 'scorers', 'bad'), { recursive: true });
  writeFileSync(join(root, 'scorers', 'bad', 'scorer.md'), '---\nname: bad\nscopeMode: task\nweight: 2\nlabels:\n  - value: good\n    score: 2\n  - value: good\n    score: 0\npassingScore: 0.5\n---\n');
  assert.deepEqual(lint(root).findings.map((f) => `${f.rule} ${f.file}:${f.line} ${f.message}`), [
    'scorer-key scorers/bad/scorer.md:4 weight is no scorer front matter key',
    'scorer-value scorers/bad/scorer.md:5 label good: score must be a number from 0 to 1',
    'scorer-value scorers/bad/scorer.md:5 label values must differ',
    'scorer-value scorers/bad/scorer.md:null the rubric, the text after the front matter, is empty',
  ]);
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
  const m = machine({ features: { judge: true }, scoring: { sample: 100, scorers: ['efficiency'] } }, [ended('job-a', ['s-clean']), ended('job-b', ['s-errors']), ended('job-c', ['s-meta'])]);
  // A fake judge: a run with a failed call is wasteful.
  const judge = (c, prompt) => `Graded.\n{"label": "${/^error /m.test(prompt) ? 'wasteful' : 'efficient'}", "reason": "Read\\u0007 the calls."}`;
  const rows = score({ env: m.env, project: m.project, since: SINCE, judge, now, log: () => {} });
  const row = (job, sessions, label, s) => ({ at: '2026-12-12T10:00:00.000Z', scorer: 'efficiency', label, score: s, reason: 'Read  the calls.', passed: s >= 0.5, repo: 'acme/app', issue: 7, pr: 8, job, sessions, judge: { host: 'claude', model: 'sonnet', effort: 'medium' } });
  const expected = [row('job-a', ['s-clean'], 'efficient', 1), row('job-b', ['s-errors'], 'wasteful', 0), row('job-c', ['s-meta'], 'wasteful', 0)];
  assert.deepEqual(rows, expected);
  assert.deepEqual(readFileSync(m.scores, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), expected);
  assert.deepEqual(score({ env: m.env, project: m.project, since: SINCE, judge, now, log: () => {} }), []);
});

test('the judge switch: off grades nothing; on, the light role\'s other vendor grades the sampled jobs by the chosen scorers', () => {
  const answer = () => '{"label": "concise", "reason": "Short."}';
  const jobs = ['job-1', 'job-2', 'job-3', 'job-4'].map((j) => ended(j, ['s-clean']));
  const off = machine({}, jobs);
  assert.deepEqual(score({ env: off.env, project: off.project, since: SINCE, judge: answer, now, log: () => {} }), []);
  assert.equal(existsSync(off.scores), false);
  const on = machine({ hosts: ['claude', 'codex'], features: { judge: true }, scoring: { sample: 50, scorers: ['verbosity'] } }, jobs);
  const rows = score({ env: on.env, project: on.project, since: SINCE, judge: answer, now, log: () => {} });
  assert.deepEqual(rows.map((r) => [r.job, r.scorer, r.label, `${r.judge.host} ${r.judge.model}`]), [['job-2', 'verbosity', 'concise', 'codex gpt-6.1-terra'], ['job-4', 'verbosity', 'concise', 'codex gpt-6.1-terra']]);
  const light = { candidates: [{ host: 'claude', model: 'sonnet', effort: 'medium' }, { host: 'codex', model: 'gpt-y', effort: 'medium' }] };
  assert.deepEqual(judgeOf(light, 'codex'), { host: 'claude', model: 'sonnet', effort: 'medium' });
});
