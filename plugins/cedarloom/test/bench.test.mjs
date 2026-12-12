import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { cellOf, harness, matrix, runSuite, suiteOf } from '../bench.mts';

const CLAUDE = { host: 'claude', model: 'opus', effort: 'high', variant: 'full' };

// A fake claude on PATH: plugin list prints none; a run prints its session, writes done unless its entry of FAKE_PLAN is fail, and
// streams 200 tokens (one message, printed twice); a cap run then streams 5000 more and ends 10 seconds later.
const FAKE = `
const { readFileSync, writeFileSync } = require('node:fs');
if (process.argv[2] === 'plugin') { process.stdout.write('[]'); process.exit(0); }
let n = 0;
try { n = Number(readFileSync(process.env.FAKE_COUNT, 'utf8')); } catch {}
writeFileSync(process.env.FAKE_COUNT, String(++n));
const plan = process.env.FAKE_PLAN.split(',')[n - 1];
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const usage = { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 50, cache_read_input_tokens: 1000 };
out({ type: 'system', subtype: 'init', session_id: 'bench-' + n });
if (plan !== 'fail') writeFileSync('done', '');
out({ type: 'assistant', message: { id: 'm' + n, usage } });
out({ type: 'assistant', message: { id: 'm' + n, usage } });
if (plan === 'cap') { out({ type: 'assistant', message: { id: 'big', usage: { input_tokens: 5000 } } }); setTimeout(() => out({ type: 'result' }), 10000); }
else out({ type: 'result', is_error: false });
`;

// A repository with one commit, a suite of one task at it checked by the file done, and the fake claude running plan.
function machine(plan, more = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bench-'));
  const repo = join(root, 'repo'), bin = join(root, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}\n${FAKE}`, { mode: 0o755 });
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'app\n');
  git('add', 'README.md');
  git('commit', '-q', '-m', 'start');
  Object.assign(process.env, { PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_PLAN: plan, FAKE_COUNT: join(root, 'count'), XDG_STATE_HOME: join(root, 'state'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
  const suite = suiteOf({ name: 'core', configurations: [CLAUDE], tasks: [{ title: 'add done', prompt: 'Add the file done.', successCriteria: ['test -f done'], startingRepoRefs: [git('rev-parse', 'HEAD')] }], ...more }, 'suite.json');
  return { repo, suite };
}

test('bench: cell metrics of a fake worker that solves 2 of 3 runs', async () => {
  const { repo, suite } = machine('pass,fail,pass');
  const cell = cellOf((await runSuite(suite, { repo, k: 3, log: () => {} })).runs);
  assert.equal(cell.passAtK, 1);
  assert.equal(cell.passHatK, 0);
  assert.deepEqual(cell.tokensPerSolved, [{ host: 'claude', account: null, tokens: 300 }]);
});

test('bench: a run stops at its token cap unsolved, without its checks', async () => {
  const { repo, suite } = machine('cap', { tokenCap: 1000 });
  const { runs: [run] } = await runSuite(suite, { repo, k: 1, log: () => {} });
  assert.equal(run.capped, true);
  assert.equal(run.solved, false);
  assert.deepEqual(run.checks, []);
});

test('bench: a variant has one layer off, ponytail, the rules or review, and the rest as full', () => {
  const user = { features: { judge: true } };
  const plugins = ['ponytail@ponytail', 'tidy@acme'];
  const full = harness('full', user, plugins, 'Fix the parser.');
  assert.deepEqual([full.user, full.plugins], [{ features: { judge: true } }, ['ponytail@ponytail', 'tidy@acme']]);
  const noPonytail = harness('no-ponytail', user, plugins, 'Fix the parser.');
  assert.deepEqual([noPonytail.user, noPonytail.plugins, noPonytail.prompt], [{ features: { judge: true } }, ['tidy@acme'], full.prompt]);
  const noRules = harness('no-rules', user, plugins, 'Fix the parser.');
  assert.deepEqual([noRules.user, noRules.plugins, noRules.prompt], [{ features: { judge: true, rules: false } }, ['ponytail@ponytail', 'tidy@acme'], full.prompt]);
  const noReview = harness('no-review', user, plugins, 'Fix the parser.');
  assert.deepEqual([noReview.user, noReview.plugins], [{ features: { judge: true } }, ['ponytail@ponytail', 'tidy@acme']]);
  assert.ok(noReview.prompt.startsWith(full.prompt) && noReview.prompt.length > full.prompt.length);
});

test('bench: the matrix of two configurations on three tasks', () => {
  const rules = { ...CLAUDE, variant: 'no-rules' };
  const run = (task, configuration, solved, input_tokens, wallMs) => ({ task, configuration, solved, error: null, account: null, tokens: { input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, wallMs });
  const suite = { name: 'core', tokenCap: 1000, configurations: [CLAUDE, rules], tasks: ['fix parser', 'add flag', 'docs'].map((title) => ({ title })) };
  const runs = [
    run('fix parser', CLAUDE, true, 200, 10_000), run('fix parser', CLAUDE, true, 200, 20_000),
    run('fix parser', rules, false, 300, 20_000), run('fix parser', rules, true, 100, 40_000),
    run('add flag', CLAUDE, false, 500, 40_000), run('add flag', CLAUDE, false, 500, 40_000),
    run('docs', CLAUDE, true, 50, 5_000), run('docs', rules, true, 70, 6_000),
  ];
  assert.equal(matrix(suite, runs), [
    'TASK        claude/opus/high/full  claude/opus/high/no-rules',
    'fix parser  2/2 200t 15s           1/2 400t 30s',
    'add flag    0/2 - 40s              -',
    'docs        1/1 50t 5s             1/1 70t 6s',
  ].join('\n'));
});
