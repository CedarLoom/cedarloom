import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const script = new URL('./docs-check.mjs', import.meta.url).pathname;
const USAGE = 'export const USAGE = `usage: cedarloom <command>\\n\\n  start | stop      start or stop\\n  merge on | off <r>\\n  --help | --version`;\n';
const README = '# cedarloom\n\n| Command | What it does |\n|---|---|\n| `cedarloom start` | x |\n| `cedarloom stop` | x |\n| `cedarloom merge on \\| off <r>` | x |\n';
const clean = {
  'cli/src/cedarloom.mts': USAGE,
  'cli/README.md': README,
  'README.md': 'See [the guide](docs/guide.md) and `cli/src/cedarloom.mts`, not `owner/repo` or `.cedarloom/result.json`.\n',
  'docs/guide.md': '# Guide\n\n```sh\nnode tools/gone.mjs\n```\n',
};

// Runs the check in a fresh git repository holding the files, with `changes` over the clean set (null removes a file).
function check(changes = {}) {
  const root = mkdtempSync(join(tmpdir(), 'docs-check-'));
  try {
    for (const [file, text] of Object.entries({ ...clean, ...changes })) {
      if (text === null) continue;
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '.'], { cwd: root });
    const r = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
    return { status: r.status, out: r.stdout + r.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a clean tree passes', () => assert.equal(check().status, 0));

test('a backticked repository path that names no tracked file fails with its file and line', () => {
  const r = check({ 'docs/guide.md': '# Guide\n\nRun `cli/src/old.mts`.\n', '.github/check.mjs': '', 'docs/ci.md': 'See [the guide](guide.md) and `.github/old.mjs`.\n' });
  assert.equal(r.status, 1);
  assert.match(r.out, /docs\/guide\.md:3: .*cli\/src\/old\.mts/);
  assert.match(r.out, /docs\/ci\.md:1: .*\.github\/old\.mjs/);
});

test('a usage command the README does not list fails with the table line', () => {
  const r = check({ 'cli/src/cedarloom.mts': USAGE.replace('start | stop', 'start | stop | status') });
  assert.equal(r.status, 1);
  assert.match(r.out, /cli\/README\.md:3: .*cedarloom status/);
});

test('a README row for a command the usage text lacks fails with its line', () => {
  const r = check({ 'cli/README.md': `${README}| \`cedarloom gone\` | x |\n` });
  assert.equal(r.status, 1);
  assert.match(r.out, /cli\/README\.md:8: .*cedarloom gone/);
});

test('a docs page no other page links fails with its file and line', () => {
  const r = check({ 'docs/lost.md': '# Lost\n' });
  assert.equal(r.status, 1);
  assert.match(r.out, /docs\/lost\.md:1:/);
});

test('a GitHub link counts as a link to the page', () => {
  assert.equal(check({ 'README.md': 'See https://github.com/CedarLoom/cedarloom/blob/main/docs/guide.md.\n' }).status, 0);
});
