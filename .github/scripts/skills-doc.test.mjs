import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FEATURES } from '../../packages/config/src/config.mts';
import { linkPackages } from '../../packages/shared/test/bundled.mts';
import { featureErrors, skillEntry, sources, update } from './skills-doc.mjs';

const root = new URL('../../', import.meta.url).pathname;
const skill = (fields) => `---\n${fields.join('\n')}\n---\n\n# x\n`;

test('docs/skills.md matches its sources', () => {
  const page = readFileSync(join(root, 'docs/skills.md'), 'utf8');
  assert.equal(update(page, sources()), page);
});
test('the schema holds the features a project config may set, those that call no model, each with its default', () => {
  assert.deepEqual(featureErrors(JSON.parse(readFileSync(join(root, 'packages/config/src/cedarloom.schema.json'), 'utf8')), FEATURES), []);
  const features = { rules: { default: false }, guard: { default: true }, away: { default: true }, judge: { default: false } };
  assert.deepEqual(featureErrors({ properties: { features: { properties: features } } }, FEATURES), ['features.judge: not a feature a project config may set', 'features.rules: needs default true', 'features.scores: missing']);
});
test('every plugin skill has its row', () => {
  const page = readFileSync(join(root, 'docs/skills.md'), 'utf8');
  for (const s of sources()) assert.match(page, new RegExp(`^\\| \\[${s.name}\\]`, 'm'));
});
test('the when column is the description after its first sentence', () => {
  const agent = skillEntry(skill(['name: a', 'description: "Does a. Use when b."', 'metadata:', '  writes: "c"']));
  assert.deepEqual([agent.purpose, agent.when, agent.writes], ['Does a.', 'Use when b.', 'c']);
  assert.match(agent.start, /^the agent/);
  const agentOnly = skillEntry(skill(['name: a', 'description: "Does a. Use when b."', 'user-invocable: false', 'metadata:', '  writes: "c"']), 'cedarloom');
  assert.equal(agentOnly.start, 'the agent');
  const user = skillEntry(skill(['name: u', 'description: "Does u. Use when asked."', 'disable-model-invocation: true', 'metadata:', '  writes: "x"']), 'cedarloom');
  assert.equal(user.when, 'Use when asked.');
  assert.equal(user.start, 'you: `/u` or `/cedarloom:u` (Codex `$cedarloom:u`, Antigravity `/u`, OpenCode `@cedarloom-u`, Copilot CLI `/u`)');
});
test('the when column starts at the "Use" sentence after what the skill does', () => {
  const entry = (d) => skillEntry(skill(['name: a', `description: "${d}"`, 'metadata:', '  writes: "c"']));
  for (const [d, purpose, when] of [
    ['Checks tools, e.g. linters. Use when asked.', 'Checks tools, e.g. linters.', 'Use when asked.'],
    ['Does a. Handles b. Use before c.', 'Does a. Handles b.', 'Use before c.'],
    ['Does a.  Use for b. Not c.', 'Does a.', 'Use for b. Not c.'],
    ['Does \\"a\\".\\u0020Use when b.', 'Does "a".', 'Use when b.'],
  ]) assert.deepEqual([entry(d).purpose, entry(d).when], [purpose, when], d);
  for (const d of ['Does a.', 'Use when asked. Does a.', 'Does a; Use for b.', 'No period']) assert.throws(() => entry(d), /Use when/, d);
});
test('a skill without writes fails', () => {
  assert.throws(() => skillEntry(skill(['name: a', 'description: "Does a. Use when b."'])), /writes/);
});
// Also started through a symlinked folder (the macOS temporary folder is one): the check must still run.
test('--check fails on a page that differs from its sources', () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'skills-doc-')));
  const dir = join(tmp, 'repo');
  try {
    for (const p of ['.github/scripts', 'plugins', 'packages', 'docs/skills.md', 'site/static/schema', 'app/packages/use-cases/src/fixtures/config-schema.json']) cpSync(join(root, p), join(dir, p), { recursive: true });
    linkPackages(dir);
    symlinkSync(dir, join(tmp, 'link'), 'dir');
    const page = join(dir, 'docs/skills.md');
    writeFileSync(page, readFileSync(page, 'utf8').replace('| Skill |', '| Skills |'));
    for (const via of [dir, join(tmp, 'link')]) {
      const script = join(via, '.github/scripts/skills-doc.mjs');
      assert.throws(() => execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' }), (e) => e.status === 1 && /differs/.test(e.stdout), via);
    }
    writeFileSync(page, readFileSync(join(root, 'docs/skills.md'), 'utf8'));
    execFileSync(process.execPath, [join(tmp, 'link/.github/scripts/skills-doc.mjs'), '--check']);
    // Each file of the config is checked against what it is made of, and written from it, also where the loader's validators are gone.
    const made = ['packages/config/src/validators.mts', 'packages/config/src/cedarloom.schema.json', 'site/static/schema/cedarloom.json', 'site/static/schema/flow-template.json', 'app/packages/use-cases/src/fixtures/config-schema.json'];
    const copies = made.slice(2);
    for (const file of copies) writeFileSync(join(dir, file), '{}\n');
    assert.throws(() => execFileSync(process.execPath, [join(dir, '.github/scripts/skills-doc.mjs'), '--check'], { stdio: 'pipe' }), (e) => e.status === 1 && copies.every((file) => String(e.stdout).includes(`${file} differs`)));
    rmSync(join(dir, made[0]));
    execFileSync(process.execPath, [join(dir, '.github/scripts/skills-doc.mjs')]);
    for (const file of made) assert.equal(readFileSync(join(dir, file), 'utf8'), readFileSync(join(root, file), 'utf8'), file);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
