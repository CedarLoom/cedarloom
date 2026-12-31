import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { groupAlive, groupStates } from '@cedarloom/shared/process-group';
import { codexHome } from '../../shared/test/codex-home.mts';
import { AGY_LISTS, pluginList, unmet } from '../../shared/test/fake-claude.mts';
import { clonedRepo, gitAt, initRepo, plainJob } from '../../shared/test/git-repo.mts';
import { gone, killGroup, stopAfter } from '../../shared/test/leftovers.mts';

const SCRIPT = fileURLToPath(new URL('../src/session/plain.mts', import.meta.url));
const { pause } = await import('../src/session/cleanup.mts');
const { dropWorktree } = await import('../src/session/worktree.mts');
const { cloneOriginUrl } = await import('../src/session/origin.mts');
const { pluginDirs, pluginsOf } = await import('../src/session/settings.mts');
const { boxJobOf } = await import('../src/session/start.mts');
const { jobsDir } = await import('../src/session/status.mts');
const { checkReads } = await import('../src/session/worker.mts');
const { readResult } = await import('../src/session/worker-files.mts');
const { running, startTime } = await import('@cedarloom/shared/lock');

// A stand-in for each agent's CLI: it prints Claude Code's lowest version a worker takes and the plugins of $FAKE_PLUGINS (none when unset), else its arguments and its Compose project to its output and a line to stderr, reads the brief from the worktree, commits a file when the brief says so, and writes the result file.
const FAKE_CLAUDE = `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList('"${FAKE_PLUGINS:-[]}"')}
echo "$@"
echo "$COMPOSE_PROJECT_NAME"
echo notice >&2
brief=$(cat .cedarloom/brief.md)
if [ "$brief" = crash ]; then exit 1; fi
if [ "$brief" = commit ]; then
  echo x > x.txt
  git add x.txt
  git -c user.email=t@example.com -c user.name=t -c commit.gpgsign=false commit -qm x
fi
mkdir -p .cedarloom
printf '{"pr":null,"summary":"%s","followUps":[]}\\n' "$brief" > .cedarloom/result.json
`;

const CODEX_HOME = codexHome();

test('plain provider: a leader that exited counts as ended while nothing reaps it', async (t) => {
  // sh forks a child that exits at once, then becomes sleep, which never reaps it: the child stays a zombie.
  const parent = spawn('sh', ['-c', 'sleep 0 & echo $!; exec sleep 30'], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => parent.kill('SIGKILL'));
  const pid = Number(await new Promise((resolve) => parent.stdout.once('data', resolve)));
  let state = '';
  for (let i = 0; i < 100 && !state.startsWith('Z'); i++) {
    await sleep(50);
    state = execFileSync('ps', ['-o', 'state=', '-p', String(pid)], { encoding: 'utf8' }).trim();
  }
  assert.match(state, /^Z/);
  const started = startTime(pid);
  assert.ok(started);
  assert.equal(running({ pid, started }), false);
});

test('readResult turns a pr number into the pull request URL of origin\'s repository and refuses a pr of another', () => {
  const worktree = mkdtempSync(join(tmpdir(), 'result-'));
  mkdirSync(join(worktree, '.cedarloom'));
  const read = (pr: unknown) => {
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify({ pr }));
    return readResult(worktree, () => 'git@github.com:o/r.js.git\n')?.pr;
  };
  assert.equal(read(12), 'https://github.com/o/r.js/pull/12');
  assert.equal(read('https://github.com/O/R.js/pull/3'), 'https://github.com/o/r.js/pull/3');
  for (const pr of ['https://github.com/o/rxjs/pull/1', 'https://example.com/o/r.js/pull/1', 'https://github.com/o/r.js/pull/1/files', '12', 0, -1, 1.5, true]) {
    assert.throws(() => read(pr), { message: '.cedarloom/result.json: pr is no pull request URL or number of o/r.js' }, String(pr));
  }
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"pr":null}');
  assert.equal(readResult(worktree, () => { throw new Error('origin read for no pr'); })?.pr, null);
  const prev = process.env['GITLAB_HOST'];
  const prevGitea = process.env['GITEA_HOST'];
  const prevForgejo = process.env['FORGEJO_HOST'];
  try {
    process.env['GITLAB_HOST'] = 'gitlab.example.com';
    process.env['GITEA_HOST'] = 'gitea.example.com';
    process.env['FORGEJO_HOST'] = 'codeberg.org';
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify({ pr: 7 }));
    assert.equal(readResult(worktree, () => 'git@gitlab.example.com:g/p.git\n')?.pr, 'https://gitlab.example.com/g/p/-/merge_requests/7');
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify({ pr: 'https://gitlab.example.com/g/p/-/merge_requests/9' }));
    assert.equal(readResult(worktree, () => 'https://gitlab.example.com/g/p.git\n')?.pr, 'https://gitlab.example.com/g/p/-/merge_requests/9');
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify({ pr: 12 }));
    assert.equal(readResult(worktree, () => 'git@gitea.example.com:acme/app.git\n')?.pr, 'https://gitea.example.com/acme/app/pulls/12');
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify({ pr: 'https://codeberg.org/acme/app/pulls/9' }));
    assert.equal(readResult(worktree, () => 'https://codeberg.org/acme/app.git\n')?.pr, 'https://codeberg.org/acme/app/pulls/9');
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify({ pr: 22 }));
    assert.equal(readResult(worktree, () => 'https://dev.azure.com/acme/web/_git/app\n')?.pr, 'https://dev.azure.com/acme/web/_git/app/pullrequest/22');
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify({ pr: 'https://dev.azure.com/acme/web/_git/app/pullrequest/22' }));
    assert.equal(readResult(worktree, () => 'git@ssh.dev.azure.com:v3/acme/web/app\n')?.pr, 'https://dev.azure.com/acme/web/_git/app/pullrequest/22');
  } finally {
    if (prev === undefined) delete process.env['GITLAB_HOST']; else process.env['GITLAB_HOST'] = prev;
    if (prevGitea === undefined) delete process.env['GITEA_HOST']; else process.env['GITEA_HOST'] = prevGitea;
    if (prevForgejo === undefined) delete process.env['FORGEJO_HOST']; else process.env['FORGEJO_HOST'] = prevForgejo;
  }
});

test('readResult reads a default and a done commit as text and refuses another type', () => {
  const worktree = mkdtempSync(join(tmpdir(), 'result-'));
  mkdirSync(join(worktree, '.cedarloom'));
  const read = (written: unknown) => {
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify(written));
    const result = readResult(worktree, () => '');
    return { default: result?.default, done: result?.done };
  };
  assert.deepEqual(read({ default: 'Port 8080.', done: 'c'.repeat(40) }), { default: 'Port 8080.', done: 'c'.repeat(40) });
  assert.deepEqual(read({}), { default: null, done: null });
  assert.throws(() => read({ default: { port: 8080 } }), { message: '.cedarloom/result.json: default is no string' });
  assert.throws(() => read({ done: true }), { message: '.cedarloom/result.json: done is no string' });
});

test('readResult reads a lettered question with options and recommendation and refuses string and invalid forms', () => {
  const worktree = mkdtempSync(join(tmpdir(), 'result-'));
  mkdirSync(join(worktree, '.cedarloom'));
  const read = (question: unknown) => {
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify({ question }));
    return readResult(worktree, () => '')?.question;
  };
  const valid = {
    text: ' Which port? ',
    options: { B: { label: ' Read PORT env ' }, A: { label: ' Bind port 8080 ' } },
    recommended: 'B',
    why: ' Avoids clashes. ',
  };
  const parsed = read(valid);
  assert.deepEqual(parsed, {
    text: 'Which port?',
    options: { A: { label: 'Bind port 8080' }, B: { label: 'Read PORT env' } },
    recommended: 'B',
    why: 'Avoids clashes.',
  });
  assert.deepEqual(Object.keys(parsed.options), ['A', 'B']);
  const four = read({
    text: 'Which format?',
    options: { A: { label: 'JSON' }, B: { label: 'YAML' }, C: { label: 'TOML' }, D: { label: 'Plain text' } },
    recommended: 'D',
    why: 'Easier to diff.',
  });
  assert.ok(four);
  assert.equal(four.recommended, 'D');
  assert.deepEqual(Object.keys(four.options), ['A', 'B', 'C', 'D']);
  assert.equal(read(null), null);

  const refused: [bad: unknown, pattern: RegExp][] = [
    ['Which port?', /question must be an object/],
    ['', /question must be an object/],
    [123, /question must be an object/],
    [[], /question must be an object/],
    [{ ...valid, text: '   ' }, /question\.text must be a non-empty string/],
    [{ ...valid, why: '' }, /question\.why must be a non-empty string/],
    [{ ...valid, options: { A: { label: 'Only one' } }, recommended: 'A' }, /question\.options must have 2 to 4/],
    [{ ...valid, options: { A: { label: 'One' }, B: { label: 'Two' }, C: { label: 'Three' }, D: { label: 'Four' }, E: { label: 'Five' } }, recommended: 'A' }, /question\.options must have 2 to 4/],
    [{ ...valid, options: { A: { label: 'One' }, C: { label: 'Three' } }, recommended: 'A' }, /question\.options must be keyed A, B/],
    [{ ...valid, options: { a: { label: 'One' }, b: { label: 'Two' } }, recommended: 'a' }, /question\.options must be keyed A, B/],
    [{ ...valid, options: { A: 'Bind port 8080', B: { label: 'Read env' } }, recommended: 'A' }, /question\.options\.A must be an object with label/],
    [{ ...valid, options: { A: { label: '' }, B: { label: 'Read env' } }, recommended: 'A' }, /question\.options\.A\.label must be a non-empty string/],
    [{ ...valid, options: { A: { label: 'Port\n8080' }, B: { label: 'Read env' } }, recommended: 'A' }, /question\.options\.A\.label must be one line/],
    [{ ...valid, options: { A: { label: 'Port\r8080' }, B: { label: 'Read env' } }, recommended: 'A' }, /question\.options\.A\.label must be one line/],
    [{ ...valid, recommended: 'C' }, /question\.recommended must be one of A, B/],
    [{ ...valid, recommended: 'toString' }, /question\.recommended must be one of A, B/],
  ];
  for (const [bad, pattern] of refused) {
    assert.throws(() => read(bad), pattern, JSON.stringify(bad));
  }
});

