import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const script = new URL('./docs-check.mjs', import.meta.url).pathname;
const USAGE = 'export const usageText = async () => `usage: cedarloom <command>\\n\\n  start | stop      start or stop\\n  merge on | off <r>\\n  --help | --version`;\n';
const clean = {
  'cli/src/commands.mts': USAGE,
  'docs/cli/start.md': '# cedarloom start\n\n## `cedarloom start`\n\nx\n',
  'docs/cli/stop.md': '# cedarloom stop\n\n## `cedarloom stop`\n\nx\n',
  'docs/cli/merge.md': '# cedarloom merge\n\n## `cedarloom merge on | off <r>`\n\nx\n',
  'README.md': 'See [the guide](docs/guide.md) and `cli/src/commands.mts`, not `owner/repo` or `.cedarloom/result.json`.\n',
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

test('a path is read without its line, fragment or closing punctuation', () => {
  assert.equal(check({ 'docs/guide.md': '# Guide\n\n`cli/src/commands.mts:3` `docs/cli/start.md#cedarloom-start` `cli/src/commands.mts:3-9.`\n' }).status, 0);
  const r = check({ 'docs/guide.md': '# Guide\n\n`cli/src/old.mts:3-9`\n`cli/old.md#x`\n' });
  assert.match(r.out, /docs\/guide\.md:3: `cli\/src\/old\.mts` /);
  assert.match(r.out, /docs\/guide\.md:4: `cli\/old\.md` /);
});

test('a skill file names its paths from the skill root', () => {
  const skill = { 'plugins/p/skills/s/SKILL.md': '# S\n', 'plugins/p/skills/s/scripts/run.mts': '', 'docs/guide.md': '# Guide\n\nSee [s](../plugins/p/skills/s/SKILL.md).\n' };
  assert.equal(check({ ...skill, 'plugins/p/skills/s/references/r.md': 'Run `scripts/run.mts`.\n' }).status, 0);
  assert.match(check({ ...skill, 'plugins/p/skills/s/references/r.md': 'Run `scripts/gone.mts`.\n' }).out, /references\/r\.md:1: .*scripts\/gone\.mts/);
});

test('a usage command without a heading in its page fails, naming the page', () => {
  const r = check({ 'cli/src/commands.mts': USAGE.replace('start | stop', 'start | stop | status') });
  assert.equal(r.status, 1);
  assert.match(r.out, /docs\/cli\/status\.md:1: .*cedarloom status/);
});

test('a page heading for a command the usage text lacks fails with its line', () => {
  const r = check({ 'docs/cli/stop.md': '# cedarloom stop\n\n## `cedarloom stop`\n\n## `cedarloom gone`\n' });
  assert.equal(r.status, 1);
  assert.match(r.out, /docs\/cli\/stop\.md:5: .*cedarloom gone/);
});

test('a heading option the usage text of its command lacks fails with its line', () => {
  const r = check({ 'docs/cli/stop.md': '# cedarloom stop\n\n## `cedarloom stop` and `cedarloom stop --all`\n' });
  assert.equal(r.status, 1);
  assert.match(r.out, /docs\/cli\/stop\.md:3: `cedarloom stop --all`/);
});

test('a command or option a flow template names and the usage text lacks fails with its line', () => {
  const flow = (text) => ({ 'plugins/p/flows/a.flow.json': JSON.stringify({ id: 'a', text }, null, 2) });
  assert.equal(check(flow('Where `cedarloom` is there, run `cedarloom merge on <r>`, then `cedarloom stop`.')).status, 0);
  const r = check(flow('Run `cedarloom propose <file>` and `cedarloom stop --all`.'));
  assert.equal(r.status, 1);
  assert.match(r.out, /a\.flow\.json:3: `cedarloom propose` /);
  assert.match(r.out, /a\.flow\.json:3: `cedarloom stop --all` /);
});

test('a docs page no other page links fails with its file and line', () => {
  const r = check({ 'docs/lost.md': '# Lost\n' });
  assert.equal(r.status, 1);
  assert.match(r.out, /docs\/lost\.md:1:/);
});

test('a GitHub link counts as a link to the page', () => {
  assert.equal(check({ 'README.md': 'See https://github.com/CedarLoom/cedarloom/blob/main/docs/guide.md.\n' }).status, 0);
});
