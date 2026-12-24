import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardLoadsYaml, offences, scan } from './plugin-boundary.mjs';

const P = 'plugins/one';
const names = (path, text) => offences(`${P}/${path}`, text, P);

test('a path that climbs out of the plugin is found in a file of any kind', () => {
  assert.deepEqual(names('x/a.md', '[fixtures](../../../x/fixtures/y)'), ['import-outside']);
  assert.deepEqual(names('x/a.sh', 'node ../../../x/cli.mjs'), ['import-outside']);
  assert.deepEqual(names('a.json', '{"command": "node ${CLAUDE_PLUGIN_ROOT}/../x/hook.mjs"}'), ['import-outside']);
  assert.deepEqual(names('x/a.mjs', "const cli = resolve(here, '../../../x/cli.mjs');"), ['import-outside']);
  assert.deepEqual(names('x/a.mjs', 'const m = await import(`../../../${name}.mjs`);'), ['import-outside']);
  assert.deepEqual(names('a.md', '[guide](docs/../../two/guide.md)'), ['import-outside']);
  assert.deepEqual(names('a.md', '[guide](docs/a/../b/guide.md)'), []);
  assert.deepEqual(names('x/a.mjs', "const p = resolve(here, '..', '..', 'two', 'hooks', 'git-program.mjs');\nawait import(p);"), ['import-outside']);
  assert.deepEqual(names('x/a.mjs', 'const p = join(dirname(fileURLToPath(import.meta.url)), "..", "../two");'), ['import-outside']);
  assert.deepEqual(names('x/a.mjs', "const p = join(here, '..' /* up */, '..', 'two', 'b.mjs');"), ['import-outside']);
  assert.deepEqual(names('x/y/a.mjs', "const p = join(here, '..', '..', 'lib', 'b.mjs'); const parts = segments.join('/');"), []);
  assert.deepEqual(names('x/y/a.md', 'See [the library](../../library/README.md) and ${CLAUDE_PLUGIN_ROOT}/hooks/a.mjs.'), []);
});

test('imports must stay inside the plugin or name a Node built-in or the Claude Code module', () => {
  assert.deepEqual(names('x/a.mjs', "import { x } from '../../../shared/y.mjs';"), ['import-outside']);
  assert.deepEqual(names('x/a.mjs', "const m = await import('../../../../lib/y.mjs');"), ['import-outside']);
  assert.deepEqual(names('x/a.cjs', "const m = require('left-pad');"), ['import-outside']);
  assert.deepEqual(names('x/a.mjs', "const u = new URL('../../../../x.json', import.meta.url);"), ['import-outside']);
  assert.deepEqual(names('x/a.mjs', "import { x } from '../../../two/y.mjs';"), ['import-outside']);
  assert.deepEqual(
    names('x/a.ts', "import { a } from './b.mjs';\nimport { c } from '../types';\nimport fs from 'node:fs';\nimport type { R } from 'claude-code';\nimport { t } from 'claude-code/testing';\nconst u = new URL('../b.json', import.meta.url);"),
    [],
  );
  assert.deepEqual(names('x/a.mjs', 'console.log("copy from \'cache\' failed"); // see from \'x\''), []);
  assert.deepEqual(names('x/a.mjs', "export {\n  x,\n} from 'left-pad';"), ['import-outside']);
  assert.deepEqual(names('view.jsx', "import x from 'left-pad';"), ['import-outside']);
  assert.deepEqual(names('a.mjs', "import fs from 'node:fs'; import x from 'left-pad';"), ['import-outside']);
  assert.deepEqual(names('a.mjs', 'const message = "import \'cache\' failed"; // require(\'x\')\n/* import \'y\' */ const t = `import \'z\'`;'), []);
  assert.deepEqual(names('a.mjs', "const m = await import(/* chunk */ 'left-pad');"), ['import-outside']);
  assert.deepEqual(names('a.mjs', "import { x }\n  from\n  'left-pad';"), ['import-outside']);
  assert.deepEqual(names('a.mjs', "const m = await import(\n  'left-pad'\n);"), ['import-outside']);
  assert.deepEqual(names('a.cjs', "const m = require(\n  'left-pad'\n);"), ['import-outside']);
  assert.deepEqual(names('a.mjs', "const load = createRequire(import.meta.url);\nconst m = load('left-pad');"), ['import-outside']);
  assert.deepEqual(names('a.mjs', "const m = module.createRequire(import.meta.url)('left-pad');"), ['import-outside']);
  assert.deepEqual(names('a.mjs', "const m = createRequire(new URL(import.meta.url))('left-pad');"), ['import-outside']);
  assert.deepEqual(names('x/a.mjs', "const load = createRequire(import.meta.url);\nconst data = load('../b.json'); const fs = load('node:fs');"), []);
});

test('a package the release bundles may be imported, any other may not', () => {
  assert.deepEqual(names('x/a.mts', "import { parseDocument } from 'yaml';\nimport { x } from 'yaml/util';"), []);
  assert.deepEqual(names('x/a.mts', "import x from 'yaml-like';"), ['import-outside']);
  const extension = (text) => offences('extensions/one/lib/a.mts', text, 'extensions/one');
  assert.deepEqual(extension("import { parse } from 'yaml';"), ['import-outside']);
  assert.deepEqual(extension("import fs from 'node:fs';\nimport { b } from './b.mts';"), []);
});

