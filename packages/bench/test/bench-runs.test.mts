import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { resolveConfig } from '@cedarloom/config/config';
import { withLockAsync } from '@cedarloom/shared/lock';
import type { Risk } from '@cedarloom/shared/ranks';
import { clean, readsAnswer, rescore } from '../src/grade.mts';
import { estimateOf, keptLines, promote, type Current, type Role } from '../src/report.mts';
import { configFolder, harness, usageRoom } from '../src/harness.mts';
import { partsOf } from '../src/measures.mts';
import { readied, runSuite } from '../src/run.mts';
import { riskOf, withPicks } from '../src/suite.mts';
import { suiteOf, type Suite } from '@cedarloom/watcher/bench-suite';
import { labelOf, type Configuration, type Reviewer, type Run } from '@cedarloom/watcher/bench-lines';
import { CLAUDE, BENCH, machine, fakeCodex, widget, widgetHome } from './bench-env.mts';

test('bench kept runs: a failed check\'s exit status and output are read back from the run\'s kept folder, which the report lists and bench clean removes after 14 days', async () => {
  const { repo, suite, lines } = machine('fail');
  // The check captures its output and prints nothing of its own when it fails.
  suite.tasks[0]!.successCriteria = ['out=$(echo not found; false) && echo "$out"'];
  await runSuite(suite, { repo, k: 1, log: () => {} });
  const [run] = lines();
  assert.ok(run?.trial);
  const trials = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench-trials', 'core');
  assert.equal(readFileSync(join(trials, run.trial, 'checks.txt'), 'utf8'), '$ out=$(echo not found; false) && echo "$out"\nexit 1\nnot found\n');
  assert.deepEqual(keptLines(lines(), process.env), [`add done claude/opus/high/full run 1: unsolved: ${join(trials, run.trial)}`]);
  writeFileSync(join(trials, '..', '.DS_Store'), '');
  assert.equal(clean(process.env, new Date()), 0);
  const old = new Date(Date.now() - 15 * 86_400_000);
  utimesSync(join(trials, run.trial), old, old);
  assert.equal(clean(process.env, new Date()), 1);
  assert.equal(existsSync(join(trials, run.trial)), false);
  assert.deepEqual(keptLines(lines(), process.env), []);
});

test('bench agent error: a run whose agent ends with an error is recorded with its reason and the suite goes on', async () => {
  const { repo, suite, lines } = machine('error,pass');
  const { runs, stopped } = await runSuite(suite, { repo, k: 2, log: () => {} });
  assert.equal(stopped, null);
  assert.deepEqual(runs.map((r) => [r.error, r.solved]), [['claude ended with an error: boom', false], [null, true]]);
  assert.equal(lines().length, 2);
});

test('bench lock: a suite run is refused while another holds the bench lock', async () => {
  const { repo, suite } = machine('pass');
  const lock = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench-run.lock');
  mkdirSync(dirname(lock), { recursive: true });
  await withLockAsync(lock, () => assert.rejects(runSuite(suite, { repo, k: 1, log: () => {} }), /bench-run\.lock: held by PID/));
  assert.equal(existsSync(join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench.jsonl')), false);
});

test('bench stop: a run at its usage limit ends its agent\'s runs while another agent\'s go on, and an agent the watcher holds at its limit is refused', async () => {
  const { repo, suite, lines } = machine('limit,pass');
  const user = fakeCodex();
  const codex: Configuration = { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high', variant: 'full' };
  try {
    const { stopped } = await runSuite({ ...suite, configurations: [CLAUDE, codex] }, { repo, k: 2, log: () => {} });
    assert.equal(stopped, "add done claude/opus/high/full run 1: claude ended with an error: You've hit your limit · resets 3pm");
    assert.deepEqual(lines().map((l) => [l.configuration.agent, l.solved]), [['claude', false], ['codex', true], ['codex', true]]);
    const limits = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'watcher', 'limits.json');
    mkdirSync(dirname(limits), { recursive: true });
    writeFileSync(limits, JSON.stringify({ claude: '2999-01-01T00:00:00.000Z' }));
    const { runs, refused } = await runSuite({ ...suite, configurations: [CLAUDE] }, { repo, k: 1, log: () => {} });
    assert.deepEqual([runs.length, refused.get('claude/opus/high/full')], [0, 'claude is at its usage limit until 2999-01-01T00:00:00.000Z']);
    writeFileSync(limits, JSON.stringify({ codex: '2999-01-01T00:00:00.000Z' }));
    const reviewed: Configuration = { ...CLAUDE, flow: 'builtin/implement-review', review: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' } };
    const held = await runSuite({ ...suite, configurations: [reviewed] }, { repo, k: 1, log: () => {} });
    assert.deepEqual([held.runs.length, [...held.refused.values()]], [0, ['codex is at its usage limit until 2999-01-01T00:00:00.000Z']]);
  } finally { rmSync(user); }
});

test('bench usage room: a configuration whose model runs out of room starts no further try, and the others go on', async () => {
  const { repo, suite, lines } = machine('held,pass,pass');
  process.env['FAKE_WATCHER'] = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'watcher');
  const { stopped } = await runSuite({ ...suite, configurations: [CLAUDE, { ...CLAUDE, model: 'sonnet' }] }, { repo, k: 2, log: () => {} });
  assert.deepEqual(lines().map((l) => [l.configuration.model, l.solved]), [['opus', true], ['sonnet', true], ['sonnet', true]]);
  assert.equal(stopped, 'claude/opus/high/full: claude is at its usage limit until 2999-01-01T00:00:00.000Z');
});

test('bench usage room: an account at its usage line has no room, as for the watcher, nor one whose room the running workers use up', () => {
  const state = mkdtempSync(join(tmpdir(), 'bench-room-')), watcher = join(state, 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const now = Date.parse('2026-12-24T12:00:00Z'), config = resolveConfig({ project: null, skipProject: true });
  const room = (pct: number) => usageRoom(config, { XDG_STATE_HOME: state }, ['claude'], () => now, () => ({ state: 'on', agents: [{ agent: 'claude', reader: 'fake', state: 'read', accounts: [{ agent: 'claude', id: '1', active: true, status: 'ok', disabled: false, age: 0, five: { pct, resetsAt: now + 4 * 3_600_000 }, seven: { pct: 10, resetsAt: now + 86_400_000 }, models: {} }] }] }))([{ agent: 'claude', model: 'opus' }]);
  assert.equal(room(50), undefined);
  assert.match(room(99)!, /^no usage room for claude: every claude account at its 5-hour line/);
  // At 10 points per worker-hour, a worker needs 20 points for the watcher's two hours: 50% used leaves room for one or two, all taken.
  writeFileSync(join(watcher, 'usage-samples.json'), JSON.stringify({ claude: { reading: null, samples: Array.from({ length: 5 }, () => ({ at: now, workerHours: 1, points5: 10, points7: 0 })) } }));
  assert.equal(room(50), undefined);
  // A job set aside, one that ended and a second one of the same branch hold no slot of their own.
  const job = (branch: string, more: object = {}) => ({ agent: 'claude', repo: 'acme/widget', branch, ...more });
  const idle = [job('a'), job('a'), job('b', { handled: true }), job('c', { waitedOut: true }), job('d', { waitedOut: true })];
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(idle));
  assert.equal(room(50), undefined);
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...idle, job('e')]));
  assert.match(room(50)!, /^no usage room for claude: claude 5-hour room/);
});

