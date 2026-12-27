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

const flow = (text) => JSON.stringify({ id: 'a', text }, null, 2);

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

test('a clean tree passes: a path with a line, fragment or closing punctuation, one from its skill root, a command a flow template names, and a page a GitHub link names', () => {
  const r = check({
    'docs/guide.md': '# Guide\n\n`cli/src/commands.mts:3` `docs/cli/start.md#cedarloom-start` `cli/src/commands.mts:3-9.`\n\nSee [s](../plugins/p/skills/s/SKILL.md).\n',
    'README.md': 'See https://github.com/CedarLoom/cedarloom/blob/main/docs/guide.md.\n',
    'plugins/p/skills/s/SKILL.md': '# S\n', 'plugins/p/skills/s/scripts/run.mts': '', 'plugins/p/skills/s/references/r.md': 'Run `scripts/run.mts`.\n',
    'plugins/p/flows/a.flow.json': flow('Where `cedarloom` is there, run `cedarloom merge on <r>`, then `cedarloom stop`.'),
  });
  assert.equal(r.status, 0, r.out);
});

test('each stale path, command, option and unlinked page fails with its file and line', () => {
  const r = check({
    'cli/src/commands.mts': USAGE.replace('start | stop', 'start | stop | status'),
    'docs/guide.md': '# Guide\n\n`cli/src/old.mts:3-9`\n`cli/old.md#x`\n\nSee [s](../plugins/p/skills/s/SKILL.md).\n',
    '.github/check.mjs': '', 'docs/ci.md': 'See [the guide](guide.md) and `.github/old.mjs`.\n',
    'plugins/p/skills/s/SKILL.md': '# S\n', 'plugins/p/skills/s/scripts/run.mts': '', 'plugins/p/skills/s/references/r.md': 'Run `scripts/gone.mts`.\n',
    'docs/cli/stop.md': '# cedarloom stop\n\n## `cedarloom stop` and `cedarloom stop --all`\n\n## `cedarloom gone`\n',
    'docs/lost.md': '# Lost\n',
    'packages/providers/src/sandbox/srt.mts': "const SRT_VERSION = '0.0.84';\n", 'docs/cli/start.md': '# cedarloom start\n\n## `cedarloom start`\n\nsrt 0.0.84\n\n`srt --version` prints `0.0.83`\n\nSRT 0.0.84-rc.1 listens on 127.0.0.1\n',
    'plugins/p/flows/a.flow.json': flow('Run `cedarloom propose <file>` and `cedarloom stop --all`.'),
  });
  assert.equal(r.status, 1);
  for (const finding of [
    /docs\/guide\.md:3: `cli\/src\/old\.mts` /, /docs\/guide\.md:4: `cli\/old\.md` /, /docs\/ci\.md:1: .*\.github\/old\.mjs/, /references\/r\.md:1: .*scripts\/gone\.mts/,
    /docs\/cli\/status\.md:1: .*cedarloom status/, /docs\/cli\/stop\.md:5: .*cedarloom gone/, /docs\/cli\/stop\.md:3: `cedarloom stop --all`/, /docs\/lost\.md:1:/,
    /a\.flow\.json:3: `cedarloom propose` /, /a\.flow\.json:3: `cedarloom stop --all` /,
    /docs\/cli\/start\.md:7: names srt 0\.0\.83/, /docs\/cli\/start\.md:9: names srt 0\.0\.84-rc\.1,/,
  ]) assert.match(r.out, finding);
  assert.doesNotMatch(r.out, /names srt 127/);
});
