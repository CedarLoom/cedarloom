import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_ENV } from '../../packages/contracts/src/model.mts';
import { LOCK_FOLDER } from '../../packages/hosts/src/host.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

// Started from a git hook or `git rebase --exec`, these name the caller's repository: a test's `git -C <fixture>` would then init, configure and commit there.
for (const v of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX']) delete process.env[v];
// A developer's GH_HOST would move every link the repository provider builds and accepts off github.com, the host of the fixtures.
delete process.env.GH_HOST;
// The other providers' hosts likewise, as the fixtures use each provider's default host.
for (const name of ['GITLAB_HOST', 'GITEA_HOST', 'FORGEJO_HOST', 'AZURE_DEVOPS_ORG_URL']) delete process.env[name];
// A developer's model keys would have a test ask the vendors' hosts for a route.
for (const name of Object.values(MODEL_ENV).flatMap((env) => Object.values(env))) delete process.env[name];

// Node.js 22 keeps no stripped TypeScript in its compile cache (ts-strip-cache.mjs): the test process and every child it starts read it
// from one cache, a private folder the first test process of a run makes and removes on exit.
if (process.versions.node.startsWith('22.')) {
  const hook = fileURLToPath(new URL('ts-strip-cache.mjs', import.meta.url));
  if (!process.env.CL_TS_STRIP_CACHE) {
    const cache = testFolder('cl-ts-strip-');
    process.env.CL_TS_STRIP_CACHE = cache;
    process.on('exit', () => rmSync(cache, { recursive: true, force: true }));
  }
  const option = `--import=${JSON.stringify(hook)}`;
  if (!process.env.NODE_OPTIONS?.includes(option)) {
    await import(hook);
    process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, option].filter(Boolean).join(' ');
  }
}

// The lock of a developer's machine would decide the guard's rules in place of a test's config (hide-lock.mjs).
if (existsSync(LOCK_FOLDER)) {
  const hide = fileURLToPath(new URL('hide-lock.mjs', import.meta.url));
  await import(hide);
  process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--import=${JSON.stringify(hide)}`].filter(Boolean).join(' ');
}

// Tests leave their mkdtemp folders behind: each test process (and its children) gets its own temp folder in the run folder, removed on exit.
const dir = testFolder('t-');
delete process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
// A watcher's worker has these name the installed plugins: tests read the checkout's own.
for (const name of ['CEDARLOOM_PLUGIN_DIR', 'CEDARLOOM_SKILLS_DIR']) delete process.env[name];
// A real-engine test, asked for with CEDARLOOM_ENGINE_TEST on its own command: the engines, and the config, data and temp folders Podman
// finds its machine and its storage by, stay as they are. Never export it for other tests: they need the isolation below.
const engineTest = Boolean(process.env.CEDARLOOM_ENGINE_TEST);
// The user config of the developer would switch the hooks' features, XDG_DATA_HOME could point at the host's clones, the guard would log actions to the host's state folder, and host plugin dirs would diverge from CI's plugin-tests job: each test process starts isolated.
if (!engineTest) delete process.env.CEDARLOOM_STATE_DIR;
Object.assign(process.env, {
  ...(engineTest ? {} : { TMPDIR: dir, TEMP: dir, TMP: dir, XDG_CONFIG_HOME: join(dir, 'config'), XDG_DATA_HOME: join(dir, 'data'), XDG_STATE_HOME: join(dir, 'state') }),
  CLAUDE_CONFIG_DIR: join(dir, 'claude'),
  // The cleanup of a watcher that a test starts removes old session scratch folders there.
  CLAUDE_CODE_TMPDIR: dir,
  CODEX_HOME: join(dir, 'codex'),
  COPILOT_HOME: join(dir, 'copilot'),
  ANTIGRAVITY_HOME: join(dir, 'antigravity'),
});
// A session provider's cleanup lists and removes the containers of a job's worktree: Podman and Docker on PATH list none, so no test reads or
// removes a container of this machine.
if (!engineTest) {
  const engines = join(dir, 'engines');
  mkdirSync(engines);
  for (const name of ['podman', 'docker']) writeFileSync(join(engines, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  process.env.PATH = `${engines}${delimiter}${process.env.PATH}`;
}
// A test that leaves a watcher or session process running from this folder (a supervisor detaches into a group of its own) fails its file:
// at the end every process that names the folder is killed, and its ids are reported.
const { reap } = await import('../../packages/shared/src/leftovers.mts');
// A test process ended early (a signal, a closed session) runs no exit handler: a shell in a group of its own waits for the end of its
// input, which comes with the end of this process, then kills what is left and removes the folder. It gets no variable of this
// process, so not the session tag by which Orca ends a session's processes.
let keeper;
if (process.platform !== 'win32') {
  const CODE = "const { reap } = await import(process.env.REAP); reap(process.env.DIR); (await import('node:fs')).rmSync(process.env.DIR, { recursive: true, force: true, maxRetries: 2, retryDelay: 1000 });";
  const env = { CODE, DIR: dir, NODE: process.execPath, REAP: new URL('../../packages/shared/src/leftovers.mts', import.meta.url).href };
  keeper = spawn('/bin/sh', ['-c', 'read -r _; exec "$NODE" --input-type=module -e "$CODE"'], { cwd: '/', env, detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  keeper.on('error', () => {});
  keeper.unref();
  keeper.stdin.unref();
}
process.on('exit', () => {
  const left = reap(dir, 3000);
  if (left.length) {
    console.error(`processes from this test's sandbox ${dir} still ran at the end and were killed: ${left.map(({ pid, command }) => `${pid} ${command}`).join(', ')}`);
    process.exitCode = 1;
  }
  // A process just killed, or one reap does not list, may still write here (ENOTEMPTY). Node 26 rounds retryDelay down to seconds.
  rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 1000 });
  keeper?.kill();
});