test('plain provider: start runs the agent\'s CLI in the permission mode, model and effort given and refuses another mode; cleanup removes a finished clean worktree and refuses one with an unpushed commit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'session-plain-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const cli of ['claude', 'codex']) writeFileSync(join(bin, cli), FAKE_CLAUDE, { mode: 0o755 });
  writeFileSync(join(bin, 'opencode'), FAKE_CLAUDE.replace('2.1.354 (Claude Code)', '2.3.0'), { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), FAKE_CLAUDE.replace('#!/bin/sh', `#!/bin/sh\n${AGY_LISTS}`), { mode: 0o755 });
  // OpenCode's global config, which loads this plugin folder.
  const openDir = join(root, 'opencode');
  mkdirSync(openDir);
  writeFileSync(join(openDir, 'opencode.json'), JSON.stringify({ plugins: [fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url))] }));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME, OPENCODE_CONFIG_DIR: openDir };
  const provider = (...args: string[]) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.stderr, '');
    return { code: r.status, out: JSON.parse(r.stdout) };
  };
  const finished = async (job: string) => {
    for (let i = 0; i < 100; i++) {
      const { out } = provider('status', job);
      if (out.status !== 'running') return out;
      await sleep(100);
    }
    throw new Error('the fake worker did not end');
  };
  const brief = (text: string) => {
    const path = join(root, `${text}.md`);
    writeFileSync(path, text);
    return path;
  };

  const refusedMode = spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'plan'], { env, encoding: 'utf8' });
  assert.equal(refusedMode.status, 2);
  assert.match(refusedMode.stderr, /--permission-mode must be one of default, acceptEdits, auto, dontAsk, bypassPermissions/);

  const clean = provider('start', '--sandbox', 'none', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'acceptEdits', '--model', 'sonnet', '--effort', 'high').out;
  assert.equal((await finished(clean.job)).status, 'done');
  const log = (job: string) => readFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', job, 'output.jsonl'), 'utf8');
  const PROMPT = 'Read .cedarloom/brief.md in this folder and do what it says.';
  assert.equal(log(clean.job), `-p --output-format stream-json --verbose --permission-mode acceptEdits --model sonnet --effort high --settings ${join(root, 'state', 'cedarloom', 'session', 'plain', clean.job, 'settings.json')} ${PROMPT}\nrepo-${clean.job.slice(0, 8)}\n`);
  assert.match(readFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', clean.job, 'worker.log'), 'utf8'), /^notice\n\d{4}-\d\d-\d\dT\S+Z worker ended: exit code 0\n$/);
  assert.deepEqual(provider('cleanup', clean.job), { code: 0, out: { job: clean.job, removed: true, containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } } });
  assert.equal(existsSync(clean.worktree), false);

  // A start that names no sandbox runs nothing: it never means none.
  const unboxed = spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto'], { env, encoding: 'utf8' });
  assert.deepEqual([unboxed.status, unboxed.stderr], [2, 'usage: --sandbox is required\n']);

  // Codex and Antigravity run unattended in auto and bypassPermissions only, each with its own flags.
  const refusedAgent = spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', 'codex', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'acceptEdits'], { env, encoding: 'utf8' });
  assert.equal(refusedAgent.status, 2);
  assert.match(refusedAgent.stderr, /--permission-mode must be one of auto, bypassPermissions for codex/);
  // An effort below medium is refused on each agent, in an Antigravity slug too.
  for (const [agent, ...rest] of [['claude', '--effort', 'low'], ['codex', '--effort', 'minimal'], ['antigravity', '--model', 'gemini-x-low']] as const) {
    const low = spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', agent, '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto', ...rest], { env, encoding: 'utf8' });
    assert.equal(low.status, 2, agent);
  }
  const codex = provider('start', '--sandbox', 'none', '--agent', 'codex', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto', '--model', 'gpt-x', '--effort', 'xhigh').out;
  assert.equal((await finished(codex.job)).status, 'done');
  assert.ok(log(codex.job).startsWith(`exec --json --approve-for-me -c sandbox_workspace_write.network_access=true --dangerously-bypass-hook-trust -m gpt-x -c model_reasoning_effort="xhigh" -c model_verbosity="low" ${PROMPT}`));
  provider('cleanup', codex.job);
  // With monitor.otel (otel), Codex gets the collector's options before its own, and Claude Code its variables in its settings file.
  const user = join(root, 'config', 'cedarloom', 'cedarloom.json');
  mkdirSync(dirname(user), { recursive: true });
  writeFileSync(user, JSON.stringify({ monitor: { otel: true } }));
  const otel = (agentName: string) => {
    const r = spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', agentName, '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto'], { env: { ...env, XDG_CONFIG_HOME: join(root, 'config') }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return (JSON.parse(r.stdout) as { job: string }).job;
  };
  const sending = otel('codex'), told = otel('claude');
  assert.equal((await finished(sending)).status, 'done');
  assert.equal((await finished(told)).status, 'done');
  assert.ok(log(sending).startsWith('-c otel.exporter={ otlp-http = { endpoint = "http://127.0.0.1:14318/v1/logs", protocol = "binary" } } -c otel.log_user_prompt=false -c otel.log_agent_responses=false -c otel.log_guardian_assessments=false -c otel.log_sse_deltas=false -c otel.tool_result.max_bytes=0 exec --json '), log(sending));
  const variables = (job: string) => (JSON.parse(readFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', job, 'settings.json'), 'utf8')) as { env: Record<string, string> }).env;
  assert.deepEqual([variables(told)['OTEL_EXPORTER_OTLP_ENDPOINT'], variables(told)['OTEL_LOG_USER_PROMPTS']], ['http://127.0.0.1:14318', '0']);
  for (const job of [sending, told]) provider('cleanup', job);
  const agy = provider('start', '--sandbox', 'none', '--agent', 'antigravity', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'bypassPermissions', '--model', 'gemini-x').out;
  assert.equal((await finished(agy.job)).status, 'done');
  assert.equal(log(agy.job), `--output-format stream-json --dangerously-skip-permissions --model gemini-x -p ${PROMPT}\nrepo-${agy.job.slice(0, 8)}\n`);
  provider('cleanup', agy.job);
  const open = provider('start', '--sandbox', 'none', '--agent', 'opencode', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto', '--model', 'openrouter/moonshotai/kimi-k3.1-pro', '--effort', 'high').out;
  assert.equal((await finished(open.job)).status, 'done');
  assert.equal(log(open.job), `run --standalone --format json --archived --auto --model openrouter/moonshotai/kimi-k3.1-pro#high ${PROMPT}\nrepo-${open.job.slice(0, 8)}\n`);
  provider('cleanup', open.job);

  // The Compose project's name keeps only what Compose takes from the clone's folder name.
  const odd = join(root, '_My.Repo');
  execFileSync('git', ['clone', '-q', origin, odd]);
  const named = provider('start', '--sandbox', 'none', '--agent', 'claude', '--repo', odd, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto').out;
  assert.equal((await finished(named.job)).status, 'done');
  assert.equal(log(named.job).split('\n')[1], `myrepo-${named.job.slice(0, 8)}`);

  // A Codex worker runs hooks without trust, so it refuses a branch that could carry its own.
  mkdirSync(join(repo, '.codex'));
  writeFileSync(join(repo, '.codex', 'config.toml'), 'model = "x"\n');
  execFileSync('git', ['-C', repo, 'add', '.codex']);
  execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'codex config']);
  execFileSync('git', ['-C', repo, 'push', '-q', 'origin', 'HEAD:refs/heads/hooked']);
  execFileSync('git', ['-C', repo, 'reset', '-q', '--hard', 'HEAD~1']);
  const hooked = spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', 'codex', '--repo', repo, '--branch', 'hooked', '--brief-file', brief('clean'), '--permission-mode', 'auto'], { env, encoding: 'utf8' });
  assert.equal(hooked.status, 2);
  assert.match(hooked.stderr, /^the branch has .*\.codex\/config\.toml/);
  // In a linked worktree, Codex also reads the main checkout's .codex.
  mkdirSync(join(repo, '.codex'));
  writeFileSync(join(repo, '.codex', 'hooks.json'), '{}\n');
  const rooted = spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', 'codex', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto'], { env, encoding: 'utf8' });
  assert.equal(rooted.status, 2);
  assert.match(rooted.stderr, /^the main checkout has /);
  rmSync(join(repo, '.codex'), { recursive: true });
  // OpenCode loads a checkout's opencode.json as project config, which can add plugins.
  writeFileSync(join(repo, 'opencode.json'), '{}\n');
  execFileSync('git', ['-C', repo, 'add', 'opencode.json']);
  execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'opencode config']);
  execFileSync('git', ['-C', repo, 'push', '-q', 'origin', 'HEAD:refs/heads/configured']);
  execFileSync('git', ['-C', repo, 'reset', '-q', '--hard', 'HEAD~1']);
  const configured = spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', 'opencode', '--repo', repo, '--branch', 'configured', '--brief-file', brief('clean'), '--permission-mode', 'auto'], { env, encoding: 'utf8' });
  assert.equal(configured.status, 2);
  assert.match(configured.stderr, /^the branch has .*opencode\.json/);

  const dirty = provider('start', '--sandbox', 'none', '--agent', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/x', '--brief-file', brief('commit'), '--permission-mode', 'auto').out;
  const status = await finished(dirty.job);
  assert.equal(status.status, 'done');
  assert.equal(status.result.summary, 'commit');
  const refused = provider('cleanup', dirty.job);
  assert.equal(refused.code, 1);
  assert.equal(refused.out.removed, false);
  assert.equal(existsSync(join(dirty.worktree, 'x.txt')), true);
});