test('Orca is found outside the orchestration parts of a plugin, and passes in them', () => {
  const orca = (path, text) => offences(path, text, path.split('/').slice(0, 2).join('/'));
  assert.deepEqual(orca('plugins/cedarloom/skills/a/SKILL.md', 'Run `orca task-create --spec-file spec.md`.'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/hooks/a.mjs', 'const handle = process.env.ORCA_TERMINAL_HANDLE;'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/hooks/a.mjs', 'const client = new OrcaClient();'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/hooks/a.mjs', 'const handle = process.env.CEDARLOOM_ORCA_HANDLE;'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/hooks/a.mjs', 'if (isOrcaWorker()) return;'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/hooks/a.mjs', 'const useOrca = true;'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/hooks/a.mjs', 'const in_orca = true;'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/hooks/a.mjs', 'const client = new IOrcaClient();'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/hooks/a.mjs', 'const client = new HTTPOrcaClient();'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/orca.yaml', 'name: x'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/skills/orca/SKILL.md', 'Runs a task.'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/instructions/global.md', 'Runs in Orca.'), ['orca-only-orchestration']);
  assert.deepEqual(orca('plugins/cedarloom/skills/assistant/SKILL.md', 'Orca opens a terminal.'), []);
  assert.deepEqual(orca('packages/watcher/src/watch.mts', 'const orca = 1;'), []);
  assert.deepEqual(orca('plugins/cedarloom/instructions/worker.md', 'Runs in Orca.'), []);
  assert.deepEqual(orca('plugins/cedarloom/hooks/a.mjs', 'const trip = majorca_trip; // Majorca'), []);
  assert.deepEqual(names('a.md', 'Runs in Orca.'), ['orca-only-orchestration']);
  assert.deepEqual(orca('packages/session-orca/src/orca.mts', 'const cli = process.env.ORCA_CLI_COMMAND;'), []);
  // The name table and the detection of a session Orca started may name it, no other session file.
  assert.deepEqual(orca('packages/providers/src/session/run.mts', 'const PACKAGED = { orca: 1 };'), []);
  assert.deepEqual(orca('packages/providers/src/session/dispatched.mts', 'const handle = env.ORCA_TERMINAL_HANDLE;'), []);
  assert.deepEqual(orca('packages/providers/src/session/registry.mts', "import '@cedarloom/session-orca/orca';"), ['orca-only-orchestration']);
  assert.deepEqual(orca('packages/hosts/src/agent/codex.mts', '// Orca starts Codex.'), []);
  assert.deepEqual(orca('packages/session-orca/test/fake-orca.mts', 'const cli = process.env.ORCA_CLI_COMMAND;'), []);
});

test('scan reads tracked files of every folder under plugins, UTF-16 text included, skips images and each plugin\'s changelog, and checks matcher prefixes against the plugin name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-boundary-'));
  try {
    for (const folder of ['plugins/one/skills', 'plugins/two/docs', 'plugins/two/hooks', 'plugins/two/.claude-plugin']) mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, 'plugins/two/.claude-plugin/plugin.json'), '{"name": "two"}');
    writeFileSync(join(dir, 'plugins/two/hooks/own.json'), '{"hooks": {"UserPromptSubmit": [{"matcher": "^two:(ask)$"}]}}');
    writeFileSync(join(dir, 'plugins/two/hooks/copied.json'), '{"hooks": {"UserPromptSubmit": [{"matcher": "startup"}, {"matcher": "^one:(ask)$"}]}}');
    writeFileSync(join(dir, 'plugins/one/skills/a.md'), 'See [two](../../two/b.mjs).');
    writeFileSync(join(dir, 'plugins/two/b.mjs'), "import x from '../one/c.mjs';");
    writeFileSync(join(dir, 'plugins/two/CHANGELOG.md'), '[one](../one/c.mjs)');
    writeFileSync(join(dir, 'plugins/two/docs/CHANGELOG.md'), '[one](../../one/c.mjs)');
    writeFileSync(join(dir, 'plugins/two/notes.txt'), Buffer.from('\ufeff[one](../one/c.mjs)', 'utf16le'));
    writeFileSync(join(dir, 'plugins/two/logo.png'), Buffer.from([0, 46, 46, 47, 111, 110, 101, 47, 99]));
    writeFileSync(join(dir, 'plugins/two/orca.png'), Buffer.from([0, 1, 2]));
    writeFileSync(join(dir, 'README.md'), '[one](../one/c.mjs)');
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['add', '.'], { cwd: dir });
    assert.deepEqual(scan(dir), {
      'plugins/one/skills/a.md': ['import-outside'],
      'plugins/two/b.mjs': ['import-outside'],
      'plugins/two/docs/CHANGELOG.md': ['import-outside'],
      'plugins/two/hooks/copied.json': ['matcher-prefix'],
      'plugins/two/notes.txt': ['import-outside'],
      'plugins/two/orca.png': ['orca-only-orchestration'],
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the guard may load the yaml package on use, not as it starts', () => {
  const root = mkdtempSync(join(tmpdir(), 'boundary-'));
  const file = (path, text) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };
  try {
    file('plugins/cedarloom/hooks/guard/guard.mts', "import type { T } from '@cedarloom/a/two';\ntype Yaml = typeof import('yaml');\ntry {\n  const { a } = await import('@cedarloom/a/one');\n} catch {}\n");
    file('packages/a/package.json', '{ "exports": { "./one": "./src/one.mts", "./two": "./src/two.mts" } }');
    file('packages/a/src/one.mts', "import type { T } from './two.mts';\nconst two = () => import('./two.mts');\nconst load = createRequire(import.meta.url);\nconst three = () => load('./two.mts');\n");
    file('packages/a/src/two.mts', "import {\n  parse,\n} from 'yaml';\n");
    assert.equal(guardLoadsYaml(root), null);
    for (const loads of ["export { x } from './two.mts';\n", "const { x } = await import('./two.mts');\n"]) {
      file('packages/a/src/one.mts', loads);
      assert.deepEqual(guardLoadsYaml(root), ['plugins/cedarloom/hooks/guard/guard.mts', 'packages/a/src/one.mts', 'packages/a/src/two.mts']);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
