import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { composeBuildConfig, containerConfig, imageKey, imageRepository, SCRIPT } from '../src/sandbox/devcontainer.mts';
import { initRepo } from '../../shared/test/git-repo.mts';

test('devcontainer: two worktrees with the same config and lockfile share a key; a lockfile or config change makes a new one, a worktree .env does not', () => {
  const worktree = (env: string, lock: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'devcontainer-'));
    mkdirSync(join(dir, '.devcontainer'));
    writeFileSync(join(dir, '.devcontainer', 'devcontainer.json'), '{ "build": { "dockerfile": "Dockerfile" } }');
    writeFileSync(join(dir, '.devcontainer', 'Dockerfile'), 'FROM node:22\n');
    writeFileSync(join(dir, '.devcontainer', '.env'), `WORKSPACE=${env}\n`);
    writeFileSync(join(dir, 'package-lock.json'), lock);
    return dir;
  };
  const key = (dir: string) => imageKey(join(dir, '.devcontainer', 'devcontainer.json'), {}, dir);
  const a = worktree('/a', '{}'), b = worktree('/b', '{}');
  assert.equal(key(a), key(b));
  assert.notEqual(key(worktree('/a', '{"v":2}')), key(a));
  writeFileSync(join(b, '.devcontainer', 'Dockerfile'), 'FROM node:24\n');
  assert.notEqual(key(b), key(a));
  // A config in the workspace root: the config and its Dockerfile, not the rest of the worktree.
  const root = worktree('/r', '{}');
  writeFileSync(join(root, 'Dockerfile'), 'FROM node:22\n');
  const rootKey = () => imageKey(join(root, '.devcontainer.json'), { build: { dockerfile: 'Dockerfile' } }, root);
  const before = rootKey();
  writeFileSync(join(root, 'src.js'), 'changed');
  assert.equal(rootKey(), before);
  writeFileSync(join(root, 'Dockerfile'), 'FROM node:24\n');
  assert.notEqual(rootKey(), before);
});

test('devcontainer: an empty dockerComposeFile keys the Compose files the dev container CLI finds: COMPOSE_FILE, else the one the workspace .env names, else docker-compose.yml and its override', (t) => {
  // A COMPOSE_FILE of the caller's shell would win over the defaults and the .env.
  const saved = process.env['COMPOSE_FILE'];
  t.after(() => { if (saved === undefined) delete process.env['COMPOSE_FILE']; else process.env['COMPOSE_FILE'] = saved; });
  delete process.env['COMPOSE_FILE'];
  const dir = mkdtempSync(join(tmpdir(), 'devcontainer-'));
  mkdirSync(join(dir, '.devcontainer'));
  for (const file of ['docker-compose.yml', 'docker-compose.override.yml', 'other.yml']) writeFileSync(join(dir, file), 'services: {}\n');
  const key = () => imageKey(join(dir, '.devcontainer', 'devcontainer.json'), { dockerComposeFile: [] }, dir);
  let n = 0;
  const changes = (file: string) => { const before = key(); writeFileSync(join(dir, file), `# ${n++}\n`); return key() !== before; };
  assert.deepEqual(['docker-compose.yml', 'docker-compose.override.yml', 'other.yml'].map(changes), [true, true, false]);
  writeFileSync(join(dir, '.env'), 'A=1\nCOMPOSE_FILE=other.yml\n');
  assert.deepEqual(['docker-compose.yml', 'other.yml'].map(changes), [false, true]);
  process.env['COMPOSE_FILE'] = 'docker-compose.yml';
  assert.deepEqual(['docker-compose.yml', 'other.yml'].map(changes), [true, false]);
});

test('devcontainer: the image repository is a valid name that tells two clones of one name apart', () => {
  const root = mkdtempSync(join(tmpdir(), 'devcontainer-clones-'));
  const clone = (...path: string[]) => { const dir = join(root, ...path); mkdirSync(dir, { recursive: true }); initRepo(dir); return dir; };
  assert.match(imageRepository(clone('acme', '.github')), /^cedarloom-github-[0-9a-f]{8}$/);
  assert.notEqual(imageRepository(clone('acme', 'app')), imageRepository(clone('fork', 'app')));
});

