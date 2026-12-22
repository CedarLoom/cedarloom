import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { initRepo } from '../../../packages/shared/test/git-repo.mts';

const execFileAsync = promisify(execFile);

const script = fileURLToPath(new URL('../skills/workflow/scripts/review.mts', import.meta.url));

const limitFixture = (agent: string) => fileURLToPath(new URL(`../../../packages/shared/test/fixtures/limit/${agent}.jsonl`, import.meta.url));
// agy's recorded output, and its error line, when headless it denied the command a reviewer asked for and so gave no review.
const DENIED = fileURLToPath(new URL('./fixtures/review/antigravity-denied.json', import.meta.url));
const UNOFFERED = fileURLToPath(new URL('./fixtures/review/antigravity-unoffered.json', import.meta.url));
const DENIED_LINE = 'jetski: no output produced \u2014 a tool required the "command" permission that headless mode cannot prompt for, so it was auto-denied.';
// A fake agent CLI: its model list prints the listed models, else fails, so the config takes model names as they are; at its usage
// limit it prints the agent's recorded limit output and exits 1; where its --model is unoffered, agy's recorded refusal of the model;
// where denied, agy's recorded output without a review, exiting 0; else it answers in the agent's JSON with its arguments and its stdin.
const fake = (name: string, limited: boolean, answer: string, denied = false, unoffered = '', listed: string[] = []) => `#!${process.execPath}
const { readFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'models' && ${listed.length > 0}) { console.log(${JSON.stringify(listed.map((m) => `${m}\t${m}`).join('\n'))}); process.exit(0); }
if (args[0] === 'app-server' || args[0] === 'models') process.exit(1);
if (${limited}) { process.stdout.write(readFileSync(${JSON.stringify(limitFixture(name))}, 'utf8')); process.exit(1); }
if (${JSON.stringify(unoffered)} && args.includes(${JSON.stringify(unoffered)})) { process.stdout.write(readFileSync(${JSON.stringify(UNOFFERED)}, 'utf8')); process.exit(1); }
if (${denied}) { process.stdout.write(readFileSync(${JSON.stringify(DENIED)}, 'utf8')); console.error(${JSON.stringify(DENIED_LINE)}); process.exit(0); }
const text = '${name} ' + args.join(' ') + '\\n' + readFileSync(0, 'utf8');
console.log(JSON.stringify(${answer}));
`;

