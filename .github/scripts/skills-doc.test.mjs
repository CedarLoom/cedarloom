import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FEATURES } from '../../plugins/cedarloom/skills/workflow/config.mts';
import { featureErrors, skillEntry, sources, update } from './skills-doc.mjs';

const root = new URL('../../', import.meta.url).pathname;
const skill = (fields) => `---\n${fields.join('\n')}\n---\n\n# x\n`;

test('docs/skills.md matches its sources', () => {
  const page = readFileSync(join(root, 'docs/skills.md'), 'utf8');
  assert.equal(update(page, sources()), page);
});
test('the schema holds the features a project config may set, those that call no model, each with its default', () => {
  assert.deepEqual(featureErrors(JSON.parse(readFileSync(join(root, 'plugins/cedarloom/skills/workflow/cedarloom.schema.json'), 'utf8')), FEATURES), []);
  const features = { rules: { default: false }, guard: { default: true }, away: { default: true }, judge: { default: false } };
  assert.deepEqual(featureErrors({ properties: { features: { properties: features } } }, FEATURES), ['features.judge: not a feature a project config may set', 'features.rules: needs default true', 'features.scores: missing']);
});
test('every plugin skill has its row', () => {
  const page = readFileSync(join(root, 'docs/skills.md'), 'utf8');
  for (const s of sources()) assert.match(page, new RegExp(`^\\| \\[${s.name}\\]`, 'm'));
});
test('the when column comes from the field, else from the description after its first sentence', () => {
  const agent = skillEntry(skill(['name: a', 'description: "Does a. Use when b."', 'metadata:', '  writes: "c"']));
  assert.deepEqual([agent.purpose, agent.when, agent.writes], ['Does a.', 'Use when b.', 'c']);
  assert.match(agent.start, /^the agent/);
  const agentOnly = skillEntry(skill(['name: a', 'description: "Does a. Use when b."', 'user-invocable: false', 'metadata:', '  writes: "c"']), 'cedarloom');
  assert.equal(agentOnly.start, 'the agent');
  const user = skillEntry(skill(['name: u', 'description: "Does u."', 'disable-model-invocation: true', 'metadata:', '  when: "On request."', '  writes: "x"']), 'cedarloom');
  assert.equal(user.when, 'On request.');
  assert.equal(user.start, 'you: `/u` or `/cedarloom:u` (Codex `$cedarloom:u`, Antigravity `/u`, OpenCode `@cedarloom-u`)');
});
test('the first sentence ends where the earlier /^(.*?\\.)(?:\\s+(.*))?$/ ended it', () => {
  const FIRST = /^(.*?\.)(?:\s+(.*))?$/;
  for (const d of ['Does a. Use when b.', 'Does a.b. Use when c.', 'Does a.  Use when b.', 'v1.2 does a. When b.', 'Does a. When b. And c.']) {
    const [, purpose, rest] = FIRST.exec(d);
    const e = skillEntry(skill(['name: a', `description: "${d}"`, 'metadata:', '  writes: "c"']));
    assert.deepEqual([e.purpose, e.when], [purpose, rest], d);
  }
  // No second sentence: the earlier match had no rest, and without metadata.when the skill fails.
  for (const d of ['Does a.', 'Does a. ']) {
    assert.ok(!FIRST.exec(d)[2], d);
    assert.throws(() => skillEntry(skill(['name: a', `description: "${d}"`, 'metadata:', '  writes: "c"'])), /when/, d);
  }
  assert.throws(() => skillEntry(skill(['name: a', 'description: "No period"', 'metadata:', '  writes: "c"'])), /a sentence that ends with a period/);
});
test('a skill without writes or when fails', () => {
  assert.throws(() => skillEntry(skill(['name: a', 'description: "Does a. Use when b."'])), /writes/);
  assert.throws(() => skillEntry(skill(['name: a', 'description: "Does a."', 'metadata:', '  writes: "c"'])), /when/);
});
// Also started through a symlinked folder (the macOS temporary folder is one): the check must still run.
test('--check fails on a page that differs from its sources', () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'skills-doc-')));
  const dir = join(tmp, 'repo');
  try {
    for (const p of ['.github/scripts', 'plugins', 'docs/skills.md', 'site/static/schema/cedarloom.json']) cpSync(join(root, p), join(dir, p), { recursive: true });
    symlinkSync(dir, join(tmp, 'link'), 'dir');
    const page = join(dir, 'docs/skills.md');
    writeFileSync(page, readFileSync(page, 'utf8').replace('| Skill |', '| Skills |'));
    for (const via of [dir, join(tmp, 'link')]) {
      const script = join(via, '.github/scripts/skills-doc.mjs');
      assert.throws(() => execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' }), (e) => e.status === 1 && /differs/.test(e.stdout), via);
    }
    writeFileSync(page, readFileSync(join(root, 'docs/skills.md'), 'utf8'));
    execFileSync(process.execPath, [join(tmp, 'link/.github/scripts/skills-doc.mjs'), '--check']);
    // The site's schema copy is checked against the plugin's schema, and written from it.
    const schema = join(dir, 'site/static/schema/cedarloom.json');
    writeFileSync(schema, '{}\n');
    assert.throws(() => execFileSync(process.execPath, [join(dir, '.github/scripts/skills-doc.mjs'), '--check'], { stdio: 'pipe' }), (e) => e.status === 1 && /site\/static\/schema\/cedarloom\.json differs/.test(e.stdout));
    execFileSync(process.execPath, [join(dir, '.github/scripts/skills-doc.mjs')]);
    assert.equal(readFileSync(schema, 'utf8'), readFileSync(join(root, 'plugins/cedarloom/skills/workflow/cedarloom.schema.json'), 'utf8'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