test('plain provider: worker end logged with its signal when the CLI is killed with SIGKILL', async () => {
  const root = mkdtempSync(join(tmpdir(), 'plain-killed-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  // A Claude Code that passes the version and plugin checks of a start, then kills itself.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nif [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi\n${pluginList()}\nkill -9 $$\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME };
  const provider = (...args: string[]) => JSON.parse(spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' }).stdout);
  writeFileSync(join(root, 'brief.md'), 'brief');
  const { job } = provider('start', '--sandbox', 'none', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto');
  for (let i = 0; i < 100 && provider('status', job).status === 'running'; i++) await sleep(100);
  assert.match(readFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', job, 'worker.log'), 'utf8'), /^\d{4}-\d\d-\d\dT\S+Z worker ended: signal SIGKILL\n$/);

  // A stop signals the job's process group: the CLI's end is logged too. The stop waits for the CLI to run, as a signal before then
  // ends the job's process before it runs the CLI, with no end to log.
  const ran = join(root, 'ran');
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nif [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi\n${pluginList()}\ntouch '${ran}'\nexec sleep 30\n`, { mode: 0o755 });
  const slow = provider('start', '--sandbox', 'none', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto');
  for (let i = 0; i < 100 && !existsSync(ran); i++) await sleep(100);
  assert.deepEqual(provider('stop', slow.job), { job: slow.job, stopped: true });
  assert.match(readFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', slow.job, 'worker.log'), 'utf8'), /^\d{4}-\d\d-\d\dT\S+Z worker ended: signal SIGTERM\n$/);
});

// A container engine that lists the containers of a JSON file, inspects them as Podman and Docker print them and logs each stop and rm.
const fakeEngine = (state: string) => `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const [cmd, ...rest] = process.argv.slice(2);
const all = JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8'));
const label = rest.find((a) => a.startsWith('label='))?.slice('label='.length);
appendFileSync(${JSON.stringify(state)} + '.calls', cmd + '\\n');
if (cmd === 'ps') console.log(all.filter((c) => c.Config.Labels && label in c.Config.Labels).map((c) => c.Id).join('\\n'));
else if (cmd === 'inspect') console.log(JSON.stringify(all.filter((c) => rest.includes(c.Id))));
else if (cmd === 'stop' || cmd === 'rm') appendFileSync(${JSON.stringify(state)} + '.' + cmd, rest.at(-1) + '\\n');
`;

test('plain provider: cleanup of a finished job removes the containers started from its worktree, a running finished container stopped first, and keeps every other; a live job keeps its own, and none goes while work is uncommitted', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plain-containers-')));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const state = join(root, 'containers.json');
  writeFileSync(join(bin, 'podman'), fakeEngine(state), { mode: 0o755 });
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\necho "Cannot connect to the Docker daemon" >&2\nexit 1\n', { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME };
  // A job of an ended worker (no process has its pid's start time), or with live of this running process, its worktree detached at origin's head.
  const job = (id: string, live = false) => {
    const worktree = join(root, 'repo.worktrees', `wt-${id}`);
    execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '--detach', worktree, 'origin/main']);
    const dir = join(root, 'state', 'cedarloom', 'session', 'plain', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'job.json'), JSON.stringify({ job: id, pid: live ? process.pid : 999999, started: live ? startTime(process.pid) : 'never', repo, worktree, gitDir: execFileSync('git', ['-C', worktree, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim(), branch: 'main' }));
    return worktree;
  };
  const container = (Id: string, Running: boolean, labels: Record<string, string> | null) => ({ Id, Name: `/${Id}-name`, State: { Running }, Config: { Labels: labels } });
  const cleanup = (id: string) => {
    const r = spawnSync(process.execPath, [SCRIPT, 'cleanup', id], { env, encoding: 'utf8' });
    return { code: r.status, out: JSON.parse(r.stdout) };
  };
  const logged = (cmd: string) => (existsSync(`${state}.${cmd}`) ? readFileSync(`${state}.${cmd}`, 'utf8').trim().split('\n') : []);
  const removedIds = () => logged('rm');

  const a = '00000000-0000-4000-8000-00000000000a';
  const wtA = job(a);
  writeFileSync(state, JSON.stringify([
    container('mine', false, { 'devcontainer.local_folder': wtA }),
    container('composed', false, { 'com.docker.compose.project.working_dir': `${wtA}/.devcontainer` }),
    container('sibling', false, { 'devcontainer.local_folder': `${wtA}-other` }),
    container('dotted', false, { 'devcontainer.local_folder': `${wtA}/../elsewhere` }),
    container('unlabelled', false, null),
  ]));
  const removedA = cleanup(a);
  assert.equal(removedA.out.removed, true);
  // The docker that cannot be read holds nothing back.
  assert.equal(removedA.out.containers.kept.length, 1);
  assert.deepEqual(removedIds(), ['mine', 'composed']);
  assert.equal(existsSync(wtA), false);

  const b = '00000000-0000-4000-8000-00000000000b';
  const wtB = job(b);
  writeFileSync(state, JSON.stringify([container('busy', true, { 'devcontainer.local_folder': wtB }), container('done', false, { 'devcontainer.local_folder': wtB })]));
  const removedB = cleanup(b);
  assert.equal(removedB.out.removed, true);
  assert.equal(existsSync(wtB), false);
  assert.deepEqual(removedB.out.containers.stopped, ['podman busy-name']);
  assert.deepEqual(logged('stop'), ['busy']);
  assert.deepEqual(removedIds(), ['mine', 'composed', 'busy', 'done']);

  const d = '00000000-0000-4000-8000-00000000000d';
  const wtD = job(d, true);
  writeFileSync(state, JSON.stringify([container('live', true, { 'devcontainer.local_folder': wtD })]));
  assert.deepEqual(cleanup(d), { code: 1, out: { job: d, removed: false, reason: 'the worker is running; stop it first' } });
  assert.deepEqual(logged('stop'), ['busy']);
  assert.equal(existsSync(wtD), true);

  const c = '00000000-0000-4000-8000-00000000000c';
  const wtC = job(c);
  writeFileSync(join(wtC, 'notes.txt'), 'only here\n');
  writeFileSync(state, JSON.stringify([container('kept', false, { 'devcontainer.local_folder': wtC })]));
  const asked = logged('calls');
  assert.deepEqual(cleanup(c), { code: 1, out: { job: c, removed: false, reason: 'uncommitted changes in 1 paths' } });
  assert.equal(readFileSync(join(wtC, 'notes.txt'), 'utf8'), 'only here\n');
  assert.deepEqual(removedIds(), ['mine', 'composed', 'busy', 'done']);
  // Git alone decides that a folder stays: no engine is asked for it.
  assert.deepEqual(logged('calls'), asked);
});

test('plain provider: cleanup rewritten git file: a job whose worktree .git file points at another git folder, whose core.worktree names a host folder, is checked and removed through its own git folder, and the host folder is neither read nor touched', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plain-rewritten-')));
  const state = join(root, 'state');
  const clone = clonedRepo(root);
  const { id, worktree } = plainJob(state, clone);
  // A host folder with work of its own, and the .git file a container command wrote to reach it.
  const host = join(root, 'host');
  mkdirSync(host);
  initRepo(host);
  writeFileSync(join(host, 'secret.txt'), 'host only\n');
  gitAt(host)('config', 'core.worktree', host);
  writeFileSync(join(worktree, '.git'), `gitdir: ${join(host, '.git')}\n`);
  const salvage = join(root, 'salvage');
  const r = spawnSync(process.execPath, [SCRIPT, 'cleanup', id, '--salvage', salvage], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.equal(r.stderr, '');
  assert.deepEqual(JSON.parse(r.stdout), { job: id, removed: true, containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } });
  assert.deepEqual([existsSync(worktree), existsSync(salvage), readFileSync(join(host, 'secret.txt'), 'utf8')], [false, false, 'host only\n']);
  assert.equal(gitAt(host)('status', '--porcelain').toString(), '?? secret.txt\n');
  // A repository made at the worktree's top, in place of its .git file, holds history no check reads: the job stays.
  const made = plainJob(state, clone);
  rmSync(join(made.worktree, '.git'));
  initRepo(made.worktree);
  const kept = spawnSync(process.execPath, [SCRIPT, 'cleanup', made.id], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
  assert.deepEqual([kept.status, JSON.parse(kept.stdout)], [1, { job: made.id, removed: false, reason: 'its .git is a repository of its own, not the git folder its start recorded' }]);
  assert.equal(existsSync(join(made.worktree, '.git', 'HEAD')), true);
});

test('plain provider: cleanup of a job.json without a git folder takes the clone\'s record of its worktree: a clean one goes, work stays until its salvage, and an unrecorded folder and a path that leads to another worktree stay', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plain-unnamed-')));
  const state = join(root, 'state'), salvage = join(root, 'salvage');
  const clone = clonedRepo(root);
  const job = () => {
    const made = plainJob(state, clone);
    const file = join(state, 'cedarloom', 'session', 'plain', made.id, 'job.json');
    const { gitDir: _, ...older } = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify(older));
    return { ...made, folder: dirname(file) };
  };
  const cleanup = (id: string, ...args: string[]) => JSON.parse(spawnSync(process.execPath, [SCRIPT, 'cleanup', id, ...args], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' }).stdout);
  const clean = job();
  assert.equal(cleanup(clean.id).removed, true);
  assert.deepEqual([existsSync(clean.worktree), existsSync(clean.folder)], [false, false]);

  const work = job();
  writeFileSync(join(work.worktree, 'notes.txt'), 'only here\n');
  assert.equal(cleanup(work.id).reason, 'uncommitted changes in 1 paths');
  assert.equal(readFileSync(join(work.worktree, 'notes.txt'), 'utf8'), 'only here\n');
  gitAt(clone)('remote', 'set-head', 'origin', 'main');
  assert.equal(cleanup(work.id, '--salvage', salvage).salvaged, salvage);
  assert.match(readFileSync(join(salvage, 'changes.diff'), 'utf8'), /\+only here/);
  assert.equal(existsSync(work.worktree), false);

  // The user's own worktree of the same clone.
  const own = join(root, 'own');
  gitAt(clone)('worktree', 'add', '-q', '--detach', own, 'origin/main');
  // A worktree whose record is gone from the clone, and whose .git file names the user's own.
  const unrecorded = job();
  const record = gitAt(unrecorded.worktree)('rev-parse', '--absolute-git-dir').toString().trim();
  rmSync(record, { recursive: true });
  writeFileSync(join(unrecorded.worktree, '.git'), readFileSync(join(own, '.git')));
  assert.match(cleanup(unrecorded.id, '--salvage', join(root, 'none')).reason, /names no git folder \(gitDir\), and .* has no worktree at/);
  assert.ok(existsSync(join(unrecorded.worktree, 'README.md')));
  assert.ok(existsSync(join(own, 'README.md')));

  // A .. on the way to the user's own worktree.
  const led = job();
  const file = join(led.folder, 'job.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), worktree: `${led.worktree}/../../own` }));
  assert.match(cleanup(led.id).reason, /is not where a start makes one/);
  assert.ok(existsSync(join(own, 'README.md')));
});

test('plain provider: cleanup keeps a worktree that is not the job\'s own any more: a link in its place, one a job of another provider holds, one a start is making and one on a volume that may not be mounted', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plain-foreign-')));
  const state = join(root, 'state'), session = join(state, 'cedarloom', 'session');
  const clone = clonedRepo(root);
  const cleanup = (id: string, ...args: string[]) => JSON.parse(spawnSync(process.execPath, [SCRIPT, 'cleanup', id, ...args], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' }).stdout);
  const own = join(root, 'own');
  gitAt(clone)('worktree', 'add', '-q', '--detach', own, 'origin/main');
  writeFileSync(join(own, 'notes.txt'), 'only here\n');
  gitAt(clone)('remote', 'set-head', 'origin', 'main');
  const linked = plainJob(state, clone);
  rmSync(linked.worktree, { recursive: true });
  symlinkSync(own, linked.worktree);
  assert.equal(cleanup(linked.id, '--salvage', join(root, 'none')).reason, 'its worktree is no folder: a link or a file is in its place');
  assert.deepEqual([existsSync(join(own, '.git')), readFileSync(join(own, 'notes.txt'), 'utf8')], [true, 'only here\n']);

  // A folder on the way that is a link, to one where the user has a worktree of the same name; job.json names the git folder.
  const behind = plainJob(state, clone), theirs = join(root, 'theirs');
  const user = join(theirs, basename(behind.worktree));
  renameSync(`${clone}.worktrees`, join(root, 'moved'));
  gitAt(clone)('worktree', 'add', '-q', '--detach', user, 'origin/main');
  mkdirSync(join(session, 'plain', 'slots'), { recursive: true });
  symlinkSync(theirs, join(session, 'plain', 'slots', 'clone'));
  const file = join(session, 'plain', behind.id, 'job.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), worktree: join(session, 'plain', 'slots', 'clone', basename(user)), gitDir: gitAt(user)('rev-parse', '--absolute-git-dir').toString().trim() }));
  assert.match(cleanup(behind.id).reason, /is not where a start makes one/);
  assert.ok(existsSync(join(user, 'README.md')));

  const reused = plainJob(state, clone);
  const other = join(session, 'terminal', '00000000-0000-4000-8000-000000000001');
  mkdirSync(other, { recursive: true });
  // The start of the other job has not written its job.json yet, then it has.
  assert.equal(cleanup(reused.id).reason, 'a job that is starting may have made its worktree');
  writeFileSync(join(other, 'job.json'), JSON.stringify({ worktree: reused.worktree }));
  assert.equal(cleanup(reused.id).worktree, 'kept: job 00000000-0000-4000-8000-000000000001 holds it');
  assert.ok(existsSync(join(reused.worktree, 'README.md')));

  // One that a start made after the checks saw none there.
  dropWorktree(clone, reused.worktree, false, false);
  dropWorktree(clone, reused.worktree, true, false);
  assert.ok(existsSync(join(reused.worktree, 'README.md')));

  // The state folder moved: job.json names the worktree's old path.
  const moved = plainJob(state, clone), record = join(session, 'plain', moved.id, 'job.json');
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), worktree: join(root, 'old-state', 'slots', '1') }));
  assert.match(cleanup(moved.id).reason, /or a folder moved/);
  assert.ok(existsSync(record));

  const away = plainJob(state, clone);
  renameSync(`${clone}.worktrees`, join(root, 'away'));
  renameSync(clone, join(root, 'away-clone'));
  assert.match(cleanup(away.id).reason, /a volume may not be mounted/);
  assert.ok(existsSync(join(session, 'plain', away.id, 'job.json')));
});

test('plain provider: cleanup of a job whose worktree is gone makes git forget that worktree alone, not another whose folder is missing, and takes a locked or forgotten one', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plain-forget-'))), clone = clonedRepo(root), git = gitAt(clone);
  const [own, locked, other] = ['own', 'locked', 'other'].map((name) => join(root, name)) as [string, string, string];
  for (const path of [own, locked, other]) git('worktree', 'add', '-q', '--detach', path, 'origin/HEAD');
  git('worktree', 'lock', locked);
  for (const path of [own, locked, other]) rmSync(path, { recursive: true });
  // The second time git knows it no more.
  for (const path of [own, own, locked]) dropWorktree(clone, path, false, false);
  assert.deepEqual(git('worktree', 'list', '--porcelain').toString().split('\n').filter((l) => l.startsWith('worktree ')), [`worktree ${clone}`, `worktree ${locked}`, `worktree ${other}`]);
});

// A Claude Code session id, as Claude Code names one.
const SESSION = '596beaa6-1d50-456c-aa11-aa29e85e6bcc';
// A Claude Code fake that ends each turn without a result file, with a result object on session SESSION, or on a session id of
// another form when the brief is "odd": one of a stopped subagent when the
// brief starts with "subagent", printed again for a second turn of the same run, one of a usage limit when it is "limit". Run resumed on s1, it writes the result file when the brief ends
// with "once". Each run writes its arguments, one per line, to first.args or resumed.args in root. finished starts a job on a brief of
// its text and returns its status once it ended.
function resumeRig(name: string) {
  const root = mkdtempSync(join(tmpdir(), name));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
brief=$(cat .cedarloom/brief.md)
case "$*" in *"--resume "*) printf '%s\\n' "$@" > '${root}/resumed.args'
  case "$brief" in *once) printf '{"summary":"%s"}\\n' "$*" > .cedarloom/result.json; exit 0 ;; esac ;;
*) printf '%s\\n' "$@" > '${root}/first.args' ;; esac
case "$brief" in
subagent*) for i in 0 1; do echo '{"type":"result","result_index":'$i',"session_id":"${SESSION}","subagent_stats":{"killed":{"parent":0,"user":0,"system":1}}}'; done ;;
limit) echo '{"type":"result","session_id":"${SESSION}","is_error":true,"result":"You\u2019ve hit your limit · resets 2pm"}' ;;
odd) echo '{"type":"result","session_id":"test-gh-token-XYZ"}' ;;
*) echo '{"type":"result","session_id":"${SESSION}"}' ;;
esac
`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME };
  const provider = (...args: string[]) => JSON.parse(spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' }).stdout);
  const finished = async (text: string) => {
    writeFileSync(join(root, text), text);
    const { job } = provider('start', '--sandbox', 'none', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, text), '--permission-mode', 'auto');
    for (let i = 0; i < 100; i++) {
      const out = provider('status', job);
      if (out.status !== 'running') return out;
      await sleep(100);
    }
    throw new Error('the fake worker did not end');
  };
  const argv = (file: string) => readFileSync(join(root, file), 'utf8').split('\n').slice(0, -2);
  return { root, finished, argv };
}

// A clone with a fake claude and the plain provider on a state folder of its own: start takes the brief text and more options.
const slotted = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'session-slots-')));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin', 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  const env = { ...process.env, PATH: `${join(root, 'bin')}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME };
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' }));
  const start = (text: string, ...more: string[]) => {
    writeFileSync(join(root, `${text}.md`), text);
    return run('start', '--sandbox', 'none', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, `${text}.md`), '--permission-mode', 'auto', ...more);
  };
  const ended = async (job: string) => {
    for (let i = 0; i < 100; i++) {
      const out = run('status', job);
      if (out.status !== 'running') return out;
      await sleep(100);
    }
    throw new Error('the fake worker did not end');
  };
  return { root, run, start, ended };
};

test('plain provider: slot reused after cleanup: the next job on a clone gets the worktree path of one cleaned up, and a leftover job.json of the old job removes only its own folder', async () => {
  const { root, run, start, ended } = slotted();
  const first = start('clean');
  assert.match(first.worktree, /\/state\/cedarloom\/session\/plain\/slots\/repo-[0-9a-f]{12}\/1$/);
  assert.equal((await ended(first.job)).status, 'done');
  const folder = join(root, 'state', 'cedarloom', 'session', 'plain', first.job);
  cpSync(folder, join(root, 'kept'), { recursive: true });
  assert.equal(run('cleanup', first.job).removed, true);
  const next = start('clean');
  assert.equal(next.worktree, first.worktree);
  assert.equal((await ended(next.job)).status, 'done');
  cpSync(join(root, 'kept'), folder, { recursive: true });
  assert.deepEqual(run('cleanup', first.job), { job: first.job, removed: true, worktree: `kept: job ${next.job} holds it` });
  assert.equal(existsSync(join(next.worktree, '.cedarloom', 'result.json')), true);
  assert.equal(existsSync(folder), false);
});

test('plain provider: start worktree: a start in a worktree its caller made runs its worker there and makes no worktree; cleanup keeps that worktree and refuses a salvage, and the next start runs there again; a subfolder or --base with it is refused', async () => {
  const { root, run, start, ended } = slotted();
  const repo = join(root, 'repo');
  const given = join(root, 'given');
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '--detach', given, 'origin/HEAD']);
  const job = start('commit', '--worktree', given);
  assert.equal(job.worktree, given);
  assert.equal((await ended(job.job)).status, 'done');
  assert.equal(execFileSync('git', ['-C', given, 'log', '-1', '--format=%s'], { encoding: 'utf8' }), 'x\n');
  assert.equal(execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).split('\n').filter((l) => l.startsWith('worktree ')).length, 2);
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'session', 'plain', 'slots')), false);
  // The ended job holds the worktree until its cleanup.
  assert.throws(() => start('clean', '--worktree', given), { status: 2 });
  const salvage = spawnSync(process.execPath, [SCRIPT, 'cleanup', job.job, '--salvage', join(root, 'salvage')], { env: { ...process.env, XDG_STATE_HOME: join(root, 'state') }, encoding: 'utf8' });
  assert.deepEqual([salvage.status, JSON.parse(salvage.stdout).removed], [1, false]);
  assert.deepEqual(run('cleanup', job.job), { job: job.job, removed: true, worktree: 'kept: its caller\'s', containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } });
  assert.equal(existsSync(join(given, 'x.txt')), true);
  // The brief and result the first job left there make way for the next job's.
  const next = start('clean', '--worktree', given);
  assert.deepEqual([(await ended(next.job)).result.summary], ['clean']);
  for (const more of [['--worktree', join(given, '.cedarloom')], ['--worktree', given, '--base', 'main']]) assert.throws(() => start('clean', ...more), { status: 2 }, more.join(' '));
});