test('bench stop: a run at its usage limit or signed out stops the suite, which its state file says', async () => {
  for (const [plan, said] of [['limit', "You've hit your limit · resets 3pm"], ['signedout', 'Not logged in · Please run /login']]) {
    const { repo, suite, lines } = machine(`${plan},pass`);
    const { runs, stopped } = await runSuite(suite, { repo, k: 2, log: () => {} });
    assert.equal(stopped, `add done claude/opus/high/full run 1: claude ended with an error: ${said}`);
    assert.equal(runs.length, 1);
    assert.equal(lines().length, 1);
    const state = JSON.parse(readFileSync(join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench-run.json'), 'utf8'));
    assert.deepEqual([state.suite, state.pid, state.stopped], [suite.name, process.pid, stopped]);
  }
});

test('bench risk of a task: its tag, else its suite\'s risk, else unknown', () => {
  const task = (title: string, tags: string[]) => ({ title, prompt: 'Fix it.', successCriteria: ['true'], startingRepoRefs: ['main'], tags });
  const doc = { name: 'core', configurations: [CLAUDE], tasks: [task('a', ['risk:critical']), task('b', [])] };
  const plain = suiteOf(doc, 'suite.json'), classed = suiteOf({ ...doc, risk: 'high' }, 'suite.json');
  assert.deepEqual(plain.tasks.map((t) => riskOf(t, plain)), ['critical', 'unknown']);
  assert.deepEqual(classed.tasks.map((t) => riskOf(t, classed)), ['critical', 'high']);
  assert.throws(() => suiteOf({ ...doc, risk: 'elevated' }, 'suite.json'), /risk: must be one of low, medium, high, critical/);
});

test('bench risk tag: add refuses an issue without a risk label', () => {
  const { bench } = widgetHome({ issues: { 7: { ...widget('feat: widget seven', 'M'), labels: { nodes: [{ name: 'bug' }] } } }, events: [] });
  const out = bench('add', 'acme/widget#7', '--dry-run');
  assert.equal(out.status, 1);
  assert.match(out.stderr, /acme\/widget#7 is no bench task: it has no cl:risk:<class> label/);
});

test('bench isolation: a run sees no forge token and no gh entry of the user config folder, and has its own state, data and cache folders', async () => {
  const { repo, suite, lines } = machine('pass,pass');
  const config = mkdtempSync(join(tmpdir(), 'bench-user-config-'));
  for (const name of ['gh', 'git', 'cedarloom']) mkdirSync(join(config, name));
  const user = join(config, 'cedarloom', 'cedarloom.json'), yours = '{"flow":{"gates":{"high":{"fixRounds":3}}}}';
  writeFileSync(user, yours);
  const seen = join(mkdtempSync(join(tmpdir(), 'bench-seen-')), 'seen.json'), tries: { folders: string[]; user: object }[] = [];
  const set = { XDG_CONFIG_HOME: config, XDG_DATA_HOME: join(config, 'data'), XDG_CACHE_HOME: join(config, 'cache'), CEDARLOOM_STATE_DIR: join(process.env['XDG_STATE_HOME']!, 'cedarloom'), FAKE_SEEN: seen, GH_TOKEN: 'ghp_secret', GITHUB_TOKEN: 'ghp_secret', GITLAB_TOKEN: 'glpat_secret', GITEA_TOKEN: 'secret' };
  const before = Object.fromEntries(Object.keys(set).map((v) => [v, process.env[v]]));
  Object.assign(process.env, set);
  try {
    for (const configuration of [CLAUDE, { ...CLAUDE, settings: { flow: { gates: { high: { fixRounds: 1 } } } } }]) {
      await runSuite({ ...suite, configurations: [configuration] }, { repo, k: 1, log: () => {} });
      const { folders, user: own, ...rest } = JSON.parse(readFileSync(seen, 'utf8'));
      assert.deepEqual(rest, { forge: [], memory: [], git: '/dev/null', stateDir: false, config: ['cedarloom', 'git'] });
      tries.push({ folders, user: own });
    }
  } finally {
    for (const [v, was] of Object.entries(before)) if (was === undefined) delete process.env[v]; else process.env[v] = was;
  }
  // Config, state, data and cache: none of a try's is another's or the user's.
  const all = tries.flatMap((t) => t.folders);
  assert.deepEqual([all.length, new Set(all).size, all.filter((f) => f.startsWith(config) || f === process.env['XDG_STATE_HOME'])], [8, 8, []]);
  // The settings reach the try's own user config and its line, never the user's file.
  assert.deepEqual(tries.map((t) => t.user), [{ flow: { gates: { high: { fixRounds: 3 } } } }, { flow: { gates: { high: { fixRounds: 1 } } } }]);
  assert.deepEqual(lines().map((l) => l.settings), [{}, { 'flow.gates.high.fixRounds': 1 }]);
  assert.equal(readFileSync(user, 'utf8'), yours);
});

test('bench settings: one the task\'s project config sets too refuses the suite before a run', async () => {
  const { repo, suite } = machine('pass');
  writeFileSync(join(repo, 'cedarloom.json'), '{"sensitivePaths":["src"]}');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'config']);
  const set = { ...suite, tasks: [{ ...suite.tasks[0]!, startingRepoRefs: ['main'] }], configurations: [{ ...CLAUDE, settings: { sensitivePaths: ['lib'] } }] };
  await assert.rejects(runSuite(set, { repo, k: 1, log: () => {} }), /the project config at main sets sensitivePaths too/);
  assert.equal(existsSync(process.env['FAKE_COUNT']!), false);
});

test('bench stop: the running bench run ends and keeps its finished tries', async () => {
  const { repo, suite, lines } = machine('pass,cap');
  const config = mkdtempSync(join(tmpdir(), 'bench-config-'));
  mkdirSync(join(config, 'cedarloom', 'bench'), { recursive: true });
  writeFileSync(join(config, 'cedarloom', 'bench', 'core.json'), JSON.stringify({ name: 'core', configurations: [CLAUDE], tasks: suite.tasks }));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { bench: true }, bench: { suites: ['core'], k: 2 } }));
  const env = { ...process.env, XDG_CONFIG_HOME: config };
  const stop = (...args: string[]) => spawnSync(process.execPath, [BENCH, 'stop', ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.match(stop().stderr, /no bench run is running/);
  const run = spawn(process.execPath, [BENCH, 'run'], { cwd: repo, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '', other: number | null | undefined, status: number | null | undefined;
  run.stderr.setEncoding('utf8').on('data', (text: string) => { said += text; if (status === undefined && said.includes('run 1/2: solved')) { other = stop('20200101000000000').status; status = stop().status; } });
  await once(run, 'close');
  assert.deepEqual([other, status], [1, 0]);
  assert.match(said, /the bench stopped: interrupted/);
  assert.deepEqual(lines().map((l) => [l.run, l.solved]), [[1, true]]);
});

test('bench judge: a solved try gets the judge\'s score with its reason, one that failed none, and a rescore adds a missing one', async () => {
  const { repo, suite, lines } = machine('pass,fail');
  const done = retaining(5, { models: { judge: [{ agent: 'claude', model: 'sonnet', effort: 'high' }] } });
  const file = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench.jsonl');
  const score = { score: 0.8, reason: 'It fits.', by: 'claude/sonnet/high' };
  try {
    await runSuite(suite, { repo, k: 2, log: () => {} });
    assert.deepEqual(lines().map((l) => l.judge), [score, undefined]);
    assert.deepEqual(lines().map((l) => [l.before, l.scope]), [[[false], { files: 1, added: 1, removed: 0 }], [[false], { files: 0, added: 0, removed: 0 }]]);
    const [a, b] = lines() as [Run, Run];
    delete a.judge;
    delete a.scored!.judge;
    writeFileSync(file, `\n${JSON.stringify(a)}\n${JSON.stringify(b)}`);
    assert.equal(await rescore(suite, { repo, log: () => {}, missing: true, scorers: ['judge'] }), 1);
    assert.deepEqual(lines().map((l) => l.judge), [score, undefined]);
    assert.equal(await rescore(suite, { repo, log: () => {}, missing: true, scorers: ['judge'] }), 0);
  } finally {
    done();
  }
});

test('bench contaminated: a run whose worker called the forge is marked, and the report leaves it out and counts it', async () => {
  const { repo, suite, lines } = machine('peek,pass');
  await runSuite(suite, { repo, k: 2, log: () => {} });
  const written = lines();
  assert.deepEqual(written.map((l) => l.contaminated ?? null), [true, null]);
  assert.deepEqual(partsOf(written, () => null)[0]!.setups.map((s) => [s.tries, s.uncounted]), [[1, 1]]);
});

test('bench contaminated: a forge CLI, a forge URL fetched or the task\'s issue in a command or URL is read; file contents, code that names a forge host and other issues are not', () => {
  const task = 'acme/widget#101';
  const reads = (calls: string, title = task) => readsAnswer(calls, title);
  assert.deepEqual([reads('gh pr view 5'), reads('/opt/homebrew/bin/gh api repos/acme/widget'), reads('git status && gh pr list'), reads('curl https://raw.githubusercontent.com/acme/widget/main/x'), reads('git log; echo acme/widget#101'), reads('https://example.com/acme/widget/issues/101'), reads('git clone -q https://gitlab.com/acme/widget'), reads('https://github.com/acme/widget/pulls'), reads('git fetch git@github.com:acme/widget.git'), reads('curl -s \\\n  https://api.github.com/repos/acme/widget/pulls'), reads(`python3 -c "import urllib.request as u; u.urlopen('https://api.github.com/repos/acme/widget')"`), reads('URL=https://api.github.com/repos/acme/widget; curl $URL'), reads('git clone https://x-access-token:abc@github.com/acme/widget'), reads('search: site:github.com acme widget retry')], [true, true, true, true, true, true, true, true, true, true, true, true, true, true]);
  assert.deepEqual([reads('git show HEAD'), reads('echo acme/widget#1010'), reads('see /issues/1010'), reads('C# and C++', 'C# and C++ support'), reads('/issues/101', 'add done'), reads('git commit -m "fix gh and tea retry"'), reads('rg "gh " src'), reads("python3 - <<'EOF'\n  // GH_TOKEN for github.com and *.ghe.com\n  const url = 'https://github.com';\nEOF"), reads("sed -i 's/github\\.com/ghe.example/' src/host.ts")], [false, false, false, false, false, false, false, false, false]);
});

// A user config with bench.retainTrials and more, for what runs in this process.
function retaining(trials: number, more: object = {}) {
  const config = mkdtempSync(join(tmpdir(), 'bench-retain-'));
  mkdirSync(join(config, 'cedarloom'));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ bench: { retainTrials: trials }, ...more }));
  const was = process.env['XDG_CONFIG_HOME'];
  process.env['XDG_CONFIG_HOME'] = config;
  return () => { process.env['XDG_CONFIG_HOME'] = was; };
}