test('devcontainer: the container config leaves to the image what it was built with, so no lifecycle command runs twice', () => {
  const config = { build: { dockerfile: 'Dockerfile' }, features: { x: {} }, postCreateCommand: 'npm ci', remoteUser: 'node', containerEnv: { A: '1' }, mounts: ['source=x,target=/x,type=volume'], runArgs: ['--init'], workspaceFolder: '/w', configFilePath: { fsPath: '/w/.devcontainer/devcontainer.json' } };
  assert.deepEqual(containerConfig(config, { image: 'cedarloom-r:k' }, 'cedarloom-r-packages'), {
    runArgs: ['--init'],
    workspaceFolder: '/w',
    image: 'cedarloom-r:k',
    containerEnv: { npm_config_cache: '/cedarloom-packages/npm', npm_config_store_dir: '/cedarloom-packages/pnpm' },
    mounts: [{ type: 'volume', source: 'cedarloom-r-packages', target: '/cedarloom-packages', external: true }],
  });
});

test('devcontainer: a sandbox\'s runtime replaces the one the config\'s runArgs name, with its flags, and leaves them alone when unset', () => {
  const config = { image: 'x', runArgs: ['--init', '--runtime', 'runc', '--runtime=crun', '--runtime-flag', 'network=host', '--cap-add=SYS_PTRACE'] };
  const sandbox = { mounts: [], volumes: ['v:/v'], repo: '/r', root: '/r', workspace: '/w', source: '/w' };
  const runArgs = (runtime?: string) => containerConfig(config, { image: 'i' }, 'p', { ...sandbox, ...(runtime ? { runtime } : {}) }).runArgs;
  assert.deepEqual(runArgs('runsc'), ['--init', '--cap-add=SYS_PTRACE', '-v', 'v:/v', '--runtime=runsc']);
  assert.deepEqual(runArgs(), [...config.runArgs, '-v', 'v:/v']);
});

test('devcontainer: a file the Dockerfile copies from its build context changes the key; a file it does not copy, or copies from another stage, does not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'devcontainer-'));
  mkdirSync(join(dir, '.devcontainer'));
  mkdirSync(join(dir, 'scripts'));
  writeFileSync(join(dir, '.devcontainer', 'Dockerfile'), 'FROM node:22 AS base\n# COPY src.js /src.js\nCOPY --chown=node:node \\\n  scripts/ /opt/scripts/\nCOPY ["tool.cfg", "/etc/"]\nCOPY --from=base /etc/hosts /stage\n');
  writeFileSync(join(dir, 'scripts', 'setup.sh'), 'echo 1\n');
  writeFileSync(join(dir, 'tool.cfg'), 'a\n');
  writeFileSync(join(dir, 'src.js'), 'a\n');
  const key = () => imageKey(join(dir, '.devcontainer', 'devcontainer.json'), { build: { dockerfile: 'Dockerfile', context: '..' } }, dir);
  const before = key();
  writeFileSync(join(dir, 'src.js'), 'changed');
  assert.equal(key(), before);
  writeFileSync(join(dir, 'scripts', 'setup.sh'), 'echo 2\n');
  const copied = key();
  assert.notEqual(copied, before);
  writeFileSync(join(dir, 'tool.cfg'), 'b\n');
  assert.notEqual(key(), copied);
});