// A repository with one commit on a branch past main, a user config with the given reviewers and a fake codex and agy on PATH, each
// at its usage limit where limited names it, agy without a review where denied, refusing the unoffered model and listing the listed
// ones; runs review.mts run main with the brief (a text, or a function of the repository's path that returns it) and the given
// options, with env last.
type Extra = { denied?: boolean; unoffered?: string; listed?: string[]; brief?: string | ((repo: string) => string); env?: NodeJS.ProcessEnv };
function setup(reviewers: unknown[], user: object = {}, limited: string[] = [], { denied = false, unoffered = '', listed = [], brief: text = 'Review the README change.\n', env = {} }: Extra = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'review-run-repo-'));
  const git = initRepo(repo);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(repo, 'README.md'), '# P\nchanged line\n');
  git('commit', '-qam', 'change');
  const home = mkdtempSync(join(tmpdir(), 'review-run-home-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ ...user, models: { review: reviewers } }));
  const bin = mkdtempSync(join(tmpdir(), 'review-run-bin-'));
  writeFileSync(join(bin, 'claude'), fake('claude', limited.includes('claude'), "{ type: 'result', result: text }"), { mode: 0o755 });
  writeFileSync(join(bin, 'codex'), fake('codex', limited.includes('codex'), "{ type: 'item.completed', item: { type: 'agent_message', text } }"), { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), fake('antigravity', limited.includes('antigravity'), "{ status: 'SUCCESS', response: text }", denied, unoffered, listed), { mode: 0o755 });
  const brief = join(home, 'brief.md');
  writeFileSync(brief, typeof text === 'function' ? text(repo) : text);
  return { repo, brief, env: { ...process.env, XDG_CONFIG_HOME: home, HOME: home, PATH: `${bin}${delimiter}${process.env['PATH']}`, ...env } };
}

function review(reviewers: unknown[], options = ['--risk', 'routine'], user: object = {}, limited: string[] = [], extra: Extra = {}) {
  const { repo, brief, env } = setup(reviewers, user, limited, extra);
  return spawnSync(process.execPath, [script, 'run', 'main', brief, ...options], { cwd: repo, encoding: 'utf8', env });
}

async function reviewAsync(reviewers: unknown[], options = ['--risk', 'routine'], user: object = {}, limited: string[] = [], extra: Extra = {}) {
  const { repo, brief, env } = setup(reviewers, user, limited, extra);
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [script, 'run', 'main', brief, ...options], { cwd: repo, encoding: 'utf8', env });
    return { status: 0, stdout, stderr };
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string };
    return { status: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

test('review run: a command and a Codex candidate review the brief and the diff, each with its exit code', () => {
  const { status, stdout, stderr } = review([{ command: 'echo from command; cat' }, [{ agent: 'codex', model: 'gpt-x', effort: 'high' }]]);
  assert.equal(status, 0, stderr);
  const blocks = stdout.split(/^== /m).slice(1);
  const command = blocks.find((b) => b.startsWith('command'));
  const codex = blocks.find((b) => b.startsWith('codex'));
  assert.match(command!, /^command `echo from command; cat`: exit 0\nfrom command\nReview the README change\.\n\ndiff --git a\/README\.md b\/README\.md\n[\s\S]*\n\+changed line\n$/);
  assert.match(codex!, /^codex gpt-x high: exit 0\ncodex exec [^\n]*-m gpt-x [^\n]*\nReview the README change\.\n\ndiff --git [\s\S]*\+changed line\n$/);
});

test('review run skip: --skip codex hands a reviewer to its next candidate; a reviewer with none left exits 2', () => {
  const both = review([[{ agent: 'codex', model: 'gpt-x', effort: 'high' }, { agent: 'claude', model: 'opus', effort: 'high' }]], ['--risk', 'routine', '--skip', 'codex']);
  assert.equal(both.status, 0, both.stderr);
  assert.match(both.stdout, /^== claude opus high: review agent, run it as a subagent$/m);
  assert.doesNotMatch(both.stdout, /codex/);
  const none = review([[{ agent: 'claude', model: 'opus', effort: 'high' }]], ['--risk', 'routine', '--skip', 'claude']);
  assert.equal(none.status, 2, none.stdout);
  assert.match(none.stderr, /no candidate left past --skip claude/);
  const codexOnly = review([[{ agent: 'codex', model: 'gpt-x', effort: 'high' }]], ['--risk', 'routine', '--skip', 'codex']);
  assert.equal(codexOnly.status, 2, codexOnly.stdout);
  assert.match(codexOnly.stderr, /no candidate left past --skip codex/);
  const unrunnable = review([[{ agent: 'codex', model: 'gpt-x', effort: 'high' }, { agent: 'opencode', model: 'openai/gpt-x' }]], ['--risk', 'routine', '--skip', 'codex']);
  assert.equal(unrunnable.status, 2, unrunnable.stdout);
  assert.match(unrunnable.stderr, /no candidate left past --skip codex/);
});

test('review run: models.review whose every candidate the loader skipped exits 2, as no review ran', () => {
  const none = review([[{ agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' }]]);
  assert.equal(none.status, 2, none.stdout);
  assert.match(none.stderr, /models\.review names no reviewer of routine work: no review ran/);
});

test('review run skip: --skip of one candidate hands only its reviewer over; another reviewer on that agent keeps its own', () => {
  const reviewers = [[{ agent: 'antigravity', model: 'gemini-a' }, { agent: 'claude', model: 'opus', effort: 'high' }], [{ agent: 'antigravity', model: 'gemini-b' }]];
  const { status, stdout, stderr } = review(reviewers, ['--risk', 'routine', '--skip', 'antigravity gemini-a']);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^== claude opus high: review agent, run it as a subagent$/m);
  assert.match(stdout, /^== antigravity gemini-b: exit 0$/m);
  assert.doesNotMatch(stdout, /gemini-a/);
  const typo = review(reviewers, ['--risk', 'routine', '--skip', 'antigravity gemini-c']);
  assert.equal(typo.status, 2, typo.stdout);
  assert.match(typo.stderr, /^--skip antigravity gemini-c: names no agent and no candidate of the routine reviewers$/m);
  // A grade's row on the session's agent, which the call names as a review agent, skipped by that name.
  const graded = review(['frontier'], ['--risk', 'routine', '--skip', 'claude opus high'], { agents: ['claude', 'codex'] });
  assert.equal(graded.status, 0, graded.stderr);
  assert.match(graded.stdout, /^== codex [^\n]*: exit 0$/m);
  assert.doesNotMatch(graded.stdout, /claude opus high/);
  const gradeLeft = review(['frontier'], ['--risk', 'routine', '--skip', 'claude opus high']);
  assert.equal(gradeLeft.status, 2, gradeLeft.stdout);
  assert.match(gradeLeft.stderr, /no candidate left past --skip claude opus high/);
});

test('review run skip: a synthesized session grade row is accepted and excluded by its printed name', () => {
  const single = review(['frontier'], ['--risk', 'routine', '--agent', 'codex', '--skip', 'codex gpt-6.2-sol high']);
  assert.equal(single.status, 0, single.stderr);
  assert.match(single.stdout, /^== claude opus high: exit 0$/m);
  assert.doesNotMatch(single.stdout, /codex gpt-6\.2-sol high/);
  const paired = review(
    ['frontier', [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }, { agent: 'antigravity', model: 'gemini-x' }]],
    ['--risk', 'routine', '--agent', 'codex', '--skip', 'codex gpt-6.2-sol high'],
  );
  assert.equal(paired.status, 0, paired.stderr);
  assert.match(paired.stdout, /^== claude opus high: exit 0$/m);
  assert.match(paired.stdout, /^== antigravity gemini-x: exit 0$/m);
  assert.doesNotMatch(paired.stdout, /codex gpt-6\.2-sol high/);
  const exhausted = review(['frontier'], ['--risk', 'routine', '--agent', 'codex', '--skip', 'codex gpt-6.2-sol high', '--skip', 'claude opus high']);
  assert.equal(exhausted.status, 2, exhausted.stdout);
  assert.match(exhausted.stderr, /no candidate left past --skip codex gpt-6\.2-sol high, claude opus high/);
  const unknown = review(['frontier'], ['--risk', 'routine', '--agent', 'codex', '--skip', 'codex gpt-unknown high']);
  assert.equal(unknown.status, 2, unknown.stdout);
  assert.match(unknown.stderr, /^--skip codex gpt-unknown high: names no agent and no candidate of the routine reviewers$/m);
  // Skipping one Antigravity grade row keeps the remaining row on Antigravity; skipping both hands over to Claude.
  const firstSkipped = review(['frontier'], ['--risk', 'routine', '--agent', 'antigravity', '--skip', 'antigravity gemini-4-neon-high']);
  assert.equal(firstSkipped.status, 0, firstSkipped.stderr);
  assert.match(firstSkipped.stdout, /^== antigravity claude-opus-5-5-high: review agent, run it as a subagent$/m);
  assert.doesNotMatch(firstSkipped.stdout, /gemini-4-neon-high/);
  const bothSkipped = review(['frontier'], ['--risk', 'routine', '--agent', 'antigravity', '--skip', 'antigravity gemini-4-neon-high', '--skip', 'antigravity claude-opus-5-5-high']);
  assert.equal(bothSkipped.status, 0, bothSkipped.stderr);
  assert.match(bothSkipped.stdout, /^== claude opus high: exit 0$/m);
  assert.doesNotMatch(bothSkipped.stdout, /gemini-4-neon-high|claude-opus-5-5-high/);
});

test('review run skip: an OpenCode routed grade pick round-trips through --skip', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'moonshotai/Kimi-K3.1-Pro' }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const env = {
    OPENROUTER_API_KEY: '', DEEPSEEK_API_KEY: '', MOONSHOT_API_KEY: '', ZHIPU_API_KEY: '', MINIMAX_API_KEY: '', DASHSCOPE_API_KEY: '', MISTRAL_API_KEY: '',
    OPENAI_COMPATIBLE_BASE_URL: `http://127.0.0.1:${port}/v1`,
  };
  try {
    const picked = await reviewAsync(['frontier'], ['--risk', 'routine', '--agent', 'opencode'], {}, [], { env });
    assert.equal(picked.status, 0, picked.stderr);
    assert.match(picked.stdout, /^== opencode openai-compatible\/moonshotai\/Kimi-K3\.1-Pro: review agent, run it as a subagent$/m);
    const skipped = await reviewAsync(
      ['frontier'],
      ['--risk', 'routine', '--agent', 'opencode', '--skip', 'opencode openai-compatible/moonshotai/Kimi-K3.1-Pro'],
      {}, [], { env },
    );
    assert.equal(skipped.status, 0, skipped.stderr);
    assert.match(skipped.stdout, /^== claude opus high: exit 0$/m);
    assert.doesNotMatch(skipped.stdout, /Kimi-K3\.1-Pro/);
    const paired = await reviewAsync(
      ['frontier', [{ agent: 'opencode', model: 'openai-compatible/moonshotai/Kimi-K3.1-Pro' }, { agent: 'antigravity', model: 'gemini-x' }]],
      ['--risk', 'routine', '--agent', 'opencode', '--skip', 'opencode openai-compatible/moonshotai/Kimi-K3.1-Pro'],
      {}, [], { env },
    );
    assert.equal(paired.status, 0, paired.stderr);
    assert.match(paired.stdout, /^== claude opus high: exit 0$/m);
    assert.match(paired.stdout, /^== antigravity gemini-x: exit 0$/m);
    assert.doesNotMatch(paired.stdout, /Kimi-K3\.1-Pro/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('review run usage limit: a candidate at its usage limit hands its reviewer to the next candidate', () => {
  const { status, stdout, stderr } = review([[{ agent: 'codex', model: 'gpt-x', effort: 'high' }, { agent: 'antigravity', model: 'gemini-x' }]], ['--risk', 'routine'], {}, ['codex']);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^== codex gpt-x high: skipped at its usage limit, resets \d{4}-\d\d-\d\dT/m);
  assert.match(stdout, /^== antigravity gemini-x: exit 0\nantigravity --output-format json --mode plan --model gemini-x -p /m);
  assert.match(stdout, /^skipped at the usage limit: codex gpt-x high \(resets \d{4}-/m);
});

test('review run usage limit: with every candidate at its usage limit the run passes and names each skipped one', () => {
  const { status, stdout, stderr } = review([[{ agent: 'codex', model: 'gpt-x', effort: 'high' }], [{ agent: 'antigravity', model: 'gemini-x' }]], ['--risk', 'routine'], {}, ['codex', 'antigravity']);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^skipped at the usage limit: (?=.*codex gpt-x high \(resets )(?=.*antigravity gemini-x \(resets ).*$/m);
});

test('review run unoffered model: a candidate whose agent does not offer its model now hands over to the next, on the same agent too', () => {
  const reviewers = [[{ agent: 'antigravity', model: 'gemini-x' }, { agent: 'antigravity', model: 'claude-x' }]];
  const { status, stdout, stderr } = review(reviewers, ['--risk', 'routine'], {}, [], { unoffered: 'gemini-x' });
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^== antigravity gemini-x: skipped, its agent does not offer the model now$/m);
  assert.match(stdout, /^== antigravity claude-x: exit 0\nantigravity --output-format json --mode plan --model claude-x -p /m);
  assert.match(stdout, /^skipped as its agent does not offer the model now: antigravity gemini-x$/m);
});

test('review run unlisted model: a candidate whose model its agent\'s list leaves out runs nothing and hands over, and the other reviewers run', () => {
  const reviewers = [[{ agent: 'antigravity', model: 'gemini-x' }, { agent: 'antigravity', model: 'claude-x' }], { command: 'echo ok' }];
  const { status, stdout, stderr } = review(reviewers, ['--risk', 'routine'], {}, [], { listed: ['claude-x'] });
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^== antigravity gemini-x: skipped, its agent does not offer the model now$/m);
  assert.match(stdout, /^== antigravity claude-x: exit 0\nantigravity --output-format json --mode plan --model claude-x -p /m);
  assert.doesNotMatch(stdout, /--model gemini-x -p /);
  assert.match(stdout, /^ok$/m);
});

test('review run unlisted model: an Antigravity session\'s own candidate whose model agy leaves out hands over to its next one', () => {
  const reviewers = [[{ agent: 'antigravity', model: 'gemini-x' }, { agent: 'antigravity', model: 'claude-x' }]];
  const { status, stdout, stderr } = review(reviewers, ['--risk', 'routine', '--agent', 'antigravity'], {}, [], { listed: ['claude-x'] });
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^== antigravity gemini-x: skipped, its agent does not offer the model now$/m);
  assert.match(stdout, /^== antigravity claude-x: review agent, run it as a subagent$/m);
  assert.doesNotMatch(stdout, /^== antigravity gemini-x: review agent/m);
});

test('review run failure: a reviewer that exits non-zero fails the call, its errors printed', () => {
  const { status, stdout } = review([{ command: 'cat >/dev/null; echo quota gone >&2; exit 3' }, [{ agent: 'codex', model: 'gpt-x', effort: 'high' }]]);
  assert.equal(status, 1);
  assert.match(stdout, /^== command `cat >\/dev\/null; echo quota gone >&2; exit 3`: exit 3\n-- stderr\nquota gone\n/m);
  assert.match(stdout, /^== codex gpt-x high: exit 0$/m);
});

test('review run: fix rounds by risk: a second routine or elevated fix round exits 2 and names the limit, a critical one runs, a third none', () => {
  const reviewers = [{ command: 'echo reviewed; cat >/dev/null' }];
  for (const risk of ['routine', 'elevated']) {
    const { status, stderr, stdout } = review(reviewers, ['--risk', risk, '--round', '2', '--blocking-fixed']);
    assert.deepEqual([status, stdout], [2, ''], risk);
    assert.match(stderr, new RegExp(`fix round 2 is past the 1 a ${risk} change allows`));
  }
  assert.equal(review(reviewers, ['--risk', 'critical', '--round', '2']).status, 0);
  assert.match(review(reviewers, ['--risk', 'critical', '--round', '3']).stderr, /fix round 3 is past the 2 a critical change allows/);
  // No risk class is a usage error.
  assert.equal(review(reviewers, []).status, 2);
});

test('review run: the gates come from flow.gates of the config: more rounds, a recheck never, no review at all', () => {
  const reviewers = [{ command: 'echo reviewed; cat >/dev/null' }];
  const gates = (routine: object) => ({ flow: { gates: { routine } } });
  assert.equal(review(reviewers, ['--risk', 'routine', '--round', '2', '--blocking-fixed'], gates({ fixRounds: 2 })).status, 0);
  const never = review(reviewers, ['--risk', 'routine', '--round', '1', '--blocking-fixed'], gates({ recheck: 'never' }));
  assert.deepEqual([never.status, never.stdout], [2, '']);
  assert.match(never.stderr, /a routine change gets no recheck \(flow\.gates\.routine\.recheck is never\)/);
  for (const round of ['0', '1']) assert.match(review(reviewers, ['--risk', 'routine', '--round', round, '--blocking-fixed'], gates({ review: 0, recheck: 'always' })).stderr, /a routine change gets no review \(flow\.gates\.routine\.review is 0\)/, round);
});

test('review run: recheck only after blocking: a routine recheck runs after a fix round that fixed a Blocking finding or rejected a finding, else exits 2; a critical one always runs', () => {
  const reviewers = [{ command: 'echo reviewed; cat >/dev/null' }];
  const without = review(reviewers, ['--risk', 'routine', '--round', '1']);
  assert.equal(without.status, 2);
  assert.equal(review(reviewers, ['--risk', 'routine', '--round', '1', '--blocking-fixed']).status, 0);
  assert.equal(review(reviewers, ['--risk', 'routine', '--round', '1', '--rejected']).status, 0);
  assert.equal(review(reviewers, ['--risk', 'critical', '--round', '1']).status, 0);
});

test('empty gemini review fails the step: agy that ends headless without a review, exit 0, fails the call with its output', () => {
  const { status, stdout } = review([[{ agent: 'antigravity', model: 'gemini-x' }]], ['--risk', 'routine'], {}, [], { denied: true });
  assert.equal(status, 1);
  assert.match(stdout, /^== antigravity gemini-x: exit 0 without a review\n\{.*"denied_actions":\[\{"action":"command"/m);
  assert.match(stdout, /^-- stderr\njetski: no output produced/m);
});

// The real agy on this machine, signed in, which the run bills: only when CEDARLOOM_AGY_TEST names its model. A hung agy waits for
// the run's interrupt, which stops review.mts's process group, agy too: a timeout here would stop review.mts alone.
const AGY_MODEL = process.env['CEDARLOOM_AGY_TEST'];
test('gemini reviewer reads its brief headless: a brief that asks for a file of the repository and a command still gets a review', { skip: AGY_MODEL ? false : 'set CEDARLOOM_AGY_TEST to a Gemini model, such as gemini-4-neon-high, with agy signed in, to run it' }, () => {
  // As a session's brief does: it names the repository, whose files lie outside the review's folder, and a command to run there.
  const brief = (repo: string) => `Review brief. Repository: ${repo}. Step 1: read README.md in that repository in full. Step 2: run \`git -C ${repo} log -1 --format=%s\` and quote its output. Step 3: quote the line the diff adds.\n`;
  const { status, stdout, stderr } = review([[{ agent: 'antigravity', model: AGY_MODEL }]], ['--risk', 'routine'], {}, [], { brief, env: { HOME: process.env['HOME'], PATH: process.env['PATH'] } });
  assert.equal(status, 0, stdout + stderr);
  const block = stdout.split(/^== /m).find((b) => b.startsWith(`antigravity ${AGY_MODEL}: exit 0\n`));
  assert.ok(block, stdout);
  assert.match(block, /changed line/);
});
