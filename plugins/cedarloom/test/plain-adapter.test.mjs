import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { containersOf, removeJob } from '../adapter/plain.mts';
import { initRepo } from './git-repo.mjs';

const SCRIPT = fileURLToPath(new URL('../adapter/plain.mts', import.meta.url));
const { readResult } = await import(SCRIPT);

// A stand-in for each host's CLI: it prints its arguments and its Compose project to the worker log, reads the brief from the worktree, commits a file when the brief says so, and writes the result file.
const FAKE_CLAUDE = `#!/bin/sh
echo "$@"
echo "$COMPOSE_PROJECT_NAME"
brief=$(cat .cedarloom/brief.md)
if [ "$brief" = commit ]; then
  echo x > x.txt
  git add x.txt
  git -c user.email=t@example.com -c user.name=t -c commit.gpgsign=false commit -qm x
fi
mkdir -p .cedarloom
printf '{"pr":null,"summary":"%s","followUps":[]}\\n' "$brief" > .cedarloom/result.json
`;

test('readResult turns a pr number into the pull request URL of origin\'s repository and refuses a pr of another', (t) => {
  const ghHost = process.env.GH_HOST;
  t.after(() => { if (ghHost !== undefined) process.env.GH_HOST = ghHost; });
  delete process.env.GH_HOST;
  const worktree = mkdtempSync(join(tmpdir(), 'result-'));
  mkdirSync(join(worktree, '.cedarloom'));
  const read = (pr) => {
    writeFileSync(join(worktree, '.cedarloom/result.json'), JSON.stringify({ pr }));
    return readResult(worktree, () => 'git@github.com:o/r.js.git\n').pr;
  };
  assert.equal(read(12), 'https://github.com/o/r.js/pull/12');
  assert.equal(read('https://github.com/O/R.js/pull/3'), 'https://github.com/o/r.js/pull/3');
  for (const pr of ['https://github.com/o/rxjs/pull/1', 'https://example.com/o/r.js/pull/1', 'https://github.com/o/r.js/pull/1/files', '12', 0, -1, 1.5, true]) {
    assert.throws(() => read(pr), { message: '.cedarloom/result.json: pr is no pull request URL or number of o/r.js' }, String(pr));
  }
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"pr":null}');
  assert.equal(readResult(worktree, () => { throw new Error('origin read for no pr'); }).pr, null);
});

