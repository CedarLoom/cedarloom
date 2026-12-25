import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { detectMode } from '../lib/detect.mts';
import { readyCheck } from '../lib/ready-check.mts';
import { answering, fakeCli } from './fake-cli.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_DIR = join(ROOT, 'skills/refine');
const REFINE_SCRIPT = join(SKILL_DIR, 'scripts/refine.mts');

const VALID_SPEC = [
  '**Goal:** Add a standalone ready-check validator and tracker adapter for single-ticket refinement.',
  '',
  '**Done when:**',
  '- Ready-check validates goal, checks, size and word count. Check: `node --test test/refine.test.mjs`',
  '- Skill manifests and lint checks pass. Check: `node .github/scripts/check.mjs`',
  '',
  '**Risk:** high (adds new plugin and updates host manifests)',
  '',
  '**Size:** M',
  '',
  '**Not in scope:** Multi-issue backlog passes.',
  '',
  '**Links:** Plan CedarLoom/cedarloom#1696.',
].join('\n');

function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runRefineCli(scriptPath, args, { cwd = ROOT, pathEnv = '' } = {}) {
  const env = { ...process.env, PATH: pathEnv };
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 30_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
}

test('refine.mts --help exits 0 and prints usage without cedarloom on PATH', () => {
  const r = runRefineCli(REFINE_SCRIPT, ['--help']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Usage: node refine\.mts ready-check/);
  assert.match(r.stdout, /node refine\.mts mode/);
});

test('readyCheck accepts valid S and M specs (inline and form headings)', () => {
  const res = readyCheck(VALID_SPEC);
  assert.equal(res.ok, true);
  assert.deepEqual(res.problems, []);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.size, 'M');
  assert.equal(res.doneCount, 2);
  assert.deepEqual(res.checks, ['node --test test/refine.test.mjs', 'node .github/scripts/check.mjs']);
  assert.deepEqual(res.risk, { level: 'high', raw: 'high (adds new plugin and updates host manifests)' });

  const formSpec = [
    '### Goal',
    'Fix nil check in parser.',
    '',
    '### Done when',
    '1. Empty input returns a clean error. Check: `node --test test/parser.test.mjs`',
    '',
    '### Risk',
    'medium (local parser fix)',
    '',
    '### Size',
    'S',
  ].join('\n');
  const formRes = readyCheck(formSpec);
  assert.equal(formRes.ok, true);
  assert.equal(formRes.size, 'S');
  assert.equal(formRes.risk?.level, 'medium');
  assert.equal(formRes.doneCount, 1);
});

test('readyCheck flags missing Check:, more than 6 Done when items, Size L split requirement, and missing Goal', () => {
  const missingCheck = [
    '**Goal:** Ship parser fix.',
    '**Done when:**',
    '- Parser handles empty input cleanly.',
    '**Risk:** medium (local)',
    '**Size:** S',
  ].join('\n');
  const r1 = readyCheck(missingCheck);
  assert.equal(r1.ok, false);
  assert.ok(r1.problems.some((p) => p.includes('done[0]: no Check:')));

  const tooMany = [
    '**Goal:** Ship seven deliverables at once.',
    '**Done when:**',
    '- Item 1. Check: `npm test`',
    '- Item 2. Check: `npm test`',
    '- Item 3. Check: `npm test`',
    '- Item 4. Check: `npm test`',
    '- Item 5. Check: `npm test`',
    '- Item 6. Check: `npm test`',
    '- Item 7. Check: `npm test`',
    '**Risk:** high (broad change)',
    '**Size:** M',
  ].join('\n');
  const r2 = readyCheck(tooMany);
  assert.equal(r2.ok, false);
  assert.ok(r2.problems.some((p) => p.includes('done: 7 items, not 1 to 6')));

  const six = tooMany.replace('- Item 7. Check: `npm test`\n', '');
  assert.equal(readyCheck(six).ok, true);

  const sizeL = VALID_SPEC.replace('**Size:** M', '**Size:** L');
  assert.equal(readyCheck(sizeL).ok, true);

  const item = (n) => `- Item ${n}. Check: \`npm test\``;
  const withItems = (count, size) =>
    ['**Goal:** Ship a change.', '**Done when:**', ...Array.from({ length: count }, (_, n) => item(n + 1)), '**Risk:** medium (local)', `**Size:** ${size}`].join('\n');
  assert.equal(readyCheck(withItems(8, 'L')).ok, true);
  assert.ok(readyCheck(withItems(8, 'M')).problems.includes('done: 8 items, not 1 to 6 (size L takes up to 8)'));
  assert.ok(readyCheck(withItems(9, 'L')).problems.includes('done: 9 items, not 1 to 8 (cut along independent deliverables or risk classes)'));

  const sizeLWithReason = VALID_SPEC.replace('**Size:** M', '**Size:** L (spans three subsystems)');
  assert.equal(readyCheck(sizeLWithReason).ok, false);

  const sizeXL = VALID_SPEC.replace('**Size:** M', '**Size:** XL');
  assert.equal(readyCheck(sizeXL).ok, false);

  const missingGoal = VALID_SPEC.replace(/\*\*Goal:\*\*[^\n]+/, '');
  const r4 = readyCheck(missingGoal);
  assert.equal(r4.ok, false);
  assert.ok(r4.problems.some((p) => p.includes('goal: missing Goal')));
});

