// Test helper that installs an approved extension declaring a session provider into $XDG_STATE_HOME/cedarloom/extensions.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { program } from '../src/git.mts';
import { stateFolder } from '../src/state.mts';

const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

// Symlinks the host's git binary into a test's minimal bin folder (when a test sets PATH = bin alone).
export function linkGit(bin: string, env: NodeJS.ProcessEnv = process.env) {
  const realGit = program('git', env['PATH']);
  if (!realGit) throw new Error('git not found on PATH');
  const dest = join(bin, 'git');
  rmSync(dest, { force: true });
  symlinkSync(realGit, dest);
  return dest;
}

type Options = { id?: string; provider?: string; capability?: string; approved?: boolean; settings?: unknown; settingsValues?: unknown; env?: NodeJS.ProcessEnv; gitBin?: string };
// Writes an extension with a session provider script (ESM JS source) into the user-scope extension store and marks it approved.
// Returns "<id>/<provider>" for use as config.session or job.sessionProvider.
export function installSessionProvider(scriptSource: string, opts: Options = {}) {
  const {
    id = 'test-session',
    provider = 'fake',
    capability = 'session',
    approved = true,
    settings,
    settingsValues,
    env = process.env,
    gitBin = program('git', env['PATH']) ?? program('git'),
  } = opts;
  if (!gitBin) throw new Error('git not found on PATH');

  const store = join(stateFolder(env), 'extensions');
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const extDir = join(store, id);
  rmSync(extDir, { recursive: true, force: true });
  mkdirSync(join(extDir, 'bin'), { recursive: true });

  writeFileSync(join(extDir, 'bin', 'provider.mjs'), scriptSource);
  const entry = join(extDir, 'bin', 'run.sh');
  // Portable sh wrapper avoids Linux's 127-byte shebang limit and spaces in process.execPath.
  writeFileSync(entry, `#!/bin/sh\nexec ${quote(process.execPath)} bin/provider.mjs "$@"\n`);
  chmodSync(entry, 0o755);

  const manifest = {
    id,
    version: '1.0.0',
    description: `Test session provider ${id}/${provider}.`,
    providers: [{ name: provider, capability, argv: ['bin/run.sh'] }],
    ...(settings ? { settings } : {}),
  };
  writeFileSync(join(extDir, 'cedarloom-extension.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const git = (...args: string[]) => execFileSync(gitBin, ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
    cwd: extDir,
    env: {
      PATH: env['PATH'] ?? process.env['PATH'],
      HOME: env['HOME'] ?? process.env['HOME'],
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  const commit = git('rev-parse', 'HEAD');

  const recordsFile = join(store, 'extensions.json');
  let records: Record<string, unknown> = {};
  try { records = JSON.parse(readFileSync(recordsFile, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  records[id] = {
    source: pathToFileURL(extDir).href,
    commit,
    approved,
    ...(approved ? { approvedCommit: commit, approvedAt: new Date().toISOString() } : {}),
    added: new Date().toISOString(),
    manifest,
  };
  writeFileSync(recordsFile, `${JSON.stringify(records, null, 2)}\n`, { mode: 0o600 });

  if (settingsValues !== undefined) {
    const settingsFile = join(store, 'settings.json');
    let allSettings: Record<string, unknown> = {};
    try { allSettings = JSON.parse(readFileSync(settingsFile, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    allSettings[id] = settingsValues;
    writeFileSync(settingsFile, `${JSON.stringify(allSettings, null, 2)}\n`, { mode: 0o600 });
  }

  return `${id}/${provider}`;
}

// Adds an approved extension whose agent plugin fails its check, as its folder is not there; the function it returns takes it out again.
export function breakPlugins(env: NodeJS.ProcessEnv = process.env): () => void {
  const file = join(stateFolder(env), 'extensions', 'extensions.json'), before = readFileSync(file, 'utf8'), commit = 'e'.repeat(40);
  const manifest = { id: 'acme', version: '1.0.0', description: 'Test.', agentPlugins: [{ name: 'acme', path: 'plugin' }] };
  writeFileSync(file, JSON.stringify({ ...JSON.parse(before), acme: { source: 'https://github.com/acme/ext', commit, approved: true, approvedCommit: commit, manifest } }));
  return () => writeFileSync(file, before);
}