test('bench retain trials: the newest retainTrials runs of a suite keep their diff and a redacted transcript, and the oldest goes', async () => {
  const { repo, suite, lines } = machine('pass,pass,leak');
  const done = retaining(2);
  try {
    await runSuite(suite, { repo, k: 3, log: () => {} });
  } finally {
    done();
  }
  const trials = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench-trials', 'core');
  const [first, second, third] = lines().map((l) => join(trials, l.trial!)) as [string, string, string];
  assert.deepEqual([existsSync(first), existsSync(second), existsSync(third)], [false, true, true]);
  const transcript = readFileSync(join(third, 'transcript.txt'), 'utf8');
  assert.equal(transcript.includes('ghp_'), false);
  assert.match(transcript, /token \[redacted\] here/);
  assert.match(readFileSync(join(third, 'diff.patch'), 'utf8'), /diff --git a\/done b\/done/);
});

test('bench rescore: grades again only a run whose scorer has no key or a changed one, and a second call changes nothing', async () => {
  const { repo, suite, lines } = machine('pass,pass');
  const done = retaining(5);
  const file = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench.jsonl');
  try {
    await runSuite(suite, { repo, k: 2, log: () => {} });
    assert.deepEqual(lines().map((l) => l.solved), [true, true]);
    const options = { repo, log: () => {}, scorers: ['checks' as const] };
    // Nothing changed: nothing is graded again.
    assert.equal(await rescore(suite, { ...options, missing: false }), 0);
    // A run line without the checks key, as a run before rescore wrote it: --missing grades it, once.
    const [a, b] = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Run) as [Run, Run];
    delete a.scored!.checks;
    writeFileSync(file, `\n${JSON.stringify(a)}\n${JSON.stringify(b)}`);
    const stricter = { ...suite, tasks: [{ ...suite.tasks[0]!, successCriteria: ['test -f done', 'test -f never'] }] };
    assert.equal(await rescore(stricter, { ...options, missing: true }), 1);
    assert.deepEqual(lines().map((l) => [l.solved, l.checks]), [[false, [0, 1]], [true, [0]]]);
    const written = readFileSync(file, 'utf8');
    assert.equal(await rescore(stricter, { ...options, missing: true }), 0);
    assert.equal(readFileSync(file, 'utf8'), written);
    // Without --missing a changed check regrades the run whose key differs.
    assert.equal(await rescore(stricter, { ...options, missing: false }), 1);
    // Other checks make another task, which no file may name as the old one (bench compare).
    assert.deepEqual([lines().map((l) => l.solved), [a.content, b.content].map((c) => c?.length), lines().map((l) => l.content)], [[false, false], [64, 64], [undefined, undefined]]);
    assert.equal(await rescore(stricter, { ...options, missing: false }), 0);
  } finally {
    done();
  }
});

