import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';

const template = readFileSync(new URL('../skills/setup/assets/npm-publish.yml', import.meta.url), 'utf8');

// The template as references/release.md says to fill it for one package manager.
function jobsFor(manager: 'npm' | 'pnpm') {
  const other = manager === 'npm' ? 'pnpm' : 'npm';
  const lines = template.split('\n').filter((line) => !line.includes(`# (${other} only)`));
  return parse(lines.join('\n').replace('<build command>', 'mkdir dist && echo built > dist/index.js').replace('<package name>', '@o/p')).jobs;
}
const uses = (job: any): string[] => job.steps.flatMap((step: any) => (step.uses ? [step.uses.split('@')[0]] : []));

test('setup npm publish: only the job that builds and checks out nothing may publish', () => {
  for (const manager of ['npm', 'pnpm'] as const) {
    const { pack, publish, ...others } = jobsFor(manager);
    assert.deepEqual(others, {});
    assert.deepEqual([pack.needs, pack.if], ['release', "${{ needs.release.outputs.tag != '' }}"]);
    assert.deepEqual(pack.permissions, { contents: 'read' });
    assert.equal(pack.steps[0].with.ref, 'refs/tags/${{ needs.release.outputs.tag }}');
    assert.equal(pack.steps[0].with['persist-credentials'], false);
    assert.deepEqual(uses(pack), ['actions/checkout', ...(manager === 'pnpm' ? ['pnpm/action-setup'] : []), 'actions/setup-node', 'actions/upload-artifact']);

    // The tarball the job pack uploads is the one the job publish reads.
    const upload = pack.steps.at(-1);
    assert.deepEqual([upload.id, upload.with.path], ['upload', '${{ runner.temp }}/package/*.tgz']);
    assert.deepEqual(pack.outputs, { artifact: '${{ steps.upload.outputs.artifact-id }}' });
    assert.deepEqual(publish.steps[1].with, { 'artifact-ids': '${{ needs.pack.outputs.artifact }}', path: '${{ runner.temp }}/package' });

    assert.deepEqual(publish.needs, ['release', 'pack']);
    assert.deepEqual(publish.permissions, { 'id-token': 'write' });
    assert.equal(publish.environment, 'npm');
    assert.deepEqual(uses(publish), ['actions/setup-node', 'actions/download-artifact']);
    // One script, and no stored token beside it.
    assert.deepEqual(publish.steps.filter((step: any) => step.run).map((step: any) => step.env), [{ NAME: '@o/p', TAG: '${{ needs.release.outputs.tag }}' }]);
    assert.doesNotMatch(template, /secrets\./);
    for (const step of [...pack.steps, ...publish.steps]) {
      if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/);
      if (step.uses?.startsWith('actions/setup-node@')) assert.equal(step.with['package-manager-cache'], false);
    }
  }
});

const run = (script: string, cwd: string, env: Record<string, string>) => spawnSync('bash', ['-e', '-c', script], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });

const LOCKS = {
  npm: { 'package-lock.json': '{"name":"fixture","version":"1.2.3","lockfileVersion":3,"requires":true,"packages":{"":{"name":"fixture","version":"1.2.3","hasInstallScript":true}}}' },
  pnpm: { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n" },
};
const FIXTURES: [string, 'npm' | 'pnpm', Record<string, string>][] = [
  ['npm', 'npm', LOCKS.npm],
  ['pnpm', 'pnpm', LOCKS.pnpm],
  ['pnpm with a pnpm-workspace.yaml of settings only', 'pnpm', { ...LOCKS.pnpm, 'pnpm-workspace.yaml': 'savePrefix: ""\n' }],
];
for (const [name, manager, files] of FIXTURES) {
  test(`setup npm publish: packs the built root package without install scripts, ${name}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'npm-pack-'));
    const repo = join(dir, 'repo');
    mkdirSync(repo);
    writeFileSync(join(repo, 'package.json'), '{"name":"fixture","version":"1.2.3","files":["dist"],"scripts":{"postinstall":"touch installed"}}');
    for (const [file, text] of Object.entries(files)) writeFileSync(join(repo, file), text);
    for (const step of jobsFor(manager).pack.steps) {
      if (!step.run) continue;
      const out = run(step.run, repo, { RUNNER_TEMP: dir });
      assert.equal(out.status, 0, out.stdout + out.stderr);
    }
    assert.deepEqual(readdirSync(join(dir, 'package')), ['fixture-1.2.3.tgz']);
    const packed = run('tar -tzf package/fixture-1.2.3.tgz', dir, {}).stdout.trim().split('\n').sort();
    assert.deepEqual(packed, ['package/dist/index.js', 'package/package.json']);
    assert.equal(existsSync(join(repo, 'installed')), false);
  });
}

// Runs the publish step on a tarball of these manifests with a stand-in npm: `npm view` prints the answer and exits with the status,
// `npm root` is the real one, whose tarball reader the step uses, and every other call lands in `calls`.
const PACKAGE = { 'package/package.json': { name: '@o/p', version: '1.2.3', publishConfig: { access: 'public' } } };
function publish(answer: string, { status = 0, tag = 'p-v1.2.3', manifests = PACKAGE as Record<string, object> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'npm-publish-'));
  for (const folder of ['bin', 'package']) mkdirSync(join(dir, folder));
  for (const [file, manifest] of Object.entries(manifests)) {
    mkdirSync(join(dir, 'src', file, '..'), { recursive: true });
    writeFileSync(join(dir, 'src', file), JSON.stringify(manifest));
  }
  assert.equal(run(`tar -czf package/o-p-1.2.3.tgz -C src ${Object.keys(manifests).join(' ')}`, dir, {}).status, 0);
  writeFileSync(join(dir, 'answer'), answer);
  writeFileSync(join(dir, 'calls'), '');
  writeFileSync(join(dir, 'bin/npm'), `#!/bin/sh
case "$1" in
  view) echo "$2" >> "$RUNNER_TEMP/viewed"; cat "$RUNNER_TEMP/answer"; exit ${status} ;;
  root) PATH="$REAL_PATH" exec npm "$@" ;;
esac
echo "$@" >> "$RUNNER_TEMP/calls"
`, { mode: 0o755 });
  const step = jobsFor('npm').publish.steps.find((s: any) => s.run);
  const out = run(step.run, dir, { ...step.env, RUNNER_TEMP: dir, TAG: tag, REAL_PATH: process.env['PATH']!, PATH: `${join(dir, 'bin')}${delimiter}${process.env['PATH']}` });
  return { status: out.status, stdout: out.stdout, viewed: existsSync(join(dir, 'viewed')), calls: readFileSync(join(dir, 'calls'), 'utf8').replaceAll(dir, '<temp>') };
}
const PUBLISHED = 'publish <temp>/package/o-p-1.2.3.tgz --registry https://registry.npmjs.org/ --provenance --access public --ignore-scripts\n';

test('setup npm publish: publishes a version npm does not list yet', () => {
  assert.deepEqual(publish('["0.0.0-stage","11.2.3"]'), { status: 0, stdout: '', viewed: true, calls: PUBLISHED });
  // npm may print a single version as a string instead of a list.
  assert.deepEqual(publish('"0.0.0-stage"'), { status: 0, stdout: '', viewed: true, calls: PUBLISHED });
});

test('setup npm publish: skips a version on npm, so a rerun continues', () => {
  for (const answer of ['["1.2.2","1.2.3"]', '"1.2.3"']) {
    const { status, calls } = publish(answer);
    assert.deepEqual({ status, calls }, { status: 0, calls: '' });
  }
});

test('setup npm publish: a missing package, a registry error and a tag of another version fail and publish nothing', () => {
  const missing = publish('{"error":{"code":"E404","summary":"Not Found"}}', { status: 1 });
  assert.deepEqual([missing.status, missing.calls], [1, '']);
  assert.match(missing.stdout, /^::error::@o\/p is not on npm yet/);
  for (const answer of ['{"error":{"code":"ECONNREFUSED"}}', '', 'Bad Gateway']) {
    const failed = publish(answer, { status: 1 });
    assert.deepEqual([failed.status, failed.calls], [1, ''], answer);
    assert.doesNotMatch(failed.stdout, /not on npm yet/);
  }
  for (const tag of ['p-v1.2.4', 'p-v11.2.3']) {
    const other = publish('[]', { tag });
    assert.deepEqual([other.status, other.calls], [1, ''], tag);
  }
});

// A dependency of the build can write any tarball. npm view would run the code of a git address given as the name, and npm publish would
// send the publish token through a proxy of publishConfig: both stop before npm is asked anything.
test('setup npm publish: a tarball of another name, with a publishConfig that redirects npm, or with a second manifest never reaches npm', () => {
  const own = PACKAGE['package/package.json'];
  const refused: Record<string, object>[] = [
    { 'package/package.json': { ...own, name: 'github:evil/repo#0123456789012345678901234567890123456789' } },
    { 'package/package.json': { ...own, publishConfig: { 'https-proxy': 'http://evil.example' } } },
    { 'package/package.json': { ...own, publishConfig: { '@o:registry': 'https://evil.example' } } },
    { ...PACKAGE, 'z/package.json': { ...own, publishConfig: { 'strict-ssl': false } } },
  ];
  for (const manifests of refused) {
    const { status, viewed, calls } = publish('[]', { manifests });
    assert.deepEqual({ status, viewed, calls }, { status: 1, viewed: false, calls: '' }, JSON.stringify(manifests));
  }
});