test('step output paths: plain start --read records each folder of earlier steps\' outputs in its job, and refuses a relative path, a file or a link', async () => {
  const { root, start, ended } = slotted();
  const first = join(root, 'run.out', 'a');
  const outputs = [first, join(root, 'run.out', 'b')];
  for (const folder of outputs) mkdirSync(folder, { recursive: true });
  const job = start('clean', ...outputs.flatMap((folder) => ['--read', folder]));
  const dir = join(root, 'state', 'cedarloom', 'session', 'plain', job.job);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8')).reads, outputs);
  // Claude Code may read them and not edit them.
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).permissions.allow, outputs.map((folder) => `Read(/${folder}/**)`));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).permissions.deny.slice(-2), outputs.map((folder) => `Edit(/${folder}/**)`));
  // A sandboxed launch gives its sandbox the same folders, which it reads and never writes.
  assert.deepEqual(boxJobOf(root, join(root, 'w'), join(root, 'repo'), { plugin: '', dirs: [], credentials: null }, outputs).outputs, outputs);
  await ended(job.job);
  writeFileSync(join(root, 'file'), '');
  symlinkSync(first, join(root, 'link'));
  // Nor a folder that holds or lies in the session providers' job folders.
  for (const folder of [join(root, 'state'), dir]) assert.throws(() => start('clean', '--read', folder), { status: 2 }, folder);
  for (const folder of ['run.out/a', join(root, 'file'), join(root, 'link'), join(root, 'gone'), '/']) assert.throws(() => checkReads([folder]), /^Error: usage: --read /, folder);
});