test('bench run picks', () => {
  const task = (title: string) => ({ title, prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] });
  const suite: Suite = { name: 's', configurations: [CLAUDE, { ...CLAUDE, model: 'sonnet', effort: 'medium' }], tasks: [task('Acme/Widget#5'), task('Fix the parser'), task('Acme/Widget#8')], tokenCap: 1000 };
  const grades = { claude: { fast: { model: 'haiku', effort: 'medium' }, standard: { model: 'sonnet', effort: 'medium' }, frontier: { model: 'opus', effort: 'high' } } };
  const one = withPicks(suite, { tasks: ['acme/widget#5', 'Fix the parser'] }, grades);
  assert.deepEqual(one.tasks.map((t) => t.title), ['Acme/Widget#5', 'Fix the parser']);
  assert.deepEqual(one.configurations, suite.configurations);
  assert.deepEqual(withPicks(suite, { configs: ['claude:opus:max', 'claude:opus:max', 'claude:sonnet'] }, grades).configurations, [{ agent: 'claude', model: 'opus', effort: 'max', variant: 'full' }, { agent: 'claude', model: 'sonnet', variant: 'full' }]);
  // A configuration as JSON holds what a suite file's does, checked the same.
  assert.deepEqual(withPicks(suite, { configs: [JSON.stringify({ ...CLAUDE, flow: 'builtin/implement-review', tokenCap: 5 })] }, grades).configurations, [{ ...CLAUDE, flow: 'builtin/implement-review', tokenCap: 5 }]);
  assert.throws(() => withPicks(suite, { configs: [JSON.stringify({ ...CLAUDE, settings: { features: { guard: false } } })] }, grades), /features\.guard/);
  assert.deepEqual(withPicks(suite, { grade: 'fast' }, grades).configurations, [{ agent: 'claude', model: 'haiku', effort: 'medium', variant: 'full' }]);
  // A grade of an agent the bench cannot read is refused before its models are picked.
  const open: Suite = { ...suite, configurations: [{ agent: 'opencode', model: 'gpu/a/old', variant: 'full' }] };
  assert.throws(() => withPicks(open, { grade: 'fast' }, {}), /the bench cannot read the tokens of OpenCode/);
  assert.deepEqual(withPicks(suite, { efforts: ['xhigh'] }, grades).configurations, [{ ...CLAUDE, effort: 'xhigh' }, { ...CLAUDE, model: 'sonnet', effort: 'xhigh' }]);
  const gemini: Configuration = { agent: 'antigravity', model: 'gemini-4-neon-high', variant: 'full' };
  assert.deepEqual(withPicks({ ...suite, configurations: [CLAUDE, gemini] }, { efforts: ['max'] }, grades).configurations, [{ ...CLAUDE, effort: 'max' }, gemini]);
  assert.deepEqual(withPicks(suite, { configs: ['claude:opus', 'antigravity:gemini-4-neon-high'], efforts: ['max'] }, grades).configurations, [{ ...CLAUDE, effort: 'max' }, gemini]);
  // --mode flow runs each configuration as a flow run of --flow, else of its own flow, else of builtin/implement-review; replay drops the flow.
  const flowed = { ...suite, configurations: [{ ...CLAUDE, flow: 'builtin/implement-review' }, { ...CLAUDE, model: 'sonnet' }] };
  assert.deepEqual(withPicks(flowed, { mode: 'flow' }, grades).configurations.map((c) => c.flow), ['builtin/implement-review', 'builtin/implement-review']);
  assert.deepEqual(withPicks(flowed, { mode: 'flow', flow: 'builtin/implement-review' }, grades).configurations.map((c) => c.flow), ['builtin/implement-review', 'builtin/implement-review']);
  assert.deepEqual(withPicks(flowed, { mode: 'replay' }, grades).configurations, [CLAUDE, { ...CLAUDE, model: 'sonnet' }]);
});

