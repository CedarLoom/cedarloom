import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bundle, sameExports } from './plugin-bundle.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const put = (root, path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};

// A repository with one pinned dependency, fake@1.0.0, that bundles one dependency of its own, inner@2.0.0.
function fixture({ installed = '1.0.0', locked = '1.0.0', pinInner = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'plugin-bundle-'));
  put(root, 'package.json', JSON.stringify({ dependencies: { fake: 'catalog:' } }));
  put(root, 'node_modules/fake/package.json', JSON.stringify({ name: 'fake', version: installed, license: 'MIT' }));
  put(root, 'node_modules/fake/index.js', "const inner = require('inner'); exports.shout = (s) => inner.up(s); exports.name = 'fake';\n");
  put(root, 'node_modules/fake/LICENSE', 'fake license text\n');
  put(root, 'node_modules/inner/package.json', JSON.stringify({ name: 'inner', version: '2.0.0', license: 'ISC', main: 'main.js' }));
  put(root, 'node_modules/inner/main.js', 'exports.up = (s) => s.toUpperCase() + "!";\n');
  put(root, 'node_modules/inner/LICENSE.md', 'inner license text\n');
  put(root, 'pnpm-lock.yaml', `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      fake:
        specifier: 'catalog:'
        version: ${locked}
packages:
  fake@${locked}:
    resolution: {integrity: sha512-fakefake==}
${pinInner ? "  inner@2.0.0:\n    resolution: {integrity: sha512-innerinner==}\n" : ''}`);
  return root;
}

test('plugin bundle: a package and the package it bundles keep their license and take their integrity from the lockfile', async () => {
  const root = fixture();
  const out = join(root, 'out');
  try {
    const manifest = await bundle({ root, out });
    assert.deepEqual(manifest.packages, [
      { name: 'inner', version: '2.0.0', integrity: 'sha512-innerinner==', license: 'ISC', bundledIn: 'fake' },
      { name: 'fake', version: '1.0.0', integrity: 'sha512-fakefake==', license: 'MIT', bundledIn: 'fake' },
    ].sort((a, b) => (a.name < b.name ? -1 : 1)));
    assert.equal(readFileSync(join(out, 'fake/licenses/fake@1.0.0/LICENSE'), 'utf8'), 'fake license text\n');
    assert.equal(readFileSync(join(out, 'fake/licenses/inner@2.0.0/LICENSE.md'), 'utf8'), 'inner license text\n');
    assert.deepEqual(JSON.parse(readFileSync(join(out, 'bundle.json'), 'utf8')).packages, manifest.packages);
    const run = spawnSync(process.execPath, ['-e', `import('${join(out, 'fake/index.cjs')}').then((m) => console.log(m.shout('hi')))`], { encoding: 'utf8' });
    assert.equal(run.stdout.trim(), 'HI!');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('plugin bundle: an installed version that differs from the lockfile, and a bundled package the lockfile does not pin, stop the build', async () => {
  for (const [options, message] of [[{ installed: '1.0.1' }, /installed 1\.0\.1, lockfile 1\.0\.0/], [{ pinInner: false }, /inner@2\.0\.0, which pnpm-lock\.yaml does not pin/]]) {
    const root = fixture(options);
    try {
      await assert.rejects(bundle({ root, out: join(root, 'out') }), message);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('plugin bundle: each bundled dependency of the repository exports the names of its package, and yaml and the 2020 build of ajv load by name from a plugin folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'plugin-bundle-yaml-'));
  try {
    await bundle({ root: repo, out: join(dir, 'plugin/node_modules') });
    await sameExports({ root: repo, out: join(dir, 'plugin/node_modules') });
    writeFileSync(join(dir, 'plugin/read.mts'), "import { parse } from 'yaml';\nconsole.log(JSON.stringify(parse('a: [1, 2]\\nb: x')));\n");
    const run = spawnSync(process.execPath, [join(dir, 'plugin/read.mts')], { encoding: 'utf8' });
    assert.equal(run.stdout.trim(), '{"a":[1,2],"b":"x"}', run.stderr);
    writeFileSync(join(dir, 'plugin/check.mts'), "import { createRequire } from 'node:module';\nconst Ajv2020 = createRequire(import.meta.url)('ajv/dist/2020.js').default;\nconst check = new Ajv2020({ strict: true, strictTuples: false }).compile({ type: 'array', prefixItems: [{ type: 'string' }], items: false });\nconsole.log(check(['a']), check([1]));\n");
    const ajv = spawnSync(process.execPath, [join(dir, 'plugin/check.mts')], { encoding: 'utf8' });
    assert.equal(ajv.stdout.trim(), 'true false', ajv.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