test('plain adapter: start runs the host\'s CLI in the permission mode, model and effort given and refuses another mode; cleanup removes a finished clean worktree, also one beside the clone, and refuses one with an unpushed commit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'plain-adapter-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const cli of ['claude', 'codex', 'agy']) writeFileSync(join(bin, cli), FAKE_CLAUDE, { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, XDG_STATE_HOME: join(root, 'state') };
  const adapter = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.stderr, '');
    return { code: r.status, out: JSON.parse(r.stdout) };
  };
  const finished = async (job) => {
    for (let i = 0; i < 100; i++) {
      const { out } = adapter('status', job);
      if (out.status !== 'running') return out;
      await sleep(100);
    }
    throw new Error('the fake worker did not end');
  };
  const brief = (text) => {
    const path = join(root, `${text}.md`);
    writeFileSync(path, text);
    return path;
  };

  const refusedMode = spawnSync(process.execPath, [SCRIPT, 'start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'plan'], { env, encoding: 'utf8' });
  assert.equal(refusedMode.status, 2);
  assert.match(refusedMode.stderr, /--permission-mode must be one of default, acceptEdits, auto, dontAsk, bypassPermissions/);

  const clean = adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'acceptEdits', '--model', 'sonnet', '--effort', 'high').out;
  assert.equal((await finished(clean.job)).status, 'done');
  const log = (job) => readFileSync(join(root, 'state', 'cedarloom', 'plain-adapter', job, 'worker.log'), 'utf8');
  const PROMPT = 'Read .cedarloom/brief.md in this folder and do what it says.';
  assert.equal(log(clean.job), `-p --permission-mode acceptEdits --model sonnet --effort high ${PROMPT}\nrepo-${clean.job.slice(0, 8)}\n`);
  assert.deepEqual(adapter('cleanup', clean.job), { code: 0, out: { job: clean.job, removed: true } });
  assert.equal(existsSync(clean.worktree), false);

  // Codex and Antigravity run unattended in auto and bypassPermissions only, each with its own flags.
  const refusedHost = spawnSync(process.execPath, [SCRIPT, 'start', '--host', 'codex', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'acceptEdits'], { env, encoding: 'utf8' });
  assert.equal(refusedHost.status, 2);
  assert.match(refusedHost.stderr, /--permission-mode must be one of auto, bypassPermissions for codex/);
  const codex = adapter('start', '--host', 'codex', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto', '--model', 'gpt-x', '--effort', 'xhigh').out;
  assert.equal((await finished(codex.job)).status, 'done');
  assert.ok(log(codex.job).startsWith(`exec --approve-for-me -c sandbox_workspace_write.network_access=true --dangerously-bypass-hook-trust -m gpt-x -c model_reasoning_effort="xhigh" ${PROMPT}`));
  adapter('cleanup', codex.job);
  const agy = adapter('start', '--host', 'antigravity', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'bypassPermissions', '--model', 'gemini-x').out;
  assert.equal((await finished(agy.job)).status, 'done');
  assert.equal(log(agy.job), `--dangerously-skip-permissions --model gemini-x -p ${PROMPT}\nrepo-${agy.job.slice(0, 8)}\n`);
  adapter('cleanup', agy.job);

  // Two workers of one repository started at once each get their own Compose project, so devcontainer up makes two containers.
  // The project name keeps only what Compose takes from the clone's folder name.
  const odd = join(root, '_My.Repo');
  execFileSync('git', ['clone', '-q', origin, odd]);
  const first = adapter('start', '--host', 'claude', '--repo', odd, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto').out;
  const second = adapter('start', '--host', 'claude', '--repo', odd, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto').out;
  for (const job of [first.job, second.job]) {
    assert.equal((await finished(job)).status, 'done');
    assert.equal(log(job).split('\n')[1], `myrepo-${job.slice(0, 8)}`);
    adapter('cleanup', job);
  }

  // A Codex worker runs hooks without trust, so it refuses a branch that could carry its own.
  mkdirSync(join(repo, '.codex'));
  writeFileSync(join(repo, '.codex', 'config.toml'), 'model = "x"\n');
  execFileSync('git', ['-C', repo, 'add', '.codex']);
  execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'codex config']);
  execFileSync('git', ['-C', repo, 'push', '-q', 'origin', 'HEAD:refs/heads/hooked']);
  execFileSync('git', ['-C', repo, 'reset', '-q', '--hard', 'HEAD~1']);
  const hooked = spawnSync(process.execPath, [SCRIPT, 'start', '--host', 'codex', '--repo', repo, '--branch', 'hooked', '--brief-file', brief('clean'), '--permission-mode', 'auto'], { env, encoding: 'utf8' });
  assert.equal(hooked.status, 2);
  assert.match(hooked.stderr, /^the branch has .*\.codex\/config\.toml/);
  // In a linked worktree, Codex also reads the main checkout's .codex.
  mkdirSync(join(repo, '.codex'));
  writeFileSync(join(repo, '.codex', 'hooks.json'), '{}\n');
  const rooted = spawnSync(process.execPath, [SCRIPT, 'start', '--host', 'codex', '--repo', repo, '--branch', 'main', '--brief-file', brief('clean'), '--permission-mode', 'auto'], { env, encoding: 'utf8' });
  assert.equal(rooted.status, 2);
  assert.match(rooted.stderr, /^the main checkout has /);
  rmSync(join(repo, '.codex'), { recursive: true });

  const beside = adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('beside'), '--permission-mode', 'auto', '--worktrees-beside-clone').out;
  assert.equal(beside.worktree, join(realpathSync(root), 'repo.worktrees', beside.job));
  assert.equal((await finished(beside.job)).status, 'done');
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'plain-adapter', beside.job, 'job.json')), true);
  assert.deepEqual(adapter('cleanup', beside.job), { code: 0, out: { job: beside.job, removed: true } });
  assert.equal(existsSync(beside.worktree), false);
  assert.equal(existsSync(join(root, 'state', 'cedarloom', 'plain-adapter', beside.job)), false);

  const dirty = adapter('start', '--host', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/x', '--brief-file', brief('commit'), '--permission-mode', 'auto').out;
  const status = await finished(dirty.job);
  assert.equal(status.status, 'done');
  assert.equal(status.result.summary, 'commit');
  const refused = adapter('cleanup', dirty.job);
  assert.equal(refused.code, 1);
  assert.equal(refused.out.removed, false);
  assert.equal(existsSync(join(dirty.worktree, 'x.txt')), true);
});