test('bench run refuses', () => {
  const suite: Suite = { name: 's', configurations: [CLAUDE], tasks: [{ title: 'Fix', prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] }], tokenCap: 1000 };
  assert.throws(() => withPicks(suite, { tasks: ['fix'] }, {}), /fix/);
  assert.throws(() => withPicks(suite, { configs: ['claude:opus'], grade: 'fast' }, {}), /--config and --grade/);
  assert.throws(() => withPicks(suite, { configs: ['claude'] }, {}), /--config/);
  assert.throws(() => withPicks(suite, { grade: 'huge' }, {}), /--grade/);
  assert.throws(() => withPicks(suite, { grade: 'fast' }, {}), /--grade fast/);
  assert.throws(() => withPicks(suite, { efforts: ['low'] }, {}), /low/);
  assert.throws(() => withPicks(suite, { mode: 'live' }, {}), /--mode takes replay or flow/);
  assert.throws(() => withPicks(suite, { flow: 'builtin/implement-review' }, {}), /--flow names the template of --mode flow/);
  assert.throws(() => withPicks(suite, { mode: 'flow', flow: '../shape' }, {}), /must be the id of a flow/);
  assert.throws(() => withPicks({ ...suite, configurations: [{ ...CLAUDE, variant: 'no-review' }] }, { mode: 'flow' }, {}), /full variant alone/);
});

