import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { detectCedarLoom, findCedarLoom, hasFeature } from '../lib/detect.mts';
import { answering, fakeCli } from './fake-cli.mjs';


test('detectCedarLoom returns null quickly when cedarloom is not on PATH', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-detect-empty-'));
  try {
    const start = Date.now();
    assert.equal(findCedarLoom(dir), undefined);
    const caps = detectCedarLoom({ pathEnv: dir });
    const elapsed = Date.now() - start;
    assert.equal(caps, null);
    assert.equal(detectCedarLoom({ env: {} }), null);
    assert.equal(hasFeature(caps, 'workflow'), false);
    assert.ok(elapsed < 200, `missing binary check took ${elapsed}ms`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('detectCedarLoom parses valid cedarloom capabilities --json output', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-detect-ok-'));
  try {
    const bin = fakeCli(dir, 'cedarloom', answering({
      version: '0.42.0', contract: { major: 7, minor: 0 }, features: { workflow: true, measures: true, bench: false }, providers: { issues: 'github' }, skills: ['workflow', 'away'],
    }));
    assert.equal(findCedarLoom(dir), bin);
    const caps = detectCedarLoom({ pathEnv: dir, env: { PATH: dir } });
    assert.deepEqual(caps, {
      version: '0.42.0',
      contract: { major: 7, minor: 0 },
      features: ['workflow', 'measures'],
      providers: { issues: 'github' },
      skills: ['workflow', 'away'],
    });
    assert.equal(hasFeature(caps, 'measures'), true);
    assert.equal(hasFeature(caps, 'bench'), false, 'a switch that is off is no capability');
    assert.equal(hasFeature(caps, 'unknown'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('detectCedarLoom ignores a cedarloom without the execute permission', { skip: process.platform === 'win32' && 'Windows has no execute permission' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-detect-mode-'));
  try {
    chmodSync(fakeCli(dir, 'cedarloom', answering({ version: '0.1.0' })), 0o644);
    assert.equal(detectCedarLoom({ pathEnv: dir }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('detectCedarLoom stops waiting at its time limit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-detect-edge-'));
  try {
    fakeCli(dir, 'cedarloom', 'setTimeout(() => {}, 5000);');
    const start = Date.now();
    assert.equal(detectCedarLoom({ pathEnv: dir, timeoutMs: 100 }), null);
    assert.ok(Date.now() - start < 4000);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

// Runs the detector in a child process against a mock CLI with body, and returns what the child printed.
function detectInChild(body, reads = []) {
  const dir = mkdtempSync(join(tmpdir(), 'skills-detect-child-'));
  try {
    fakeCli(dir, 'cedarloom', body);
    const detect = pathToFileURL(join(import.meta.dirname, '..', 'lib', 'detect.mts')).href;
    const script = `const { detectCedarLoom } = await import(${JSON.stringify(detect)}); console.log(JSON.stringify(detectCedarLoom({ env: { PATH: ${JSON.stringify(dir)} }, reads: ${JSON.stringify(reads)} })));`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const refused = (reason) => `cedarloom capabilities --json: output refused (${reason}), running without CedarLoom\n`;

test('output that is no JSON object prints one stderr line and runs standalone', () => {
  const cases = [
    ['process.exit(1);', ''],
    ["process.stdout.write('{broken');", refused('not a JSON object')],
    [answering([]), refused('not a JSON object')],
  ];
  for (const [body, stderr] of cases) assert.deepEqual(detectInChild(body), { status: 0, stdout: 'null\n', stderr }, body);
});

// `cedarloom capabilities --json` of CedarLoom 0.60.0, JSON contract 8, with no user configuration.
const CONTRACT_8 = {
  active: true,
  version: '0.60.0',
  features: { rules: true, guard: true, away: true, scores: true, judge: false, bench: false, kaizen: false },
  providers: { repository: 'github', issues: 'github' },
  skills: ['assistant', 'away', 'flows', 'setup', 'triggers', 'workflow'],
  githubHost: 'github.com',
  contract: { major: 8, minor: 0 },
};
const read = (capabilities) => `${JSON.stringify(capabilities)}\n`;

test('the output of contract 8 is read whole, and so is that of a later contract', () => {
  for (const major of [8, 9]) {
    const output = { ...CONTRACT_8, contract: { major, minor: 0 } };
    assert.deepEqual(detectInChild(answering(output), ['kaizen']), {
      status: 0,
      stdout: read({ ...output, features: ['rules', 'guard', 'away', 'scores'] }),
      stderr: '',
    }, `major ${major}`);
  }
});

test('a changed field turns off only what needs it: a switch that is no boolean is off, a blank version is none', () => {
  const output = { ...CONTRACT_8, version: ' ', features: { rules: true, kaizen: 'on' } };
  const { version, ...unversioned } = output;
  assert.deepEqual(detectInChild(answering(output), ['kaizen']), {
    status: 0,
    stdout: read({ ...unversioned, features: ['rules'] }),
    stderr: 'cedarloom capabilities --json: features.kaizen is not true or false, so the CedarLoom kaizen feature is off\n',
  });
});

test('a missing field turns off only what needs it: a switch the caller reads says so in one line', () => {
  const { kaizen, ...switches } = CONTRACT_8.features;
  const output = { ...CONTRACT_8, features: switches };
  const stdout = read({ ...output, features: ['rules', 'guard', 'away', 'scores'] });
  assert.deepEqual(detectInChild(answering(output), ['kaizen']), {
    status: 0,
    stdout,
    stderr: 'cedarloom capabilities --json: features.kaizen is not true or false, so the CedarLoom kaizen feature is off\n',
  });
  assert.deepEqual(detectInChild(answering(output)), { status: 0, stdout, stderr: '' });
  const { version, ...unversioned } = CONTRACT_8;
  assert.deepEqual(detectInChild(answering(unversioned)), {
    status: 0,
    stdout: read({ ...unversioned, features: ['rules', 'guard', 'away', 'scores'] }),
    stderr: '',
  });
});

test('the cedarloom command declares the capabilities fields these skills read', () => {
  const file = new URL('../../../cli/contract/capabilities.schema.json', import.meta.url);
  const fields = Object.assign({}, ...JSON.parse(readFileSync(file, 'utf8')).allOf.map((part) => part.properties));
  assert.deepEqual(
    { version: fields.version?.type, switches: fields.features?.additionalProperties?.type },
    { version: 'string', switches: 'boolean' },
    'read the changed field another way in lib/detect.mts (cli/contract/)',
  );
});