test('plain adapter: the container lookup takes only containers labelled with exactly the worktree', () => {
  const id = (c) => c.repeat(64);
  const inspected = [
    { Id: id('a'), Name: '/docker-name', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree' } } },
    { Id: id('b'), Name: 'podman-name', Config: { Labels: { 'devcontainer.local_folder': '/real/state/job/worktree' } } },
    { Id: id('c'), Name: 'sibling', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree-2' } } },
    { Id: id('d'), Name: 'below', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree/sub' } } },
    { Id: id('e'), Name: 'other-label', Config: { Labels: { 'devcontainer.config_file': '/state/job/worktree' } } },
    { Id: id('f'), Name: 'no-labels', Config: { Labels: null } },
    { Id: '--all', Name: 'flag-id', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree' } } },
    { Id: id('1'), Name: '', Config: { Labels: { 'devcontainer.local_folder': '/state/job/worktree' } } },
  ];
  assert.deepEqual(containersOf(inspected, ['/state/job/worktree', '/real/state/job/worktree']), [
    { id: id('a'), name: 'docker-name' },
    { id: id('b'), name: 'podman-name' },
    { id: id('1'), name: id('1') },
  ]);
});

test('plain adapter: cleanup removes the containers labelled with the worktree before the job, and keeps the job while an engine cannot be read', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'plain-containers-')));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  initRepo(repo);
  // The worktree is gone already: the job folder still goes, and so do its containers.
  const worktree = join(root, 'worktree');
  const id = 'f'.repeat(64);
  const calls = join(root, 'calls');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = `${bin}${delimiter}${path}`;
  const podman = (body) => writeFileSync(join(bin, 'podman'), `#!/bin/sh\necho "$@" >> '${calls}'\n${body}\n`, { mode: 0o755 });
  const job = (name) => { mkdirSync(join(root, name)); return name; };

  podman('echo "banner" >&2; echo "Error: cannot connect to Podman" >&2; exit 125');
  const kept = removeJob(root, job('kept'), { repo, worktree });
  assert.deepEqual(kept, { job: 'kept', removed: false, reason: 'containers not read, start the engine or take it off PATH: podman: Error: cannot connect to Podman' });
  assert.equal(existsSync(join(root, 'kept')), true);

  rmSync(calls);
  podman(`case "$1" in
  ps) echo ${id} ;;
  container) echo '[{"Id":"${id}","Name":"web","Config":{"Labels":{"devcontainer.local_folder":"${worktree}"}}}]' ;;
esac`);
  assert.deepEqual(removeJob(root, job('done'), { repo, worktree }), { job: 'done', removed: true, containers: ['podman web'] });
  assert.equal(existsSync(join(root, 'done')), false);
  assert.ok(readFileSync(calls, 'utf8').split('\n').includes(`rm --force --volumes ${id}`));
});