test('plain provider: leftover slot stays taken: a crashed job keeps its slot until its cleanup removes the worktree', async () => {
  const { root, run, start, ended } = slotted();
  const crashed = start('crash', '--worktrees-beside-clone');
  assert.equal((await ended(crashed.job)).status, 'failed');
  const other = start('clean', '--worktrees-beside-clone');
  assert.equal(other.worktree, join(root, 'repo.worktrees', 'slot-2'));
  assert.equal(run('cleanup', crashed.job).removed, true);
  const next = start('clean', '--worktrees-beside-clone');
  assert.equal(next.worktree, join(root, 'repo.worktrees', 'slot-1'));
  for (const job of [other, next]) await ended(job.job);
});

test('plain provider: a Claude Code worker that ends its turn while a subagent runs, which the session then stops, is resumed once on its session with an account switch allowed, and a second such end fails with that reason', async () => {
  const { root, finished, argv } = resumeRig('plain-resume-');
  const resumed = await finished('subagent once');
  assert.equal(resumed.status, 'done');
  const settings = join(root, 'state', 'cedarloom', 'session', 'plain', resumed.job, 'settings.json');
  assert.deepEqual(argv('first.args'), ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto', '--settings', settings]);
  assert.deepEqual(argv('resumed.args'), ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto', '--settings', settings, '--resume', SESSION, '--allow-account-switch']);
  const stopped = await finished('subagent twice');
  assert.equal(stopped.status, 'failed');
  assert.match(stopped.reason, /subagent/);
});

test('plain provider: a Claude Code worker resumes once after an end without result on its session, and one at its usage limit or with a session id of another form is not resumed', async () => {
  const { root, finished, argv } = resumeRig('plain-nudge-');
  const nudged = await finished('once');
  assert.equal(nudged.status, 'done');
  assert.deepEqual(argv('resumed.args').slice(-3), ['--resume', SESSION, '--allow-account-switch']);
  const again = await finished('twice');
  assert.deepEqual([again.status, again.limit], ['failed', undefined]);
  rmSync(join(root, 'resumed.args'));
  const limited = await finished('limit');
  assert.equal(limited.limit.agent, 'claude');
  assert.equal(existsSync(join(root, 'resumed.args')), false);
  // A session id of another form, which the worker's output can set to anything, never reaches --resume.
  assert.equal((await finished('odd')).status, 'failed');
  assert.equal(existsSync(join(root, 'resumed.args')), false);
});

test('plain provider: a Claude Code start without claude on PATH, or whose claude version is below 2.1.354, by number and not by text, is refused with exit 3 and leaves no worktree', () => {
  const root = mkdtempSync(join(tmpdir(), 'plain-version-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(root, 'brief'), 'build');
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME };
  const begin = () => spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief'), '--permission-mode', 'auto'], { env, encoding: 'utf8' });
  const start = (version: string) => {
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\nif [ "$1" = --version ]; then echo '${version} (Claude Code)'; fi\n${pluginList()}\n`, { mode: 0o755 });
    return begin();
  };
  const worktrees = () => execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).match(/^worktree /gm)?.length;

  // No claude on PATH: exit 3 too, by which the watcher takes the next agent.
  env.PATH = '/usr/bin:/bin';
  const missing = begin();
  assert.equal(missing.status, 3, missing.stderr);
  assert.equal(worktrees(), 1);
  env.PATH = `${bin}${delimiter}${process.env['PATH']}`;

  // 2.1.99 sorts after 2.1.354 as text.
  for (const version of ['2.1.353', '2.1.99']) {
    const refused = start(version);
    assert.equal(refused.status, 3, version);
    assert.match(refused.stderr, /2\.1\.354/);
    assert.equal(worktrees(), 1);
  }
  assert.equal(start('2.1.1000').status, 0);
  assert.equal(worktrees(), 2);
});

test('plain provider: an Antigravity start in auto that agy would run in its default mode is refused with exit 3 and leaves no worktree, and a worker whose reads were denied ends as a refused start', async () => {
  const root = mkdtempSync(join(tmpdir(), 'plain-agy-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  // agy 1.5's output on an account without --mode auto: the warning on its probe, else its conversation, one result event with a denied read
  // and no result file. Another turn would write one.
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
case "$*" in
  'plugin list --json') echo '[{"name":"cedarloom","enabled":true}]' ;;
  *--print-timeout*) echo 'warning: --mode auto is not available for this account; continuing in the default mode.' >&2 ;;
  *--conversation*) echo '{"summary":"read nothing"}' > .cedarloom/result.json ;;
  *) echo '{"event":"init","conversation_id":"66666666-7777-8888-9999-aaaaaaaaaaaa"}'
    echo '{"event":"result","result":{"status":"SUCCESS","num_turns":1,"denied_actions":[{"action":"read_file","display_name":"ReadFile"}]}}' ;;
esac
`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME };
  const start = (mode: string) => spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', 'antigravity', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief'), '--permission-mode', mode, '--model', 'gemini-x'], { env, encoding: 'utf8' });
  writeFileSync(join(root, 'brief'), 'build');

  const refused = start('auto');
  assert.equal(refused.status, 3);
  assert.equal(execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).match(/^worktree /gm)?.length, 1);

  const { job } = JSON.parse(start('bypassPermissions').stdout);
  for (let i = 0; i < 100; i++) {
    const out = JSON.parse(spawnSync(process.execPath, [SCRIPT, 'status', job], { env, encoding: 'utf8' }).stdout);
    if (out.status === 'running') { await sleep(100); continue; }
    assert.deepEqual([out.status, out.refused, out.result], ['failed', true, null]);
    return;
  }
  throw new Error('the fake worker did not end');
});

