import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { skillEntry, sources, update } from './skills-doc.mjs';

const root = new URL('../../', import.meta.url).pathname;
const skill = (fields) => `---\n${fields.join('\n')}\n---\n\n# x\n`;

test('docs/skills.md matches its sources', () => {
  const page = readFileSync(join(root, 'docs/skills.md'), 'utf8');
  assert.equal(update(page, sources()), page);
});
test('every plugin skill has its row', () => {
  const page = readFileSync(join(root, 'docs/skills.md'), 'utf8');
  for (const s of sources()) assert.match(page, new RegExp(`^\\| \\[${s.name}\\]`, 'm'));
});
test('the when column comes from the field, else from the description after its first sentence', () => {
  const agent = skillEntry(skill(['name: a', 'description: "Does a. Use when b."', 'metadata:', '  writes: "c"']));
  assert.deepEqual([agent.purpose, agent.when, agent.writes], ['Does a.', 'Use when b.', 'c']);
  assert.match(agent.start, /^the agent/);
  const agentOnly = skillEntry(skill(['name: a', 'description: "Does a. Use when b."', 'user-invocable: false', 'metadata:', '  writes: "c"']), 'cl-workflow');
  assert.equal(agentOnly.start, 'the agent');
  const user = skillEntry(skill(['name: u', 'description: "Does u."', 'disable-model-invocation: true', 'metadata:', '  when: "On request."', '  writes: "x"']), 'cl-repo');
  assert.equal(user.when, 'On request.');
  assert.equal(user.start, 'you: `/cl-repo:u` (Codex `$cl-repo:u`)');
  const claudeOnly = skillEntry(skill(['name: u', 'description: "Does u."', 'disable-model-invocation: true', 'metadata:', '  when: "On request."', '  writes: "x"', '  codex: "false"']), 'cl-orchestration');
  assert.equal(claudeOnly.start, 'you: `/cl-orchestration:u`');
});
test('the start column reads a flag without its trailing blanks, and refuses any other spelling of true or false', () => {
  const entry = (flag) => skillEntry(skill(['name: u', 'description: "Does u."', flag, 'metadata:', '  when: "On request."', '  writes: "x"']), 'cl-repo');
  assert.equal(entry('disable-model-invocation: true ').start, 'you: `/cl-repo:u` (Codex `$cl-repo:u`)');
  assert.equal(entry('user-invocable: false\t').start, 'the agent');
  assert.throws(() => entry('disable-model-invocation: "true"'), /disable-model-invocation must be a bare true or false/);
  assert.throws(() => entry('user-invocable: False'), /user-invocable must be a bare true or false/);
});
test('the first sentence ends where the earlier /^(.*?\.)(?:\s+(.*))?$/ ended it', () => {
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
    assert.equal(readFileSync(schema, 'utf8'), readFileSync(join(root, 'plugins/cl-orchestration/skills/coordinate/cedarloom.schema.json'), 'utf8'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
test('a marked cl-skills copy is written from its source, and --check fails on a drifted copy or a relative link in the source', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'skills-doc-copy-')));
  try {
    for (const p of ['.github/scripts', 'plugins', 'docs/skills.md', 'site/static/schema/cedarloom.json']) cpSync(join(root, p), join(dir, p), { recursive: true });
    const script = join(dir, '.github/scripts/skills-doc.mjs');
    const run = (...args) => execFileSync(process.execPath, [script, ...args], { stdio: 'pipe', encoding: 'utf8' });
    const source = join(dir, 'plugins/cl-workflow/skills/workflow/copied.md');
    const copy = join(dir, 'plugins/cl-skills/skills/demo/copied.md');
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(join(dirname(copy), 'SKILL.md'), skill(['name: demo', 'description: "Does d."', 'disable-model-invocation: true', 'metadata:', '  when: "On request."', '  writes: "nothing"']));
    writeFileSync(source, '# Guide\n\nSee [the docs](https://example.com/docs) and [below](#steps), not `[x](a.md)`.\n\n```md\n[y](b.md)\n```\n');
    writeFileSync(copy, '<!-- copy of plugins/cl-workflow/skills/workflow/copied.md: stale -->\n');
    run();
    assert.equal(readFileSync(copy, 'utf8'), '<!-- copy of plugins/cl-workflow/skills/workflow/copied.md: edit the source, then run node .github/scripts/skills-doc.mjs -->\n# Guide\n\nSee [the docs](https://example.com/docs) and [below](#steps), not `[x](a.md)`.\n\n```md\n[y](b.md)\n```\n');
    run('--check');
    writeFileSync(copy, `${readFileSync(copy, 'utf8')}Drift.\n`);
    assert.throws(() => run('--check'), (e) => e.status === 1 && /plugins\/cl-skills\/skills\/demo\/copied\.md differs from plugins\/cl-workflow\/skills\/workflow\/copied\.md/.test(e.stdout));
    // In the copy, SKILL.md#verify would name the cl-skills skill's own SKILL.md, so the source may hold full URLs and anchors only.
    writeFileSync(source, '# Guide\n\nSee [verify](SKILL.md#verify).\n\nAn escaped \\` opens no code span: [z](c.md) `code`.\n\n[ref]: ./other.md\n');
    assert.throws(() => run('--check'), (e) => e.status === 1 && e.stdout.includes('plugins/cl-workflow/skills/workflow/copied.md has a copy in plugins/cl-skills/skills/demo/copied.md and holds relative links (SKILL.md#verify, c.md, ./other.md)'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('--check fails on a near-miss copy marker, and the script refuses a symbolic link under the cl-skills skills', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'skills-doc-marker-')));
  try {
    for (const p of ['.github/scripts', 'plugins', 'docs/skills.md', 'site/static/schema/cedarloom.json']) cpSync(join(root, p), join(dir, p), { recursive: true });
    const run = (...args) => execFileSync(process.execPath, [join(dir, '.github/scripts/skills-doc.mjs'), ...args], { stdio: 'pipe', encoding: 'utf8' });
    const source = join(dir, 'plugins/cl-workflow/skills/workflow/copied.md');
    const copy = join(dir, 'plugins/cl-skills/skills/demo/copied.md');
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(join(dirname(copy), 'SKILL.md'), skill(['name: demo', 'description: "Does d."', 'disable-model-invocation: true', 'metadata:', '  when: "On request."', '  writes: "nothing"']));
    writeFileSync(source, '# Guide\n');
    for (const head of ['<!-- copy of plugins/cl-workflow/skills/workflow/copied.md -->', '﻿<!-- copy of plugins/cl-workflow/skills/workflow/copied.md: edit the source, then run node .github/scripts/skills-doc.mjs -->']) {
      writeFileSync(copy, `${head}\n# Drifted\n`);
      assert.throws(() => run('--check'), (e) => e.status === 1 && /demo\/copied\.md differs/.test(e.stdout), head);
    }
    rmSync(copy);
    symlinkSync('../../../cl-workflow/skills/workflow/copied.md', copy);
    writeFileSync(source, '<!-- copy of plugins/cl-workflow/skills/workflow/copied.md: x -->\n# Guide\n');
    assert.throws(() => run(), (e) => e.status === 1 && /demo\/copied\.md is a symbolic link/.test(e.stderr));
    assert.equal(readFileSync(source, 'utf8'), '<!-- copy of plugins/cl-workflow/skills/workflow/copied.md: x -->\n# Guide\n');
    // With plugins/cl-skills a link to cl-workflow, the marked source reads as its own copy, and the write would prepend a second marker.
    rmSync(join(dir, 'plugins/cl-skills'), { recursive: true });
    symlinkSync('cl-workflow', join(dir, 'plugins/cl-skills'));
    assert.throws(() => run(), (e) => e.status === 1 && /plugins\/cl-skills\/skills or a folder above it is a symbolic link/.test(e.stderr));
    assert.equal(readFileSync(source, 'utf8'), '<!-- copy of plugins/cl-workflow/skills/workflow/copied.md: x -->\n# Guide\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
