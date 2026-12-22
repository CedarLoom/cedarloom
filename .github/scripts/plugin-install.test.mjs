// Each plugin of the marketplace the release builds (pnpm build) installs alone into an empty Claude Code config and brings exactly
// its dependencies.
// Needs the `claude` binary: CI always has it, elsewhere the tests skip.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from './build.mjs';

const source = fileURLToPath(new URL('../..', import.meta.url));
const skillsPin = JSON.parse(readFileSync(join(source, 'plugins/cedarloom/skills-version.json'), 'utf8'));
const hasClaude = spawnSync('claude', ['--version'], { stdio: 'ignore' }).status === 0;
const skip = !hasClaude && !process.env.CI;
const root = mkdtempSync(join(tmpdir(), 'plugin-install-ref-'));
after(() => rmSync(root, { recursive: true, force: true }));
if (!skip) await build({ out: root });
// Only the build has a marketplace file; a skipped run names the expected plugins.
const marketplace = skip ? null : JSON.parse(readFileSync(join(root, '.claude-plugin/marketplace.json'), 'utf8'));

const EXPECTED = {
  cedarloom: [
    'cedarloom-skills@cedarloom-skills',
    'cedarloom@cedarloom',
  ],
};

for (const name of marketplace ? marketplace.plugins.map((p) => p.name) : Object.keys(EXPECTED)) {
  const installed = EXPECTED[name];
  test(`${name} installs alone into an empty config with its dependencies, all enabled`, { skip }, () => {
    assert.ok(installed, `no expected install set for ${name}`);
    const home = mkdtempSync(join(tmpdir(), 'plugin-install-'));
    const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), DISABLE_AUTOUPDATER: '1' };
    const claude = (...args) => {
      const out = spawnSync('claude', ['plugin', ...args], { cwd: home, env, encoding: 'utf8', timeout: 120_000 });
      assert.equal(out.status, 0, `claude plugin ${args.join(' ')}\n${out.stdout}${out.stderr}`);
      return out.stdout;
    };
    try {
      claude('marketplace', 'add', `${skillsPin.repo}#${skillsPin.bundle}--v${skillsPin.version}`);
      claude('marketplace', 'add', root);
      claude('install', `${name}@${marketplace.name}`);
      // The array starts on its own line; a notice a fresh config prints first stays out of the parse.
      const out = claude('list', '--json');
      // A plugin the calling session loads inline shows up too; only these marketplaces' plugins are under test.
      const list = JSON.parse(out.slice(out.search(/^\[/m))).filter(
        (p) => p.id.endsWith(`@${marketplace.name}`) || p.id.endsWith(`@${skillsPin.marketplace}`),
      );
      assert.deepEqual(list.map((p) => p.id).sort(), installed);
      for (const p of list) assert.equal(p.enabled, true, p.id);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
}