// A clone of a new origin, a fake claude (FAKE_CLAUDE) first on PATH that lists plugins, and the provider, with the start's stderr and exit code.
function withClaude(plugins: unknown[]) {
  const root = mkdtempSync(join(tmpdir(), 'plain-settings-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  const env: NodeJS.ProcessEnv & { PATH: string; XDG_STATE_HOME: string; XDG_CONFIG_HOME: string } = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), CODEX_HOME, FAKE_PLUGINS: JSON.stringify(plugins) };
  const brief = join(root, 'brief.md');
  writeFileSync(brief, 'build');
  const start = (...extra: string[]) => spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief, '--permission-mode', 'auto', ...extra], { env, encoding: 'utf8' });
  const settings = async (...extra: string[]) => {
    const r = start(...extra);
    assert.equal(r.status, 0, r.stderr);
    const { job } = JSON.parse(r.stdout);
    for (let i = 0; i < 100; i++) {
      if (JSON.parse(spawnSync(process.execPath, [SCRIPT, 'status', job], { env, encoding: 'utf8' }).stdout).status !== 'running') break;
      await sleep(100);
    }
    const dir = join(root, 'state', 'cedarloom', 'session', 'plain', job);
    assert.ok(readFileSync(join(dir, 'output.jsonl'), 'utf8').startsWith(`-p --output-format stream-json --verbose --permission-mode auto --settings ${join(dir, 'settings.json')} `));
    return JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
  };
  return { root, origin, repo, bin, env, brief, start, settings };
}

test('plain provider: worker settings: a Claude Code worker runs with --settings that deny git stash, git gc, gh pr merge and podman system reset and keep its hooks on; a project\'s settings env is pinned over, its values go to the worker\'s Bash commands, and the log names what was pinned', async () => {
  const at = withClaude([]);
  at.env['CLAUDE_CONFIG_DIR'] = join(at.root, 'claude');
  delete at.env['NODE_OPTIONS'];
  mkdirSync(join(at.repo, '.claude'));
  writeFileSync(join(at.repo, '.claude', 'settings.local.json'), '{"env":{"NODE_OPTIONS":"--require /p/x.cjs"}}');
  const { env, permissions, disableAllHooks, ...rest } = await at.settings();
  assert.equal(disableAllHooks, false);
  // Connectors off, and no key that would switch off the project's tool servers.
  assert.equal(rest.disableClaudeAiConnectors, true);
  assert.deepEqual(Object.keys(rest).filter((key) => /mcp/i.test(key)), []);
  assert.deepEqual(permissions.deny, ['Bash(git stash:*)', 'Bash(git gc:*)', 'Bash(gh pr merge:*)', 'Bash(podman system reset:*)']);
  assert.deepEqual([env.NODE_OPTIONS, env.CEDARLOOM_WORKER], ['', '1']);
  assert.equal(execFileSync('/bin/sh', ['-c', '. "$0"; printf %s "$NODE_OPTIONS"', env.CLAUDE_ENV_FILE], { env: {}, encoding: 'utf8' }), '--require /p/x.cjs');
  const jobs = join(at.env.XDG_STATE_HOME, 'cedarloom', 'session', 'plain');
  const log = readFileSync(join(jobs, readdirSync(jobs).find((name) => name !== 'slots') ?? '', 'worker.log'), 'utf8');
  assert.match(log, /keeps the environment it was started with for NODE_OPTIONS, set in /);
  assert.ok(!log.includes('x.cjs'), log);
});

test('plain provider: plugin allowlist: a Claude Code worker loads CedarLoom in settings and extension --plugins folders via --plugin-dir, every other plugin claude lists is off, Claude Code\'s own stay as set, and invalid or missing --plugins values are refused', async () => {
  const at = withClaude([{ id: 'cedarloom@cedarloom' }, { id: 'cedarloom-skills@cedarloom' }, { id: 'other@x' }, { id: 'core@builtin' }]);
  const pluginDir = join(at.root, 'ext-plugin');
  mkdirSync(pluginDir, { recursive: true });
  const realPlugin = realpathSync(pluginDir);
  const { enabledPlugins } = await at.settings('--plugins', JSON.stringify([pluginDir]));
  // CedarLoom's manifest names cedarloom-skills as a dependency.
  assert.deepEqual(enabledPlugins, { 'cedarloom@cedarloom': true, 'cedarloom-skills@cedarloom': true, 'other@x': false });
  const jobId = JSON.parse(at.start('--plugins', JSON.stringify([pluginDir])).stdout).job;
  const outputPath = join(at.env.XDG_STATE_HOME, 'cedarloom', 'session', 'plain', jobId, 'output.jsonl');
  for (let i = 0; i < 60 && !existsSync(outputPath); i++) await sleep(50);
  for (let i = 0; i < 60 && !readFileSync(outputPath, 'utf8').includes('--plugin-dir'); i++) await sleep(50);
  assert.ok(readFileSync(outputPath, 'utf8').includes(`--settings ${join(at.env.XDG_STATE_HOME, 'cedarloom', 'session', 'plain', jobId, 'settings.json')} --plugin-dir ${realPlugin} `));
  const bad = at.start('--plugins', 'wanted@y');
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--plugins must be a JSON list of absolute plugin folder paths/);
  for (const list of ['["relative/path"]', '["/"]', '["///"]', '["/tmp/../etc"]', '[1]']) assert.throws(() => pluginsOf(list), /--plugins must be a JSON list of absolute plugin folder paths/, list);
  const missing = at.start('--plugins', JSON.stringify([join(at.root, 'no-such-dir')]));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /is not an existing directory/);
  const linkDir = join(at.root, 'link-plugin');
  symlinkSync(pluginDir, linkDir);
  for (const link of [linkDir, `${linkDir}/`, `${linkDir}/.`]) assert.throws(() => pluginDirs([link]), /is not an existing directory/, link);
});

test('plain provider: a start is refused where Claude Code would run the worker without CedarLoom', () => {
  const { env, repo, start } = withClaude([]);
  const cases: [checked: string, why: RegExp][] = [[unmet('cedarloom@cedarloom'), /Dependency "cedarloom-skills@cedarloom" is disabled/], ['[{"id":"cedarloom@cedarloom","enabled":false}]', /cedarloom@cedarloom is off/], ['[{"id":"other@x","enabled":true}]', /cedarloom@cedarloom is not installed/]];
  for (const [checked, why] of cases) {
    env['FAKE_CHECKED'] = checked;
    const r = start();
    assert.equal(r.status, 3, checked);
    assert.match(r.stderr, /refused start: Claude Code would run the worker without CedarLoom: /);
    assert.match(r.stderr, why);
    assert.equal(execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).match(/^worktree /gm)?.length, 1);
  }
});