test('devcontainer: a COPY . . config gives two worktrees of one commit the same key, by what Docker sends: a file .dockerignore leaves out, the .git file and the brief do not change it, an included file does', () => {
  const worktree = (gitdir: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'devcontainer-'));
    for (const d of ['.devcontainer', '.cedarloom', 'node_modules/x', 'src/tmp']) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, '.devcontainer', 'Dockerfile'), 'FROM node:22\nCOPY . /app\n');
    writeFileSync(join(dir, '.dockerignore'), '# dependencies\nnode_modules\n*.log\n!keep.log\n**/tmp\n');
    writeFileSync(join(dir, '.git'), `gitdir: ${gitdir}\n`);
    writeFileSync(join(dir, '.cedarloom', 'brief.md'), gitdir);
    writeFileSync(join(dir, 'src', 'app.js'), 'a\n');
    return dir;
  };
  const key = (dir: string) => imageKey(join(dir, '.devcontainer', 'devcontainer.json'), { build: { dockerfile: 'Dockerfile', context: '..' } }, dir);
  const a = worktree('/clone/.git/worktrees/a'), b = worktree('/clone/.git/worktrees/b');
  assert.equal(key(a), key(b));
  for (const ignored of ['debug.log', 'node_modules/x/index.js', 'src/tmp/cache']) writeFileSync(join(a, ignored), 'changed');
  assert.equal(key(a), key(b));
  writeFileSync(join(a, 'keep.log'), 'changed');
  const kept = key(a);
  assert.notEqual(kept, key(b));
  writeFileSync(join(a, 'src', 'app.js'), 'changed');
  assert.notEqual(key(a), kept);
  // A source that names an ARG takes the whole context.
  writeFileSync(join(b, '.devcontainer', 'Dockerfile'), 'FROM node:22\nARG DIR=src\nCOPY $DIR /app\n');
  const arg = key(b);
  writeFileSync(join(b, 'other.txt'), 'new');
  assert.notEqual(key(b), arg);
});

test('devcontainer: composeBuildConfig preserves features, forwards Compose user, and strips Compose keys', () => {
  const out = composeBuildConfig({
    dockerComposeFile: 'compose.yml',
    service: 'app',
    runServices: ['app'],
    initializeCommand: 'echo hi',
    configFilePath: { fsPath: '/w/.devcontainer/devcontainer.json' },
    features: { './probe': { a: 1 }, 'ghcr.io/devcontainers/features/git:1': {} },
    overrideFeatureInstallOrder: ['./probe', 'ghcr.io/devcontainers/features/git:1'],
    postCreateCommand: 'npm ci',
  }, 'cedarloom-r/app/base:k', '1000');
  assert.deepEqual(out, {
    image: 'cedarloom-r/app/base:k',
    containerUser: '1000',
    features: { './probe': { a: 1 }, 'ghcr.io/devcontainers/features/git:1': {} },
    overrideFeatureInstallOrder: ['./probe', 'ghcr.io/devcontainers/features/git:1'],
    postCreateCommand: 'npm ci',
  });
  // An explicit containerUser wins over Compose user, and an empty Compose user is ignored.
  assert.equal(composeBuildConfig({ containerUser: 'node' }, 'img', 'dev')['containerUser'], 'node');
  assert.equal(composeBuildConfig({}, 'img', '')['containerUser'], undefined);
});