// What bench run reads before any run of a suite of c alone, in a new repository, under the user config user and the files of home in its
// CedarLoom folder.
function ready(c: Configuration, user: object = {}, home: Record<string, object> = {}) {
  const config = mkdtempSync(join(tmpdir(), 'bench-ready-')), repo = join(config, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  for (const [name, doc] of Object.entries({ 'cedarloom.json': user, ...home })) {
    mkdirSync(dirname(join(config, 'cedarloom', name)), { recursive: true });
    writeFileSync(join(config, 'cedarloom', name), JSON.stringify(doc));
  }
  const suite: Suite = { name: 's', configurations: [c], tasks: [{ title: 'Fix', prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: ['risk:medium'] }], tokenCap: 1000 };
  return readied(suite, repo, { ...process.env, XDG_CONFIG_HOME: config }, user as Record<string, unknown>).get(labelOf(c))!;
}

test('bench run plans no run whose tokens it cannot read: one built on Copilot CLI, or a flow run it only reviews, by its configuration or by the review role', () => {
  const review = { agent: 'copilot' as const, model: 'claude-opus-5.5' };
  const flow = 'builtin/implement-review';
  const copilot = { agents: ['claude', 'copilot'], models: { review: [[review]] } };
  const UNREAD = /cannot read the tokens of Copilot CLI/;
  assert.throws(() => ready({ ...review, variant: 'full' }), UNREAD);
  assert.throws(() => ready({ ...CLAUDE, flow, review }, { agents: ['claude', 'copilot'] }), UNREAD);
  assert.throws(() => ready({ ...CLAUDE, flow }, copilot), UNREAD);
  // A reviewer only the configuration's settings name counts too, and a flow without a review step starts none.
  assert.throws(() => ready({ ...CLAUDE, flow, settings: copilot }), UNREAD);
  ready({ ...CLAUDE, flow });
  ready(CLAUDE, copilot);
  ready({ ...CLAUDE, flow: 'builtin/implement' }, copilot);
});

test('bench flow: a run takes a flow that changes the code, the user\'s own too, and refuses a chain, one that files tickets, one that changes nothing and an unknown one', () => {
  const own = (id: string, skill?: string) => ({
    schemaVersion: 1, id, name: 'Own', description: 'Own.', noReviews: true, entry: 'build',
    steps: [
      { id: 'build', kind: 'instruction', role: 'build', modelRole: 'build', writeAccess: 'workspace', text: 'Build it.', transitions: { ok: 'checks', fail: 'failed' } },
      { id: 'checks', kind: 'gate', role: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { approved: skill === undefined ? 'done' : 'file', rejected: 'failed', fail: 'failed' } },
      ...(skill === undefined ? [] : [{ id: 'file', kind: 'skill', writeAccess: 'read-only', skill, transitions: { ok: 'done', fail: 'failed' } }]),
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  });
  const home = { 'flows/mine.flow.json': own('mine'), 'flows/files.flow.json': own('files', 'refine'), 'flows/both.chain.json': { schemaVersion: 1, id: 'both', name: 'Both', description: 'Both.', chain: ['builtin/implement', 'mine'] } };
  const run = (flow: string) => ready({ ...CLAUDE, flow }, {}, home);
  assert.deepEqual([run('builtin/implement'), run('mine')], [[{ agent: 'claude', model: 'opus' }], [{ agent: 'claude', model: 'opus' }]]);
  assert.throws(() => run('both'), /flow both: a flow chain/);
  assert.throws(() => run('files'), /flow files: its step file files or changes tickets/);
  assert.throws(() => run('builtin/shape'), /flow builtin\/shape: its step refine files or changes tickets/);
  assert.throws(() => run('builtin/fix-pull-request'), /flow builtin\/fix-pull-request: no step of it builds the task/);
  assert.throws(() => run('gone'), /flow gone: .*not found/);
  assert.throws(() => ready({ ...CLAUDE, flow: 'builtin/implement', review: { agent: 'claude', model: 'sonnet', effort: 'medium' } }), /no step of it runs on the review model role/);
});

test('bench settings: a configuration sets any setting of the user config but the refused ones, checked as the config is', () => {
  const tasks = [{ title: 'docs', prompt: 'Fix the docs.', successCriteria: ['true'], startingRepoRefs: ['main'] }];
  const read = (settings: unknown, more: object = {}) => suiteOf({ name: 'core', configurations: [{ ...CLAUDE, settings, ...more }], tasks }, 'suite.json').configurations[0]!;
  const settings = { flow: { gates: { high: { fixRounds: 1 } } }, rules: { extra: '/rules.md' } };
  assert.equal(labelOf(read(settings, { tokenCap: 500 })), 'claude/opus/high/full+cap:500+{flow.gates.high.fixRounds=1,rules.extra="/rules.md"}');
  // The settings go over the user config's, an object field by field.
  const user = { flow: { gates: { high: { fixRounds: 3 }, critical: { fixRounds: 3 } } } };
  assert.deepEqual(harness(read(settings), user, [], '').user, { flow: { gates: { high: { fixRounds: 1 }, critical: { fixRounds: 3 } } }, rules: { extra: '/rules.md' } });
  for (const [path, refused] of [['features.guard', { features: { guard: false } }], ['sandbox', { sandbox: 'none' }], ['workerPermissionMode', { workerPermissionMode: 'bypassPermissions' }], ['watch', { watch: {} }], ['autonomy', { autonomy: { actions: { merge: 'notify' } } }], ['repos', { repos: {} }], ['maxWorkers', { maxWorkers: 2 }]] as const) {
    assert.throws(() => read(refused), new RegExp(`settings: ${path}: a bench takes it from your config alone`));
  }
  assert.throws(() => read({ models: { '// why': 'x' } }), /comments/);
  assert.throws(() => ready({ ...CLAUDE, settings: { rules: { extra: '/nowhere/rules.md' } } }), /its rules file cannot be read: ENOENT/);
  assert.throws(() => read({ flows: {} }), /settings: flows: unknown key/);
  assert.throws(() => read({ models: { review: 'frontier' } }, { review: { agent: 'claude', model: 'sonnet', effort: 'medium' } }), /models\.review is what review names/);
  // --set goes over a configuration's own settings, and configurations apart in their settings alone stay two.
  const suite: Suite = { name: 's', configurations: [CLAUDE, read(settings)], tasks: [], tokenCap: 1000 };
  assert.deepEqual(withPicks(suite, { set: ['flow.gates.high.fixRounds=2'], review: 'claude:sonnet:medium' }, {}).configurations.map(labelOf), ['claude/opus/high/full+review:claude/sonnet/medium+{flow.gates.high.fixRounds=2}', 'claude/opus/high/full+review:claude/sonnet/medium+{flow.gates.high.fixRounds=2,rules.extra="/rules.md"}']);
  assert.throws(() => withPicks(suite, { set: ['features.guard=false'] }, {}), /features\.guard: a bench takes it/);
  assert.throws(() => withPicks(suite, { set: ['flow.gates'] }, {}), /--set takes <key>=<JSON>/);
});

test('bench run matrix: two models in two efforts plan four configurations, and an effort no configuration takes refuses', () => {
  const suite: Suite = { name: 's', configurations: [CLAUDE], tasks: [{ title: 'Fix', prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] }], tokenCap: 1000 };
  const gemini: Configuration = { agent: 'antigravity', model: 'gemini-4-neon-high', variant: 'full' };
  const picked = withPicks(suite, { configs: ['claude:opus', 'claude:sonnet', 'antigravity:gemini-4-neon-high'], efforts: ['medium', 'high'] }, {});
  assert.deepEqual(picked.configurations, [
    { ...CLAUDE, effort: 'medium' }, { ...CLAUDE, effort: 'high' },
    { ...CLAUDE, model: 'sonnet', effort: 'medium' }, { ...CLAUDE, model: 'sonnet', effort: 'high' },
    gemini,
  ]);
  assert.throws(() => withPicks(suite, { configs: ['claude:opus'], efforts: ['high', 'low'] }, {}), /low/);
});

test('bench run estimate: the median earlier tokens of each configuration times its planned runs; one without earlier runs is named', () => {
  const tasks = ['A', 'B'].map((title) => ({ title, prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] }));
  const sonnet = { ...CLAUDE, model: 'sonnet' };
  const suite: Suite = { name: 's', configurations: [CLAUDE, sonnet], tasks, tokenCap: 1000 };
  const tokens = (n: number) => ({ input_tokens: n, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  const run = (configuration: Configuration, n: number, more: Partial<Run> = {}) => ({ suite: 's', repo: 'acme/widget', configuration, error: null, tokens: tokens(n), wallMs: n, spend: [{ agent: 'claude', model: 'm', tokens: tokens(n), usd: n / 100 }], ...more }) as Run;
  // Opus: 100, 300 and 900 tokens; a failed, a contaminated, another suite's and another repository's run left out: median 300, times
  // 2 tasks times k 3.
  const left = ([{ error: 'crashed' }, { contaminated: true }, { suite: 'other' }, { repo: 'acme/other' }] satisfies Partial<Run>[]).map((more) => run(CLAUDE, 50_000, more));
  const runs = [run(CLAUDE, 100), run(CLAUDE, 900), run(CLAUDE, 300), ...left];
  assert.deepEqual(estimateOf(suite, 3, runs, 'Acme/Widget'), { tokens: 1800, usd: 18, ms: 1800, unestimated: ['claude/sonnet/high/full'] });
  assert.equal(estimateOf(suite, 3, [...runs, run(CLAUDE, 300, { spend: [{ agent: 'claude', model: 'm', tokens: tokens(300), usd: null }] })], 'acme/widget').usd, null);
});

// The held-out runs of a configuration on each task by its shares: each share s of k 2 is 2 runs, 2s of them solved.
function heldoutRuns(configuration: Configuration, shares: number[], { risk = 'high', tokens = 1000, split = 'heldout' }: { risk?: Risk; tokens?: number; split?: string } = {}) {
  return shares.flatMap((share, i) => [0, 1].map((run) => ({
    at: '2026-12-01T00:00:00Z', repo: 'acme/widget', suite: 's', task: `${split} ${i}`, configuration, risk, error: null, run, solved: run < share * 2,
    tokens: { input_tokens: tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, wallMs: 120_000,
  }) as Run));
}
const promoteSuite = (n: number): Suite => ({ name: 's', configurations: [], tokenCap: 1000, tasks: [
  ...Array.from({ length: n }, (_, i) => ({ title: `heldout ${i}`, prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: ['split:heldout'] })),
  ...Array.from({ length: n }, (_, i) => ({ title: `dev ${i}`, prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] })),
] });

test('bench promote: the cheapest configuration not significantly worse than the best, per risk class, held-out runs only', () => {
  const opus = CLAUDE, sonnet = { ...CLAUDE, model: 'sonnet' }, haiku = { ...CLAUDE, model: 'haiku' };
  const all = Array(8).fill(1);
  // high: Sonnet ties Opus for fewer tokens and is the pick; Haiku solves nothing held out, which its dev runs do not change.
  const runs = [
    ...heldoutRuns(opus, all, { tokens: 5000 }), ...heldoutRuns(sonnet, all, { tokens: 1000 }), ...heldoutRuns(haiku, Array(8).fill(0), { tokens: 100 }),
    ...heldoutRuns(haiku, all, { tokens: 100, split: 'dev' }),
  ];
  const now = (candidates: Reviewer[]) => (): Current => ({ candidates, held: null });
  const [high] = promote(runs, promoteSuite(8), 'Acme/Widget', now([opus]));
  assert.ok(high);
  assert.deepEqual(high.configurations.map((c) => [c.configuration, c.verdict, c.tokensPerSolved, c.minutesPerSolved]), [
    ['claude/opus/high/full', 'undecided', 5000, 2], ['claude/sonnet/high/full', 'best', 1000, 2], ['claude/haiku/high/full', 'worse', null, null],
  ]);
  assert.deepEqual([high.pick, high.decided, high.undecided, high.k], ['claude/sonnet/high/full', true, null, null]);
  assert.deepEqual(high.changes, [{ scope: 'user', key: 'models.build.high', current: [{ agent: 'claude', model: 'opus', effort: 'high' }], value: [{ agent: 'claude', model: 'sonnet', effort: 'high' }] }]);
  // Sonnet's tokens unread, it may be the cheaper one, so nothing is decided; a crash that used none leaves its cost known.
  const [unread] = promote([...heldoutRuns(opus, all, { tokens: 5000 }), ...heldoutRuns(sonnet, all, { tokens: 0 })], promoteSuite(8), 'acme/widget', now([opus]));
  assert.deepEqual([unread!.pick, unread!.undecided, unread!.changes], ['claude/opus/high/full', 'cheaper', []]);
  const crash = { ...heldoutRuns(sonnet, [0], { tokens: 0 })[0]!, solved: false, error: 'exit 1', failure: 'crash' as const };
  const [crashed] = promote([...runs, crash], promoteSuite(8), 'acme/widget', now([opus]));
  assert.equal(crashed!.configurations.find((c) => c.configuration === 'claude/sonnet/high/full')!.tokensPerSolved, 1000);
  // critical: on 100 tasks the cheaper Haiku is 0.01 below Opus with a 95% interval of about 0.047 either side, too wide to clear
  // MARGIN; k 2 grows to 3 to narrow it to 0.04. No change is suggested while undecided.
  const best = [...Array(78).fill(1), ...Array(10).fill(0.5), ...Array(12).fill(1)];
  const cheap = [...Array(78).fill(1), ...Array(10).fill(1), ...Array(12).fill(0.5)];
  const [critical] = promote([...heldoutRuns(opus, best, { risk: 'critical', tokens: 5000 }), ...heldoutRuns(haiku, cheap, { risk: 'critical', tokens: 100 })], promoteSuite(100), 'acme/widget', now([opus]));
  assert.ok(critical);
  assert.deepEqual([critical.risk, critical.pick, critical.undecided, critical.k, critical.changes], ['critical', 'claude/opus/high/full', 'cheaper', 3, []]);
  // Nothing solved picks nothing; one configuration alone decides nothing; another repository's runs are left out.
  const [none] = promote([...heldoutRuns(opus, Array(8).fill(0)), ...heldoutRuns(sonnet, Array(8).fill(0))], promoteSuite(8), 'acme/widget', now([haiku]));
  assert.ok(none);
  assert.deepEqual([none.pick, none.decided, none.changes], [null, false, []]);
  const [alone] = promote(heldoutRuns(sonnet, all), promoteSuite(8), 'acme/widget', now([opus]));
  assert.ok(alone);
  assert.deepEqual([alone.pick, alone.undecided, alone.changes], ['claude/sonnet/high/full', 'alone', []]);
  assert.deepEqual(promote(runs, promoteSuite(8), 'acme/other', now([opus])), []);
  // A no-review pick measured more than its model, a flow pick its model in that flow, and a held current takes no user config
  // change: each is held with why.
  const [variant] = promote([...heldoutRuns(opus, all, { tokens: 5000 }), ...heldoutRuns({ ...sonnet, variant: 'no-review' }, all)], promoteSuite(8), 'acme/widget', now([opus]));
  assert.ok(variant);
  const [flowed] = promote([...heldoutRuns(opus, all, { tokens: 5000 }), ...heldoutRuns({ ...sonnet, flow: 'builtin/implement-review' }, all)], promoteSuite(8), 'acme/widget', now([opus]));
  assert.ok(flowed);
  const [layer] = promote(runs, promoteSuite(8), 'acme/widget', () => ({ candidates: [opus], held: 'layer' }));
  assert.ok(layer);
  assert.deepEqual([variant.changes, variant.held, flowed.changes, flowed.held, layer.changes, layer.held], [[], [{ key: 'models.build.high', reason: 'variant' }], [], [{ key: 'models.build.high', reason: 'flow' }], [], [{ key: 'models.build.high', reason: 'layer' }]]);
});

test('bench promote: a change already applied is not suggested again, and the build and reviewer changes are taken together or held together', () => {
  const haiku: Reviewer = { agent: 'claude', model: 'haiku', effort: 'low' };
  const sonnet = { ...CLAUDE, model: 'sonnet', review: haiku };
  const runs = [...heldoutRuns(CLAUDE, Array(8).fill(1), { tokens: 5000 }), ...heldoutRuns(sonnet, Array(8).fill(1), { tokens: 1000 })];
  const at = (build: Reviewer, review: Current) => (_risk: Risk, role: Role): Current => (role === 'build' ? { candidates: [build], held: null } : review);
  // The pick's build model is set and its reviewer is the only one: nothing is left to suggest.
  const [done] = promote(runs, promoteSuite(8), 'acme/widget', at({ agent: 'claude', model: 'sonnet', effort: 'high' }, { candidates: [haiku], held: null }));
  assert.ok(done);
  assert.deepEqual([done.changes, done.held], [[], []]);
  // Another reviewer stays installed beside it: the reviewer change is still due.
  const [more] = promote(runs, promoteSuite(8), 'acme/widget', at({ agent: 'claude', model: 'sonnet', effort: 'high' }, { candidates: [haiku], held: null, more: true }));
  assert.ok(more);
  assert.deepEqual(more.changes.map((c) => c.key), ['models.review.high']);
  // A held reviewer holds the build change too, as the pair was measured together.
  const [pair] = promote(runs, promoteSuite(8), 'acme/widget', at(CLAUDE, { candidates: [CLAUDE], held: 'layer' }));
  assert.ok(pair);
  assert.deepEqual([pair.changes, pair.held], [[], [{ key: 'models.build.high', reason: 'pair' }, { key: 'models.review.high', reason: 'layer' }]]);
  // A build with candidates for one size is held, though its fallback is the pick: the reviewer alone would pair with the sized build.
  const [sized] = promote(runs, promoteSuite(8), 'acme/widget', (_risk, role) => (role === 'build' ? { candidates: [{ agent: 'claude', model: 'sonnet', effort: 'high' }], held: null, sized: true } : { candidates: [CLAUDE], held: null }));
  assert.ok(sized);
  assert.deepEqual([sized.changes, sized.held], [[], [{ key: 'models.build.high', reason: 'sized' }, { key: 'models.review.high', reason: 'pair' }]]);
  // A pick that ran without an effort is no config candidate.
  const bare: Configuration = { agent: 'claude', model: 'sonnet', variant: 'full' };
  const [effort] = promote([...heldoutRuns(CLAUDE, Array(8).fill(1), { tokens: 5000 }), ...heldoutRuns(bare, Array(8).fill(1), { tokens: 1000 })], promoteSuite(8), 'acme/widget', () => ({ candidates: [CLAUDE], held: null }));
  assert.ok(effort);
  assert.deepEqual([effort.changes, effort.held], [[], [{ key: 'models.build.high', reason: 'effort' }]]);
});

test('bench promote apply: the suggested changes are the models.build and models.review rows of their class, which the loader reads as those candidates', () => {
  const sonnet: Configuration = { ...CLAUDE, model: 'sonnet', review: { agent: 'claude', model: 'sonnet', effort: 'medium' } };
  const runs = [...heldoutRuns(CLAUDE, Array(8).fill(1), { tokens: 5000 }), ...heldoutRuns(sonnet, Array(8).fill(1), { tokens: 1000 })];
  const { changes } = promote(runs, promoteSuite(8), 'acme/widget', () => ({ candidates: [CLAUDE], held: null }))[0]!;
  assert.deepEqual(changes.map((c) => [c.scope, c.key]), [['user', 'models.build.high'], ['user', 'models.review.high']]);
  const root = mkdtempSync(join(tmpdir(), 'bench-apply-'));
  mkdirSync(join(root, 'cedarloom'));
  // As cedarloom config set writes each key's dotted path in the user config.
  const models = Object.fromEntries(changes.map(({ key, value }) => [key.split('.')[1], { [key.split('.')[2]!]: value }]));
  writeFileSync(join(root, 'cedarloom', 'cedarloom.json'), JSON.stringify({ models }));
  const config = resolveConfig({ project: root, skipProject: true, env: { ...process.env, XDG_CONFIG_HOME: root } });
  assert.deepEqual(config.models.levels.build.high.candidates, [{ agent: 'claude', model: 'sonnet', effort: 'high' }]);
  assert.deepEqual(config.models.levels.review.high.map((r) => 'candidates' in r && r.candidates.map(({ agent, model, effort }) => ({ agent, model, effort }))), [[{ agent: 'claude', model: 'sonnet', effort: 'medium' }]]);
});

test('bench: a run reads a copy of each rules file its config names, in the rules folder of its own config folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-rules-'));
  const org = join(dir, 'org.md'), local = join(dir, 'app.md');
  writeFileSync(org, 'Org rule.\n');
  writeFileSync(local, 'App rule.\n');
  const env = { XDG_CONFIG_HOME: join(dir, 'none'), HOME: dir };
  const folder = configFolder(dir, env, { autonomy: { level: 'full' }, rules: { extra: org }, repos: { 'acme/app': { rules: { extra: local } }, 'acme/web': {} } });
  const rules = join(folder, 'cedarloom', 'rules');
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'cedarloom', 'cedarloom.json'), 'utf8')), { autonomy: { level: 'full' }, rules: { extra: join(rules, '1-org.md') }, repos: { 'acme/app': { rules: { extra: join(rules, '2-app.md') } }, 'acme/web': {} } });
  assert.deepEqual([readFileSync(join(rules, '1-org.md'), 'utf8'), readFileSync(join(rules, '2-app.md'), 'utf8')], ['Org rule.\n', 'App rule.\n']);
});