test('each part of a split passes readyCheck by its own size, an L part included', () => {
  const part = (size, count) =>
    ['**Goal:** Ship one part.', '**Done when:**', ...Array.from({ length: count }, (_, n) => `- Item ${n + 1}. Check: \`npm test\``), '**Risk:** medium (local)', `**Size:** ${size}`].join('\n');
  for (const [size, count] of [['S', 2], ['L', 8]]) assert.equal(readyCheck(part(size, count)).ok, true, `${size} part`);
});

test('readyCheck enforces word cap, risk class values, hygiene rules and allowed ticket refs', () => {
  const overBudget = `${VALID_SPEC}\n\n${'word '.repeat(210)}`;
  const rBudget = readyCheck(overBudget);
  assert.equal(rBudget.ok, false);
  assert.ok(rBudget.problems.some((p) => /body: \d+ words, over 200/.test(p)));

  const badRisk = VALID_SPEC.replace('**Risk:** high (adds new plugin and updates host manifests)', '**Risk:** severe (non-standard)');
  const rRisk = readyCheck(badRisk);
  assert.equal(rRisk.ok, false);
  assert.ok(rRisk.problems.some((p) => p.includes('risk: severe')));

  const noRisk = VALID_SPEC.replace(/\*\*Risk:\*\*[^\n]+\n\n/, '');
  const rNoRisk = readyCheck(noRisk);
  assert.equal(rNoRisk.ok, true);
  assert.ok(rNoRisk.warnings.some((w) => w.includes('no Risk line')));

  const dirty = [
    '**Goal:** Fix #12 \u2014 should we change the API?',
    '<!-- template guidance',
    '**Done when:**',
    '- Works. Check: `npm test`',
    '**Risk:** medium',
    '**Size:** S',
    '**Starts after:** not-a-date',
  ].join('\n');
  const rDirty = readyCheck(dirty);
  assert.equal(rDirty.ok, false);
  assert.ok(rDirty.problems.some((p) => p.includes('open question')));
  assert.ok(rDirty.problems.some((p) => p.includes('HTML comment')));
  assert.ok(rDirty.problems.some((p) => p.includes('em dash')));
  assert.ok(rDirty.problems.some((p) => p.includes('#12 names no repository')));
  assert.ok(rDirty.problems.some((p) => p.includes('starts after: not-a-date')));

  const multiTrackerLinks = [
    '**Goal:** Sync Azure AB#42 and GitLab group/sub/proj#9 with valid Starts after.',
    '**Done when:**',
    '- Passes check. Check: `node --test`',
    '**Risk:** medium',
    '**Size:** S',
    '**Starts after:** 2026-12-16T12:00Z, CedarLoom/cedarloom#8',
  ].join('\n');
  assert.equal(readyCheck(multiTrackerLinks).ok, true);
});

test('detectMode activates cedarloom mode with a mock cedarloom binary and falls back on error', () => {
  withTempDir('refine-mock-cl-', (binDir) => {
    fakeCli(binDir, 'cedarloom', answering({ version: '0.9.0', features: { issue: true, 'ready-check': true }, providers: { issues: 'github' } }));

    const active = detectMode({ pathEnv: binDir });
    assert.equal(active.mode, 'cedarloom');
    assert.equal(active.cedarloom?.version, '0.9.0');
    assert.deepEqual(active.cedarloom?.features, ['issue', 'ready-check']);

    fakeCli(binDir, 'cedarloom', 'process.exit(1);');
    const fallback = detectMode({ pathEnv: binDir });
    assert.equal(fallback.mode, 'standalone');
    assert.equal(fallback.cedarloom, null);
  });
});