test('devcontainer: two worktrees of one Compose repository start from one built image per service that builds, on the engine\'s own builder, after the initializeCommand ran once, a service that inherits its build through extends among them; a changed build input builds a new set', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'devcontainer-compose-')));
  const bin = join(root, 'bin'), state = join(root, 'engine.json'), log = join(root, 'log'), race = join(root, 'race');
  mkdirSync(bin);
  writeFileSync(state, '[]');
  // The dev container CLI: read-configuration reads the workspace's config, build checks its single-container --config and adds its
  // --image-name to the engine, up logs its override and the builder its Compose builds run on.
  writeFileSync(join(bin, 'devcontainer'), `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const [cmd, ...rest] = process.argv.slice(2);
const at = (o) => { const i = rest.indexOf(o); return i < 0 ? undefined : rest[i + 1]; };
const file = at('--config') || (at('--workspace-folder') + '/.devcontainer/devcontainer.json');
if (cmd === 'read-configuration') console.log(JSON.stringify({ configuration: { ...JSON.parse(readFileSync(file, 'utf8')), configFilePath: { fsPath: file } } }));
if (cmd === 'build') {
  const cfg = JSON.parse(readFileSync(at('--config'), 'utf8'));
  const configs = rest.filter((a) => a === '--config').length;
  if (configs !== 1 || cfg.dockerComposeFile !== undefined) { console.error('expected single-container --config'); process.exit(1); }
  writeFileSync(${JSON.stringify(state)}, JSON.stringify([...JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8')), at('--image-name')]));
  appendFileSync(${JSON.stringify(log)}, JSON.stringify(['build', at('--image-name'), cfg.image]) + '\\n');
}
if (cmd === 'up') appendFileSync(${JSON.stringify(log)}, JSON.stringify(['up', JSON.parse(readFileSync(at('--override-config'), 'utf8')), process.env.BUILDX_BUILDER]) + '\\n');
`, { mode: 0o755 });
  // The engine: context show answers as Docker does, compose config prints the services as podman-compose does (failing on !reset so
  // compose.json is used, a named build context as written), compose build adds the images its last -f names (with the race file,
  // a cleanup removes the named image meanwhile), rmi untags an image, and run fails without its image.
  writeFileSync(join(bin, 'engine'), `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');
const args = process.argv.slice(2);
const images = JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8'));
const files = args.filter((a, i) => args[i - 1] === '-f');
if (args[0] === 'image') process.exitCode = images.includes(args[2]) ? 0 : 1;
else if (args[0] === 'rmi') writeFileSync(${JSON.stringify(state)}, JSON.stringify(images.filter((i) => i !== args[1])));
else if (args[0] === 'run') process.exitCode = images.includes(args.at(-3)) ? 0 : 125;
else if (args[0] === 'context') console.log('desktop-linux');
else if (args.includes('config')) {
  if (files.some((f) => readFileSync(f, 'utf8').includes('!reset'))) { console.error('unsupported tag !reset'); process.exit(1); }
  const ws = dirname(dirname(files[0]));
  // A required variable of the .env the config's initializeCommand writes.
  if (!existsSync(ws + '/.devcontainer/.env')) { console.error('required variable VERSION is missing a value'); process.exit(1); }
  // The app's build args come from the version file, as an extends file outside the config's folder would set them.
  const version = readFileSync(ws + '/version', 'utf8'), label = readFileSync(ws + '/label', 'utf8');
  // The file another service extends, on its own: its build resolved there.
  if (files[0].endsWith('base.yml')) console.log(['services:', '  base:', '    build:', '      context: ' + ws + '/basetool', ''].join('\\n'));
  // As podman-compose prints it, before it resolves extends: the inheriting service without the build it inherits.
  else console.log(['services:', '  app:', '    build:', '      args:', '      - VERSION=' + version, '      context: ' + ws, '      dockerfile: .devcontainer/Dockerfile', '  db:', '    image: postgres:16',
    '  tool:', '    build:', '      additional_contexts:', '      - assets=assets', '      - base=docker-image://alpine', '      context: ' + ws + '/tool', '      labels:', '        v: ' + label, '      dockerfile_inline: |', '        FROM alpine', '        COPY . /', '  worker:', '    build:', "      context: '" + ws + "/worker", "        tools'", '  heir:', '    extends:', '      file: .devcontainer/base.yml', '      service: base', ''].join('\\n'));
} else if (args.includes('build')) {
  const named = Object.values(JSON.parse(readFileSync(files.at(-1), 'utf8')).services).map((s) => s.image);
  const drop = existsSync(${JSON.stringify(race)}) ? readFileSync(${JSON.stringify(race)}, 'utf8').trim() : '';
  const next = [...images, ...named].filter((i) => !drop || !i.includes(drop));
  writeFileSync(${JSON.stringify(state)}, JSON.stringify(next));
  appendFileSync(${JSON.stringify(log)}, JSON.stringify(['compose build', ...named]) + '\\n');
}
`, { mode: 0o755 });
  const clone = join(root, 'clone');
  for (const d of ['.devcontainer', 'worker tools', 'tool', 'assets', 'basetool']) mkdirSync(join(clone, d), { recursive: true });
  const git = initRepo(clone);
  writeFileSync(join(clone, '.devcontainer', 'devcontainer.json'), JSON.stringify({ dockerComposeFile: 'compose.yml', service: 'app', features: { x: {} }, initializeCommand: 'echo VERSION=1 > .devcontainer/.env', postCreateCommand: 'npm ci', workspaceFolder: '/w' }));
  writeFileSync(join(clone, '.devcontainer', 'compose.yml'), 'services: {}\n');
  writeFileSync(join(clone, '.devcontainer', 'Dockerfile'), 'FROM node:22\nCOPY package.json /app/\n');
  // podman-compose builds a service that names no Dockerfile from its context's Containerfile before its Dockerfile.
  writeFileSync(join(clone, 'worker tools', 'Containerfile'), 'FROM alpine\nCOPY tool.sh /\n');
  writeFileSync(join(clone, 'worker tools', 'Dockerfile'), 'FROM alpine\n');
  writeFileSync(join(clone, 'worker tools', 'tool.sh'), 'echo 1\n');
  writeFileSync(join(clone, 'package.json'), '{}');
  writeFileSync(join(clone, 'version'), '1');
  writeFileSync(join(clone, 'label'), '1');
  writeFileSync(join(clone, '.devcontainer', 'base.yml'), 'services: {}\n');
  writeFileSync(join(clone, 'basetool', 'Dockerfile'), 'FROM alpine\nCOPY b.txt /\n');
  writeFileSync(join(clone, 'basetool', 'b.txt'), 'b');
  writeFileSync(join(clone, 'tool', 'a.txt'), 'a');
  writeFileSync(join(clone, 'assets', 'v.txt'), '1');
  git('add', '-A');
  git('commit', '-qm', 'compose');
  for (const w of ['a', 'b']) git('worktree', 'add', '-q', join(root, w));
  const up = (w: string) => {
    writeFileSync(log, '');
    const r = spawnSync(process.execPath, [SCRIPT, 'up', '--workspace-folder', join(root, w), '--docker-path', join(bin, 'engine')], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}` } });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  };
  // The images each service that builds starts from, by the Dockerfile, or inline Dockerfile, the override's Compose file names.
  const from = (config: { dockerComposeFile: string[] }) => {
    const { services }: { services: Record<string, { build: { dockerfile: string; dockerfile_inline?: string } }> } = JSON.parse(readFileSync(config.dockerComposeFile.at(-1) ?? '', 'utf8'));
    return Object.fromEntries(Object.entries(services).map(([s, { build }]) => [s, build.dockerfile_inline === undefined ? readFileSync(build.dockerfile, 'utf8') : `inline ${build.dockerfile_inline}`]));
  };

  const a = up('a');
  assert.equal(a.length, 3);
  const [[, appBase, tool, worker, heir], [, app, builtFrom]] = a;
  // In the clone's repository, as the cleanup names it from the clone: its folder name and the hash of its real path.
  assert.match(app, new RegExp(`^cedarloom-clone-${createHash('sha256').update(clone).digest('hex').slice(0, 8)}/app:[0-9a-f]{16}$`));
  const [appRepo, appKey] = app.split(':');
  assert.match(appBase, new RegExp(`^${appRepo}/base-[0-9a-f]{8}:${appKey}$`));
  assert.equal(builtFrom, appBase);
  assert.deepEqual(a.slice(0, 2), [['compose build', appBase, tool, worker, heir], ['build', app, appBase]]);
  assert.deepEqual([tool, worker, heir], [app.replace('/app:', '/tool:'), app.replace('/app:', '/worker:'), app.replace('/app:', '/heir:')]);
  // Temporary /base image is untagged after features finish.
  assert.ok(!JSON.parse(readFileSync(state, 'utf8')).includes(appBase));
  const [, configA, builder] = a[2];
  assert.equal(builder, 'desktop-linux');
  assert.deepEqual(from(configA), { app: `FROM ${app} AS cedarloom\n`, tool: `inline FROM ${tool} AS cedarloom\n`, worker: `FROM ${worker} AS cedarloom\n`, heir: `FROM ${heir} AS cedarloom\n` });
  assert.deepEqual(configA.dockerComposeFile.slice(0, -1), [join(root, 'a', '.devcontainer', 'compose.yml')]);
  assert.equal(configA.features, undefined);
  assert.equal(configA.postCreateCommand, undefined);
  // The script ran the initializeCommand before compose config, so devcontainer up does not run it again.
  assert.equal(configA.initializeCommand, undefined);

  const b = up('b');
  assert.equal(b.length, 1);
  assert.deepEqual(from(b[0][1]), from(configA));

  // A cleanup removes the app's image while the other services build: its base and features are built again before startup.
  writeFileSync(state, JSON.stringify([app]));
  writeFileSync(race, '/app:');
  const raced = up('b');
  rmSync(race);
  assert.equal(raced.length, 4);
  assert.deepEqual([raced[0][0], raced[0][1], raced[1][0], raced[2][0], raced[2][1], raced[3][0]], ['compose build', tool, 'compose build', 'build', app, 'up']);
  assert.match(raced[1][1], new RegExp(`^${appRepo}/base-[0-9a-f]{8}:${appKey}$`));
  assert.equal(raced[2][2], raced[1][1]);

  // A cleanup removes app/base while slow siblings finish in the same compose build: app/base is rebuilt before features run.
  writeFileSync(state, JSON.stringify([]));
  writeFileSync(race, '/app/base-');
  const racedBase = up('b');
  rmSync(race);
  assert.equal(racedBase.length, 4);
  assert.deepEqual([racedBase[0][0], racedBase[1][0], racedBase[2][0], racedBase[2][1], racedBase[3][0]], ['compose build', 'compose build', 'build', app, 'up']);
  assert.equal(racedBase[1][1], racedBase[0][1]);
  assert.equal(racedBase[2][2], racedBase[1][1]);

  // Each change builds a new set: a file the worker's Containerfile copies, in a folder whose name compose config wraps over two lines;
  // the app's build args; a file in the context of the tool's inline Dockerfile; a file in the tool's named build context; the tool's
  // build label, as compose config prints it interpolated; a file the build the heir inherits copies.
  const sets = new Set([app]);
  for (const [file, text] of [['worker tools/tool.sh', 'echo 2\n'], ['version', '2'], ['tool/a.txt', 'b'], ['assets/v.txt', '2'], ['label', '2'], ['basetool/b.txt', 'c']] as const) {
    writeFileSync(join(root, 'b', file), text);
    const changed = up('b');
    assert.equal(changed.length, 3, file);
    assert.ok(!sets.has(changed[1][1]), file);
    sets.add(changed[1][1]);
  }
});

test('devcontainer: Docker Compose with !reset drops service builds via compose.yml, rejects leftover build: null, builds in config folder with platform, and passes --config once', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'devcontainer-reset-')));
  const bin = join(root, 'bin'), state = join(root, 'engine.json'), log = join(root, 'log'), mode = join(root, 'mode');
  mkdirSync(bin);
  writeFileSync(state, '[]');
  writeFileSync(mode, 'reset');
  writeFileSync(join(bin, 'devcontainer'), `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const [cmd, ...rest] = process.argv.slice(2);
const at = (o) => { const i = rest.indexOf(o); return i < 0 ? undefined : rest[i + 1]; };
const file = at('--config') || (at('--workspace-folder') + '/.devcontainer/devcontainer.json');
if (cmd === 'read-configuration') console.log(JSON.stringify({ configuration: { ...JSON.parse(readFileSync(file, 'utf8')), configFilePath: { fsPath: file } } }));
if (cmd === 'build') {
  const cfgPath = at('--config');
  const configs = rest.filter((a) => a === '--config').length;
  const lock = join(dirname(cfgPath), 'devcontainer-lock.json');
  writeFileSync(${JSON.stringify(state)}, JSON.stringify([...JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8')), at('--image-name')]));
  appendFileSync(${JSON.stringify(log)}, JSON.stringify(['build', configs, dirname(cfgPath), existsSync(lock) ? readFileSync(lock, 'utf8') : null, at('--platform') ?? null, JSON.parse(readFileSync(cfgPath, 'utf8')), cfgPath]) + '\\n');
}
if (cmd === 'up') appendFileSync(${JSON.stringify(log)}, JSON.stringify(['up', JSON.parse(readFileSync(at('--override-config'), 'utf8')).dockerComposeFile.at(-1)]) + '\\n');
`, { mode: 0o755 });
  writeFileSync(join(bin, 'engine'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');
const args = process.argv.slice(2);
const images = JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8'));
const files = args.filter((a, i) => args[i - 1] === '-f');
if (args[0] === 'image') process.exitCode = images.includes(args[2]) ? 0 : 1;
else if (args[0] === 'rmi') writeFileSync(${JSON.stringify(state)}, JSON.stringify(images.filter((i) => i !== args[1])));
else if (args[0] === 'run') process.exitCode = images.includes(args.at(-3)) ? 0 : 125;
else if (args[0] === 'context') console.log('default');
else if (args.includes('version')) process.exitCode = 0;
else if (args.includes('config')) {
  const ws = dirname(dirname(files[0]));
  const hasReset = files.some((f) => readFileSync(f, 'utf8').includes('!reset'));
  const m = readFileSync(${JSON.stringify(mode)}, 'utf8').trim();
  if (hasReset && m === 'reset') console.log('services:\\n  app:\\n    image: shared-app\\n    pull_policy: never\\n');
  else if (hasReset && m === 'build-null') console.log('services:\\n  app:\\n    build: null\\n    image: shared-app\\n');
  else console.log('services:\\n  app:\\n    user: "1000"\\n    platform: linux/amd64\\n    build:\\n      context: ' + ws + '/.devcontainer\\n      dockerfile: Dockerfile\\n');
} else if (args.includes('build')) {
  const named = Object.values(JSON.parse(readFileSync(files.at(-1), 'utf8')).services).map((s) => s.image);
  writeFileSync(${JSON.stringify(state)}, JSON.stringify([...images, ...named]));
}
`, { mode: 0o755 });
  const ws = join(root, 'clone');
  mkdirSync(join(ws, '.devcontainer'), { recursive: true });
  initRepo(ws);
  const cfgFile = join(ws, '.devcontainer', 'devcontainer.json');
  writeFileSync(cfgFile, JSON.stringify({ dockerComposeFile: 'compose.yml', service: 'app', features: { './probe': {} }, workspaceFolder: '/w' }));
  writeFileSync(join(ws, '.devcontainer', 'devcontainer-lock.json'), '{"features":{}}');
  writeFileSync(join(ws, '.devcontainer', 'compose.yml'), 'services: {}\n');
  writeFileSync(join(ws, '.devcontainer', 'Dockerfile'), 'FROM alpine\n');
  const runUp = () => {
    writeFileSync(log, '');
    const r = spawnSync(process.execPath, [SCRIPT, 'up', '--workspace-folder', ws, '--config', cfgFile, '--docker-path', join(bin, 'engine')], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}` } });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  };

  const out = runUp();
  assert.equal(out.length, 2);
  const [[, configCount, buildDir, lockText, platform, buildCfg, cfgPath], [, overrideFile]] = out;
  assert.equal(configCount, 1);
  // Generated build config runs inside the original config folder so local feature dependencies and lockfiles resolve in place, and is removed afterward.
  assert.equal(buildDir, join(ws, '.devcontainer'));
  assert.equal(lockText, '{"features":{}}');
  assert.equal(platform, 'linux/amd64');
  assert.equal(buildCfg.containerUser, '1000');
  assert.throws(() => readFileSync(cfgPath));
  assert.equal(overrideFile.endsWith('compose.yml'), true);
  const yaml = readFileSync(overrideFile, 'utf8');
  assert.match(yaml, /build: !reset null/);
  assert.match(yaml, /pull_policy: never/);

  // Leftover `build: null` falls back to compose.json.
  writeFileSync(state, '[]');
  writeFileSync(mode, 'build-null');
  const fallback = runUp();
  assert.equal(fallback[1][1].endsWith('compose.json'), true);
});

test('devcontainer: an empty dockerComposeFile reads the workspace .env in every Compose call, as the dev container CLI does, also for a COMPOSE_FILE in a subfolder', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'devcontainer-env-')));
  const bin = join(root, 'bin'), state = join(root, 'engine.json'), log = join(root, 'log');
  mkdirSync(bin);
  writeFileSync(state, '[]');
  writeFileSync(log, '');
  // The dev container CLI: build adds its image, up logs the Compose files of its override and the COMPOSE_FILE it gets.
  writeFileSync(join(bin, 'devcontainer'), `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const [cmd, ...rest] = process.argv.slice(2);
const at = (o) => { const i = rest.indexOf(o); return i < 0 ? undefined : rest[i + 1]; };
const file = at('--workspace-folder') + '/.devcontainer/devcontainer.json';
if (cmd === 'read-configuration') console.log(JSON.stringify({ configuration: { ...JSON.parse(readFileSync(file, 'utf8')), configFilePath: { fsPath: file } } }));
if (cmd === 'build') writeFileSync(${JSON.stringify(state)}, JSON.stringify([...JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8')), at('--image-name')]));
if (cmd === 'up') appendFileSync(${JSON.stringify(log)}, JSON.stringify([JSON.parse(readFileSync(at('--override-config'), 'utf8')).dockerComposeFile, process.env.COMPOSE_FILE]));
`, { mode: 0o755 });
  // Compose: V lives only in the workspace .env, so config and build fail without it as --env-file.
  writeFileSync(join(bin, 'engine'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');
const args = process.argv.slice(2);
const images = JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8'));
const files = args.filter((a, i) => args[i - 1] === '-f');
const ws = files.length ? dirname(dirname(files[0])) : '';
if (args[0] === 'image') process.exitCode = images.includes(args[2]) ? 0 : 1;
else if (args[0] === 'context') process.exitCode = 1;
else if (args[0] === 'run' || args.includes('version')) process.exitCode = 0;
else if (args[args.indexOf('--env-file') + 1] !== ws + '/.env') { console.error('required variable V is missing a value'); process.exitCode = 1; }
else if (args.includes('config')) console.log(['services:', '  app:', '    build:', '      context: ' + ws + '/sub', '  tool:', '    build:', '      context: ' + ws + '/sub', ''].join('\\n'));
else if (args.includes('build')) writeFileSync(${JSON.stringify(state)}, JSON.stringify([...images, ...Object.values(JSON.parse(readFileSync(files.at(-1), 'utf8')).services).map((s) => s.image)]));
`, { mode: 0o755 });
  const ws = join(root, 'clone');
  mkdirSync(join(ws, '.devcontainer'), { recursive: true });
  mkdirSync(join(ws, 'sub'));
  initRepo(ws);
  writeFileSync(join(ws, '.devcontainer', 'devcontainer.json'), JSON.stringify({ dockerComposeFile: [], service: 'app', workspaceFolder: '/w' }));
  writeFileSync(join(ws, '.env'), 'COMPOSE_FILE=sub/compose.yml\nV=1\n');
  writeFileSync(join(ws, 'sub', 'compose.yml'), 'services: {}\n');
  writeFileSync(join(ws, 'sub', 'Dockerfile'), 'FROM alpine\n');
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}` };
  delete env['COMPOSE_FILE'];
  const r = spawnSync(process.execPath, [SCRIPT, 'up', '--workspace-folder', ws, '--docker-path', join(bin, 'engine')], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  // devcontainer up keeps the empty list, so it passes the .env itself, and finds the Compose files, the start file among them, in COMPOSE_FILE.
  const gitDir = realpathSync(join(ws, '.git'));
  assert.deepEqual(JSON.parse(readFileSync(log, 'utf8')), [[], [join(ws, 'sub', 'compose.yml'), join(gitDir, 'cedarloom-compose', 'compose.json')].join(delimiter)]);
});