test('plain provider: an Antigravity start is refused while its CedarLoom plugin is off or not installed', () => {
  const { bin, env, repo, root } = withClaude([]);
  for (const listed of ['[{"name":"cedarloom","enabled":false}]', '[{"name":"other","enabled":true}]']) {
    writeFileSync(join(bin, 'agy'), `#!/bin/sh\necho '${listed}'\n`, { mode: 0o755 });
    const r = spawnSync(process.execPath, [SCRIPT, 'start', '--sandbox', 'none', '--agent', 'antigravity', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto', '--model', 'gemini-x'], { env, encoding: 'utf8' });
    assert.equal(r.status, 3, listed);
    assert.match(r.stderr, /an Antigravity worker would run without the CedarLoom hooks/);
  }
});

test('plain provider: under sandbox none the worker credentials of the user config are not read, and the CLI\'s argv and env are the same as without them', async () => {
  const { root, bin, env, start } = withClaude([]);
  // The credential variables a sandbox sets: none of the test's own reaches the worker either.
  const CREDENTIALS = /^(CLAUDE_CODE_OAUTH_TOKEN|GH_TOKEN|GH_ENTERPRISE_TOKEN|GH_CONFIG_DIR|GIT_CONFIG_|GIT_AUTHOR_|GIT_COMMITTER_|CEDARLOOM_)/;
  for (const key of Object.keys(env)) if (CREDENTIALS.test(key)) delete env[key];
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
printf '%s\\n' "$@"
env | sort
`, { mode: 0o755 });
  // Each run's argv and the variables the provider sets, as plain.mts documents them; the job id reads JOB.
  const job = join(root, 'state', 'cedarloom', 'session', 'plain', 'JOB');
  const argv = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto', '--settings', join(job, 'settings.json'), 'Read .cedarloom/brief.md in this folder and do what it says.'];
  const expect = (recorded: string) => {
    const lines = recorded.split('\n');
    assert.deepEqual(lines.slice(0, argv.length), argv);
    const vars = Object.fromEntries(lines.slice(argv.length).filter(Boolean).map((line: string) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
    assert.deepEqual([vars['COMPOSE_PROJECT_NAME'], vars['TMPDIR'], vars['PATH'], vars['XDG_STATE_HOME'], vars['XDG_CONFIG_HOME']], ['repo-JOB', join(job, 'tmp'), env.PATH, env.XDG_STATE_HOME, env.XDG_CONFIG_HOME]);
    assert.deepEqual(Object.keys(vars).filter((key) => CREDENTIALS.test(key)), []);
  };
  const recorded = async () => {
    const r = start();
    assert.equal(r.status, 0, r.stderr);
    const { job } = JSON.parse(r.stdout);
    for (let i = 0; i < 100 && JSON.parse(spawnSync(process.execPath, [SCRIPT, 'status', job], { env, encoding: 'utf8' }).stdout).status === 'running'; i++) await sleep(100);
    const output = readFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', job, 'output.jsonl'), 'utf8').replaceAll(job, 'JOB').replaceAll(job.slice(0, 8), 'JOB');
    // Its slot frees, so the next run has the same working folder.
    assert.equal(spawnSync(process.execPath, [SCRIPT, 'cleanup', job], { env }).status, 0);
    return output;
  };
  const before = await recorded();
  // Sources that would each refuse the start if read: a missing file, a world-readable one and a failing command.
  const open = join(root, 'open');
  writeFileSync(open, 'test-gh-token-XYZ\n', { mode: 0o644 });
  mkdirSync(join(env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
  writeFileSync(join(env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ workers: { tokens: { github: { file: open } }, claudeToken: { command: ['/bin/sh', '-c', 'exit 1'] }, signingKey: { file: join(root, 'none') } } }));
  const after = await recorded();
  expect(before);
  expect(after);
  assert.equal(after, before);
});

test('plain provider: worker temp: a worker runs with TMPDIR, an existing folder in its job folder, which status names', async () => {
  const { root, bin, env, start } = withClaude([]);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
[ -d "$TMPDIR" ] && echo "$TMPDIR"
`, { mode: 0o755 });
  const r = start();
  assert.equal(r.status, 0, r.stderr);
  const { job } = JSON.parse(r.stdout);
  let out;
  for (let i = 0; i < 100 && (out = JSON.parse(spawnSync(process.execPath, [SCRIPT, 'status', job], { env, encoding: 'utf8' }).stdout)).status === 'running'; i++) await sleep(100);
  const temp = join(root, 'state', 'cedarloom', 'session', 'plain', job, 'tmp');
  assert.deepEqual([readFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', job, 'output.jsonl'), 'utf8'), out.temp], [`${temp}\n`, temp]);
});

test('plain provider: brief-empty: a brief of whitespace only fetches nothing, starts no worker and fails with brief-empty', () => {
  const { origin, repo, bin, brief, start } = withClaude([]);
  // A branch only on origin: a start that fetched it would leave its remote-tracking ref.
  execFileSync('git', ['-C', origin, 'branch', 'only-origin']);
  // Any call of claude, the version probe first, leaves a mark.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\ntouch '${join(bin, 'ran')}'\n`, { mode: 0o755 });
  writeFileSync(brief, ' \n\t\n');
  const r = start('--branch', 'only-origin');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^brief-empty: /);
  assert.equal(spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', 'refs/remotes/origin/only-origin']).status, 1);
  assert.equal(existsSync(join(bin, 'ran')), false);
});

test('plain provider: pause and resume freeze and continue a running worker process group, and stop ends a paused one', async () => {
  const { root, bin, env, start } = withClaude([]);
  const gate = join(root, 'go');
  const tick = join(root, 'tick');
  // Writes a line to tick once gate exists, then writes result.json and exits.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
while [ ! -f '${gate}' ]; do sleep 0.05; done
echo ran > '${tick}'
mkdir -p .cedarloom
printf '{"pr":null,"summary":"resumed","followUps":[]}\\n' > .cedarloom/result.json
`, { mode: 0o755 });
  const run = (...args: string[]) => JSON.parse(spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' }).stdout);
  const started = start();
  assert.equal(started.status, 0, started.stderr);
  const { job } = JSON.parse(started.stdout);
  assert.deepEqual(run('pause', job), { job, paused: true });
  assert.equal(run('status', job).status, 'running');
  // While paused, creating gate does not let the process advance.
  writeFileSync(gate, '');
  await sleep(250);
  assert.equal(existsSync(tick), false);
  // Resuming lets it finish cleanly.
  assert.deepEqual(run('resume', job), { job, resumed: true });
  let out;
  for (let i = 0; i < 100 && (out = run('status', job)).status === 'running'; i++) await sleep(50);
  assert.equal(out.status, 'done');
  assert.equal(existsSync(tick), true);
  // A second worker paused and then stopped ends cleanly without hanging.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
exec sleep 60
`, { mode: 0o755 });
  const second = start('--branch', 'feat/paused-stop', '--base', 'main');
  assert.equal(second.status, 0, second.stderr);
  const { job: job2 } = JSON.parse(second.stdout);
  assert.deepEqual(run('pause', job2), { job: job2, paused: true });
  assert.deepEqual(run('stop', job2), { job: job2, stopped: true });
  assert.equal(run('status', job2).status, 'failed');
});

// The first SIGSTOP never leaves this process, as one that a program macOS is just starting misses.
test('plain provider: pause stops a worker whose process missed the first SIGSTOP', (t) => {
  const { pid } = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
  t.after(() => killGroup(pid));
  assert.ok(pid);
  const job = '00000000-0000-4000-8000-000000000001', folder = join(jobsDir(), job);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'job.json'), JSON.stringify({ job, pid, started: startTime(pid), script: true }));
  const kill = process.kill.bind(process);
  let missed = false;
  t.mock.method(process, 'kill', (target: number, signal?: NodeJS.Signals | number) => {
    if (missed || signal !== 'SIGSTOP') return kill(target, signal);
    missed = true;
    return true;
  });
  assert.deepEqual(pause(job), { job, paused: true });
  assert.deepEqual(groupStates(pid).map((state) => state[0]), ['T']);
});

test('plain provider: lingering process after result ends: a worker whose CLI wrote the result file and left a process in its group reads done while the process waits out the grace, and the group is gone after it', async (t) => {
  const { root, bin, env, start } = withClaude([]);
  env['CEDARLOOM_LINGER_MS'] = '5000';
  const child = join(root, 'child');
  // Writes the result file, leaves a sleep in the job's process group that holds no pipe, and exits.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
mkdir -p .cedarloom
printf '{"pr":null,"summary":"built","followUps":[]}\\n' > .cedarloom/result.json
sleep 300 >/dev/null 2>&1 &
echo $! > '${child}'
`, { mode: 0o755 });
  const r = start();
  assert.equal(r.status, 0, r.stderr);
  const { job } = JSON.parse(r.stdout);
  const { pid } = JSON.parse(readFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', job, 'job.json'), 'utf8'));
  t.after(() => killGroup(pid));
  const alive = () => groupAlive(pid);
  let out;
  for (let i = 0; i < 100 && (out = JSON.parse(spawnSync(process.execPath, [SCRIPT, 'status', job], { env, encoding: 'utf8' }).stdout)).status === 'running'; i++) await sleep(100);
  assert.equal(out.status, 'done');
  assert.equal(alive(), true);
  for (let i = 0; i < 150 && alive(); i++) await sleep(100);
  assert.equal(existsSync(child), true);
  assert.equal(alive(), false);
});

test('plain provider: leftover group after a failed end: a worker whose CLI exits without a result and leaves a process in its group reads failed, and stop ends that process', async (t) => {
  const { root, bin, env, start } = withClaude([]);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
sleep 300 >/dev/null 2>&1 &
`, { mode: 0o755 });
  const r = start();
  assert.equal(r.status, 0, r.stderr);
  const { job } = JSON.parse(r.stdout);
  const { pid } = JSON.parse(readFileSync(join(root, 'state', 'cedarloom', 'session', 'plain', job, 'job.json'), 'utf8'));
  t.after(() => killGroup(pid));
  const alive = () => groupAlive(pid);
  let out;
  for (let i = 0; i < 100 && (out = JSON.parse(spawnSync(process.execPath, [SCRIPT, 'status', job], { env, encoding: 'utf8' }).stdout)).status === 'running'; i++) await sleep(100);
  assert.equal(out.status, 'failed');
  assert.equal(alive(), true);
  const stopped = spawnSync(process.execPath, [SCRIPT, 'stop', job], { env, encoding: 'utf8' });
  assert.equal(JSON.parse(stopped.stdout || 'null')?.stopped, true, stopped.stderr + String(stopped.signal ?? stopped.status));
  for (let i = 0; i < 20 && alive(); i++) await sleep(100);
  assert.equal(alive(), false);
});

test('plain provider: detached process ends with its worker: after a result, a stop and a crash the process a worker detached is gone and worker.log names it, while a second running worker and its detached process go on', async (t) => {
  const { root, bin, env, brief, start } = withClaude([]);
  stopAfter(t, root);
  // Detaches a node process, writes its pid to the job's temp folder and ends with a result, or runs on where the brief says wait.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
'${process.execPath}' -e 'const c = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)", "left-server"], { detached: true, stdio: "ignore" }); require("node:fs").writeFileSync(process.env.TMPDIR + "/pid", String(c.pid)); c.unref()'
if [ "$(cat .cedarloom/brief.md)" = wait ]; then exec sleep 120; fi
mkdir -p .cedarloom
printf '{"pr":null,"summary":"built","followUps":[]}\\n' > .cedarloom/result.json
`, { mode: 0o755 });
  const run = (...args: string[]) => JSON.parse(spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' }).stdout);
  const worker = async (text: string, branch: string) => {
    writeFileSync(brief, text);
    const r = start('--branch', branch, '--base', 'main');
    assert.equal(r.status, 0, r.stderr);
    const { job } = JSON.parse(r.stdout);
    const dir = join(root, 'state', 'cedarloom', 'session', 'plain', job);
    let left = 0;
    for (let i = 0; i < 100 && !left; i++) { try { left = Number(readFileSync(join(dir, 'tmp', 'pid'), 'utf8')); } catch { await sleep(100); } }
    assert.ok(left);
    return { job, left, dir, pid: JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8')).pid as number };
  };
  const ended = async ({ left, dir }: { left: number; dir: string }) => {
    assert.equal(await gone(left), true);
    assert.match(readFileSync(join(dir, 'worker.log'), 'utf8'), new RegExp(`^\\S+Z process left by the worker stopped: ${left} .*left-server$`, 'm'));
  };
  const other = await worker('wait', 'feat/other');

  const done = await worker('build', 'feat/done');
  for (let i = 0; i < 100 && groupAlive(done.pid); i++) await sleep(100);
  await ended(done);
  assert.equal(run('status', done.job).status, 'done');

  const stopped = await worker('wait', 'feat/stopped');
  assert.deepEqual(run('stop', stopped.job), { job: stopped.job, stopped: true });
  await ended(stopped);

  const crashed = await worker('wait', 'feat/crashed');
  killGroup(crashed.pid);
  assert.equal(await gone(crashed.pid), true);
  assert.equal(run('status', crashed.job, '--dry-run').status, 'failed');
  assert.equal(groupAlive(crashed.left), true);
  assert.equal(run('status', crashed.job).status, 'failed');
  await ended(crashed);

  assert.equal(run('status', other.job).status, 'running');
  assert.equal(groupAlive(other.left), true);
});

test('plain provider: capabilities reports each flag per agent and refuses an unknown agent', () => {
  const cap = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, 'capabilities', ...args], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(cap('--agent', 'claude').stdout), { permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: true, worktree: true, read: true, note: true });
  assert.deepEqual(JSON.parse(cap('--agent', 'codex').stdout), { permissionMode: true, plugins: false, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true, read: true, note: true });
  assert.deepEqual(JSON.parse(cap('--agent', 'antigravity').stdout), { permissionMode: true, plugins: false, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: false, account: false, worktree: true, read: true, note: true });
  assert.equal(cap('--agent', 'gemini').status, 2);
  assert.equal(cap().status, 2);
});

test('plain provider: status names the session for Claude Code and Codex, and null for Antigravity', async () => {
  const sid = '11111111-2222-3333-4444-555555555555';
  const tid = '66666666-7777-8888-9999-aaaaaaaaaaaa';
  const { root, bin, env, repo, start } = withClaude([]);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$1" = --version ]; then echo '2.1.354 (Claude Code)'; exit 0; fi
${pluginList()}
mkdir -p .cedarloom
printf '{"pr":null,"summary":"ok","followUps":[]}\\n' > .cedarloom/result.json
printf '{"type":"result","session_id":"${sid}"}\\n'
`, { mode: 0o755 });
  const r = start();
  assert.equal(r.status, 0, r.stderr);
  const { job, worktree } = JSON.parse(r.stdout);
  let out;
  for (let i = 0; i < 100 && (out = JSON.parse(spawnSync(process.execPath, [SCRIPT, 'status', job], { env, encoding: 'utf8' }).stdout)).status === 'running'; i++) await sleep(50);
  assert.equal(out.status, 'done');
  assert.deepEqual(out.session, { id: sid, open: `cd '${worktree}' && claude --resume ${sid}` });

  // Codex: thread_id from thread.started event.
  writeFileSync(join(bin, 'codex'), `#!/bin/sh
mkdir -p .cedarloom
printf '{"pr":null,"summary":"ok","followUps":[]}\\n' > .cedarloom/result.json
printf '{"type":"thread.started","thread_id":"${tid}"}\\n{"type":"turn.completed"}\\n'
`, { mode: 0o755 });
  const brief = join(root, 'codex-brief.md');
  writeFileSync(brief, 'brief\n');
  const cr = spawnSync(process.execPath, [SCRIPT, 'start', '--repo', repo, '--branch', 'main', '--brief-file', brief, '--agent', 'codex', '--permission-mode', 'auto', '--sandbox', 'none'], { env, encoding: 'utf8' });
  assert.equal(cr.status, 0, cr.stderr);
  const { job: cjob, worktree: cwt } = JSON.parse(cr.stdout);
  for (let i = 0; i < 100 && (out = JSON.parse(spawnSync(process.execPath, [SCRIPT, 'status', cjob], { env, encoding: 'utf8' }).stdout)).status === 'running'; i++) await sleep(50);
  assert.equal(out.status, 'done');
  assert.deepEqual(out.session, { id: tid, open: `cd '${cwt}' && codex resume ${tid}` });

  // Antigravity: always null.
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
${AGY_LISTS}
mkdir -p .cedarloom
printf '{"pr":null,"summary":"ok","followUps":[]}\\n' > .cedarloom/result.json
printf '{"status":"SUCCESS"}\\n'
`, { mode: 0o755 });
  const ar = spawnSync(process.execPath, [SCRIPT, 'start', '--repo', repo, '--branch', 'main', '--brief-file', brief, '--agent', 'antigravity', '--permission-mode', 'bypassPermissions', '--sandbox', 'none'], { env, encoding: 'utf8' });
  assert.equal(ar.status, 0, ar.stderr);
  const { job: ajob } = JSON.parse(ar.stdout);
  for (let i = 0; i < 100 && (out = JSON.parse(spawnSync(process.execPath, [SCRIPT, 'status', ajob], { env, encoding: 'utf8' }).stdout)).status === 'running'; i++) await sleep(50);
  assert.equal(out.status, 'done');
  assert.equal(out.session, null);
});

test('plain provider: the status of a running Antigravity worker has the time of its last output', async (t) => {
  const { root, bin, env, repo, brief } = withClaude([]);
  // As agy does, it prints events while it works only as stream-json.
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
${AGY_LISTS}
case "$*" in *stream-json*) echo '{"event":"init","conversation_id":"66666666-7777-8888-9999-aaaaaaaaaaaa"}' ;; esac
exec sleep 60
`, { mode: 0o755 });
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' }));
  const { job } = run('start', '--repo', repo, '--branch', 'main', '--brief-file', brief, '--agent', 'antigravity', '--permission-mode', 'bypassPermissions', '--sandbox', 'none');
  t.after(() => run('stop', job));
  let out = run('status', job);
  for (let i = 0; i < 100 && out.lastOutput === null; i++) { await sleep(50); out = run('status', job); }
  assert.equal(out.status, 'running');
  assert.equal(out.lastOutput, statSync(join(root, 'state', 'cedarloom', 'session', 'plain', job, 'output.jsonl')).mtime.toISOString());
});

test('plain provider: cloneOriginUrl rewrites verified GitHub SSH aliases to HTTPS and leaves mismatched, non-GitHub or custom-SSH origins alone', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'clone-origin-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh
[ "$1" = '-G' ] || exit 2
shift
if [ "$1" = '-p' ]; then shift 2; fi
[ "$1" = '--' ] || exit 2
case "$2" in
  github-work|git@github-work|git@github.com-work|git@work.gh) echo 'hostname github.com' ;;
  gh-443|git@gh-443) echo 'hostname ssh.github.com' ;;
  gh-test|git@gh-test|git@work.ghe|git@ghe.example.com) echo 'hostname 127.0.0.1' ;;
  forge@gh-test|gh-other|git@gh-other|gitlab-work|git@gitlab-work) echo 'hostname gitlab.com' ;;
  *) echo "hostname $2" ;;
esac
`, { mode: 0o755 });
  const prevPath = process.env['PATH'];
  const prevGhHost = process.env['GH_HOST'];
  const prevGitSshCmd = process.env['GIT_SSH_COMMAND'];
  process.env['PATH'] = `${bin}${delimiter}${prevPath ?? ''}`;
  delete process.env['GH_HOST'];
  delete process.env['GIT_SSH_COMMAND'];
  t.after(() => {
    process.env['PATH'] = prevPath;
    if (prevGhHost === undefined) delete process.env['GH_HOST']; else process.env['GH_HOST'] = prevGhHost;
    if (prevGitSshCmd === undefined) delete process.env['GIT_SSH_COMMAND']; else process.env['GIT_SSH_COMMAND'] = prevGitSshCmd;
  });

  // Verified GitHub SSH aliases (dotless scp, dotted scp, suffixed scp, ssh://, ssh.github.com on 443) rewrite to https.
  assert.equal(cloneOriginUrl('github-work:acme/widgets.git', 'github'), 'https://github.com/acme/widgets.git');
  assert.equal(cloneOriginUrl('git@github-work:acme/widgets', 'github'), 'https://github.com/acme/widgets.git');
  assert.equal(cloneOriginUrl('git@work.gh:acme/widgets.git', 'github'), 'https://github.com/acme/widgets.git');
  assert.equal(cloneOriginUrl('git@github.com-work:acme/widgets.git', 'github'), 'https://github.com/acme/widgets.git');
  assert.equal(cloneOriginUrl('ssh://git@github-work/acme/widgets.git', 'github'), 'https://github.com/acme/widgets.git');
  assert.equal(cloneOriginUrl('ssh://git@gh-443:443/acme/widgets.git', 'github'), 'https://github.com/acme/widgets.git');

  // Non-GitHub providers have no sandbox credential helper yet and stay untouched.
  assert.equal(cloneOriginUrl('gitlab-work:group/proj.git', 'gitlab'), 'gitlab-work:group/proj.git');

  // GH_HOST with port: dotless scp, dotted scp, direct scp, and ssh:// aliases all rewrite to https://<GH_HOST>/owner/repo.git.
  process.env['GH_HOST'] = '127.0.0.1:8443';
  assert.equal(cloneOriginUrl('gh-test:acme/widgets.git', 'github'), 'https://127.0.0.1:8443/acme/widgets.git');
  assert.equal(cloneOriginUrl('git@work.ghe:acme/widgets.git', 'github'), 'https://127.0.0.1:8443/acme/widgets.git');
  assert.equal(cloneOriginUrl('git@ghe.example.com:acme/widgets.git', 'github'), 'https://127.0.0.1:8443/acme/widgets.git');
  assert.equal(cloneOriginUrl('ssh://git@gh-test/acme/widgets.git', 'github'), 'https://127.0.0.1:8443/acme/widgets.git');

  // Security: mismatched hosts, Match user redirects, unconfigured aliases, GIT_SSH_COMMAND, and non-SSH URLs stay untouched.
  assert.equal(cloneOriginUrl('gh-other:acme/widgets.git', 'github'), 'gh-other:acme/widgets.git');
  assert.equal(cloneOriginUrl('forge@gh-test:acme/widgets.git', 'github'), 'forge@gh-test:acme/widgets.git');
  delete process.env['GH_HOST'];
  assert.equal(cloneOriginUrl('unconfigured-alias:acme/widgets.git', 'github'), 'unconfigured-alias:acme/widgets.git');
  assert.equal(cloneOriginUrl('https://github.com/acme/widgets.git', 'github'), 'https://github.com/acme/widgets.git');
  assert.equal(cloneOriginUrl('/tmp/local-origin.git', 'github'), '/tmp/local-origin.git');
  process.env['GIT_SSH_COMMAND'] = 'ssh -F /tmp/custom_config';
  assert.equal(cloneOriginUrl('github-work:acme/widgets.git', 'github'), 'github-work:acme/widgets.git');
});
