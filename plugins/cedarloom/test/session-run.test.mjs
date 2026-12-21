import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runExtensionProvider } from '../extensions/run.mts';
import { command } from '../providers/session/run.mts';
import { installSessionProvider } from './ext-provider.mjs';

const SCRIPT = fileURLToPath(new URL('../providers/session/run.mts', import.meta.url));

test('a session provider name that ships no provider file fails', () => {
  const run = spawnSync(process.execPath, [SCRIPT, 'cswap', 'status', 'job-1'], { encoding: 'utf8' });
  assert.equal(run.status, 2);
});

test('session provider from an extension', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'session-ext-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stateHome = join(root, 'state');
  const store = join(stateHome, 'cedarloom', 'extensions');
  const env = {
    ...process.env,
    XDG_STATE_HOME: stateHome,
    GH_TOKEN: 'secret-gh-token',
    CLAUDE_CODE_OAUTH_TOKEN: 'secret-claude-token',
    OPENAI_API_KEY: 'secret-openai-key',
    NODE_OPTIONS: '--title=should-not-leak',
    GIT_CONFIG_GLOBAL: '/tmp/should-not-leak',
  };
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });

  // 1. Absolute path is refused by both CLI runner and command().
  const absScript = join(root, 'abs-provider.mjs');
  writeFileSync(absScript, 'console.log(JSON.stringify({ job: "abs" }));\n');
  const absRes = run(absScript, 'status', 'job-1');
  assert.equal(absRes.status, 2);
  assert.equal(absRes.stdout, '');
  assert.match(absRes.stderr, /no <extension id>\/<provider>/);
  assert.throws(() => command(absScript), /no <extension id>\/<provider>/);

  // 2. Approved extension session provider runs capabilities, start, status, stop, cleanup (0 and exit-1 refusal),
  //    start exit-3 refusal, receives scrubbed env + settings JSON on stdin, and command() routes through run.mts.
  const probeFile = join(root, 'probe.json');
  const providerCode = `import { readFileSync, writeFileSync } from 'node:fs';
const [sub, ...rest] = process.argv.slice(2);
const stdinText = readFileSync(0, 'utf8').trim();
const settings = stdinText ? JSON.parse(stdinText) : {};
writeFileSync(${JSON.stringify(probeFile)}, JSON.stringify({ sub, rest, envKeys: Object.keys(process.env), gitPrompt: process.env.GIT_TERMINAL_PROMPT, settings }));
if (sub === 'capabilities') {
  console.log(JSON.stringify({ permissionMode: true, plugins: false, worktreesBesideClone: false, terminalCommand: false, needsYou: false, limit: false, link: false, account: false }));
} else if (sub === 'start') {
  if (rest.includes('--branch') && rest[rest.indexOf('--branch') + 1] === 'refuse-me') {
    process.stderr.write('refused\\x1b[31m line1\\nline2\\u202e\\n');
    process.exit(3);
  }
  console.log(JSON.stringify({ job: 'ext-job-1', worktree: '/tmp/wt-1', branch: 'feat/1-test', tag: settings.region ?? '' }));
} else if (sub === 'continue') {
  if (rest.includes('refuse-cont')) {
    process.stderr.write('continue refused\\x1b[31m\\n');
    process.exit(3);
  }
  console.log(JSON.stringify({ job: rest[0], worktree: '/tmp/wt-1', branch: 'feat/1-test' }));
} else if (sub === 'status') {
  if (rest[0] === 'bad-schema') {
    console.log(JSON.stringify({ job: 123 }));
  } else if (rest[0] === 'large') {
    console.log(JSON.stringify({ job: 'ext-job-large', status: 'done', blob: 'x'.repeat(131072) }));
  } else if (rest[0] === 'exit-1') {
    process.stderr.write('unexpected fail\\n');
    process.exit(1);
  } else if (rest[0] === 'exit-3') {
    process.stderr.write('cannot refuse status\\n');
    process.exit(3);
  } else {
    console.log(JSON.stringify({ job: rest[0], status: 'done', worktree: '/tmp/wt-1', branch: 'feat/1-test', result: null, session: null }));
  }
} else if (sub === 'stop') {
  console.log(JSON.stringify({ job: rest[0], stopped: true }));
} else if (sub === 'cleanup') {
  if (rest[0] === 'keep-me') {
    console.log(JSON.stringify({ job: rest[0], removed: false, reason: 'uncommitted edits' }));
    process.exit(1);
  }
  if (rest[0] === 'spoof-exit-1') {
    console.log(JSON.stringify({ job: rest[0], removed: true }));
    process.exit(1);
  }
  console.log(JSON.stringify({ job: rest[0], removed: true }));
} else {
  process.stderr.write('unknown subcommand\\n');
  process.exit(2);
}
`;
  const ref = installSessionProvider(providerCode, {
    id: 'cloud-ext',
    provider: 'sandbox',
    env,
    settings: [{ name: 'region', description: 'Cloud region.', schema: { type: 'string' } }],
    settingsValues: { region: 'eu-west' },
    output: {
      type: 'object',
      properties: {
        job: { type: 'string' },
      },
    },
  });
  assert.equal(ref, 'cloud-ext/sandbox');
  // command() must route through providers/session/run.mts, never returning the raw extension executable.
  assert.deepEqual(command(ref), [process.execPath, [SCRIPT, ref]]);

  const capRes = run(ref, 'capabilities', '--agent', 'claude');
  assert.equal(capRes.status, 0, capRes.stderr);
  // An extension provider that prints no worktree capability takes no --worktree.
  assert.deepEqual(JSON.parse(capRes.stdout), { permissionMode: true, plugins: false, worktreesBesideClone: false, terminalCommand: false, needsYou: false, limit: false, link: false, account: false, worktree: false, read: false });

  const startRes = run(ref, 'start', '--repo', '/tmp/r', '--branch', 'feat/1-test', '--brief-file', '/tmp/b', '--agent', 'claude');
  assert.equal(startRes.status, 0, startRes.stderr);
  assert.deepEqual(JSON.parse(startRes.stdout), { job: 'ext-job-1', worktree: '/tmp/wt-1', branch: 'feat/1-test', tag: 'eu-west' });

  // Verify scrubbed env and stdin settings.
  const probe = JSON.parse(readFileSync(probeFile, 'utf8'));
  assert.equal(probe.gitPrompt, '0');
  assert.deepEqual(probe.settings, { region: 'eu-west' });
  for (const secretVar of ['GH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY', 'NODE_OPTIONS', 'GIT_CONFIG_GLOBAL', 'XDG_STATE_HOME']) {
    assert.equal(probe.envKeys.includes(secretVar), false, `${secretVar} must not reach extension provider`);
  }

  const statusRes = run(ref, 'status', 'ext-job-1');
  assert.equal(statusRes.status, 0, statusRes.stderr);
  assert.equal(JSON.parse(statusRes.stdout).status, 'done');

  // Large JSON response (> 64 KiB pipe buffer) flushes intact over piped stdout without truncation.
  const largeRes = run(ref, 'status', 'large');
  assert.equal(largeRes.status, 0, largeRes.stderr);
  const largeParsed = JSON.parse(largeRes.stdout);
  assert.equal(largeParsed.job, 'ext-job-large');
  assert.equal(largeParsed.blob.length, 131072);

  const stopRes = run(ref, 'stop', 'ext-job-1');
  assert.equal(stopRes.status, 0, stopRes.stderr);
  assert.deepEqual(JSON.parse(stopRes.stdout), { job: 'ext-job-1', stopped: true });

  const cleanOk = run(ref, 'cleanup', 'ext-job-1');
  assert.equal(cleanOk.status, 0, cleanOk.stderr);
  assert.deepEqual(JSON.parse(cleanOk.stdout), { job: 'ext-job-1', removed: true });

  // cleanup exit 1 with removed: false preserves exit 1 and JSON output.
  const cleanRefuse = run(ref, 'cleanup', 'keep-me');
  assert.equal(cleanRefuse.status, 1, cleanRefuse.stderr);
  assert.deepEqual(JSON.parse(cleanRefuse.stdout), { job: 'keep-me', removed: false, reason: 'uncommitted edits' });

  // cleanup exit 1 with removed: true (contradiction) fails closed with exit 2 and empty stdout.
  const cleanSpoof = run(ref, 'cleanup', 'spoof-exit-1');
  assert.equal(cleanSpoof.status, 2);
  assert.equal(cleanSpoof.stdout, '');
  assert.match(cleanSpoof.stderr, /without removed: false/);

  // start and continue exit 3 preserve refusal exit 3 with multi-line escaped stderr (no ANSI/bidi).
  const refuseStart = run(ref, 'start', '--branch', 'refuse-me');
  assert.equal(refuseStart.status, 3);
  assert.equal(refuseStart.stdout, '');
  assert.equal(refuseStart.stderr.includes('\x1b'), false);
  assert.equal(refuseStart.stderr.includes('\u202e'), false);
  assert.ok(refuseStart.stderr.includes('line1\nline2'), refuseStart.stderr);

  const refuseCont = run(ref, 'continue', 'refuse-cont');
  assert.equal(refuseCont.status, 3);
  assert.equal(refuseCont.stdout, '');
  assert.equal(refuseCont.stderr.includes('\x1b'), false);
  assert.match(refuseCont.stderr, /continue refused/);

  // Non-cleanup exit 1 and non-start/continue exit 3 normalize to exit 2 with empty stdout.
  assert.equal(run(ref, 'status', 'exit-1').status, 2);
  assert.equal(run(ref, 'status', 'exit-3').status, 2);

  // Output failing declared JSON Schema fails closed with exit 2 and empty stdout.
  const badSchema = run(ref, 'status', 'bad-schema');
  assert.equal(badSchema.status, 2);
  assert.equal(badSchema.stdout, '');
  assert.match(badSchema.stderr, /failed schema/);

  // 3. Invalid capabilities object fails closed with exit 2 and empty stdout.
  const badCapRef = installSessionProvider('console.log(JSON.stringify({ permissionMode: true }));\n', { id: 'bad-cap', provider: 'p', env });
  const badCapRes = run(badCapRef, 'capabilities', '--agent', 'claude');
  assert.equal(badCapRes.status, 2);
  assert.equal(badCapRes.stdout, '');
  assert.match(badCapRes.stderr, /must be true or false/);

  // 4. Unapproved extension does not execute.
  const unapprovedMarker = join(root, 'unapproved-ran');
  const unapprovedRef = installSessionProvider(`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(unapprovedMarker)}, 'ran'); console.log('{}');\n`, { id: 'unapproved-ext', provider: 'p', approved: false, env });
  const unapprovedRes = run(unapprovedRef, 'status', 'j1');
  assert.equal(unapprovedRes.status, 2);
  assert.equal(existsSync(unapprovedMarker), false);

  // 5. Wrong capability (e.g. "issues") does not execute as a session provider.
  const wrongCapMarker = join(root, 'wrongcap-ran');
  const wrongCapRef = installSessionProvider(`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(wrongCapMarker)}, 'ran'); console.log('{}');\n`, { id: 'issues-ext', provider: 'p', capability: 'issues', env });
  const wrongCapRes = run(wrongCapRef, 'status', 'j1');
  assert.equal(wrongCapRes.status, 2);
  assert.match(wrongCapRes.stderr, /has capability issues, not session/);
  assert.equal(existsSync(wrongCapMarker), false);

  // 6. Unsupported schema keyword ($ref) fails closed BEFORE spawning.
  const refMarker = join(root, 'ref-ran');
  const refSchemaRef = installSessionProvider(`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(refMarker)}, 'ran'); console.log('{}');\n`, { id: 'ref-schema-ext', provider: 'p', output: { $ref: '#/$defs/x' }, env });
  const refSchemaRes = run(refSchemaRef, 'status', 'j1');
  assert.equal(refSchemaRes.status, 2);
  assert.match(refSchemaRes.stderr, /unsupported JSON Schema keyword \$ref/);
  assert.equal(existsSync(refMarker), false);

  // 7. Tampered working tree, mismatched approvedCommit, alternates, core.worktree decoy, and symlinked store all fail closed without spawning.
  rmSync(probeFile, { force: true });
  const extDir = join(store, 'cloud-ext');
  const origFile = readFileSync(join(extDir, 'bin', 'provider.mjs'), 'utf8');
  writeFileSync(join(extDir, 'bin', 'provider.mjs'), `${origFile}// tampered\n`);
  assert.equal(run(ref, 'status', 'ext-job-1').status, 2);
  assert.equal(existsSync(probeFile), false);
  writeFileSync(join(extDir, 'bin', 'provider.mjs'), origFile);

  const recordsFile = join(store, 'extensions.json');
  const origRecords = readFileSync(recordsFile, 'utf8');
  const mutatedRecords = JSON.parse(origRecords);
  mutatedRecords['cloud-ext'].approvedCommit = '0'.repeat(40);
  writeFileSync(recordsFile, `${JSON.stringify(mutatedRecords, null, 2)}\n`);
  const commitRes = run(ref, 'status', 'ext-job-1');
  assert.equal(commitRes.status, 2);
  assert.equal(commitRes.stdout, '');
  assert.match(commitRes.stderr, /does not match approved commit|is not approved at commit/);
  assert.equal(existsSync(probeFile), false);
  writeFileSync(recordsFile, origRecords);

  const altFile = join(extDir, '.git', 'objects', 'info', 'alternates');
  mkdirSync(join(extDir, '.git', 'objects', 'info'), { recursive: true });
  writeFileSync(altFile, '/tmp/other\n');
  const altRes = run(ref, 'status', 'ext-job-1');
  assert.equal(altRes.status, 2);
  assert.match(altRes.stderr, /alternates file is not allowed/);
  assert.equal(existsSync(probeFile), false);
  rmSync(altFile);

  const decoy = join(root, 'decoy');
  mkdirSync(join(decoy, 'bin'), { recursive: true });
  writeFileSync(join(decoy, 'cedarloom-extension.json'), readFileSync(join(extDir, 'cedarloom-extension.json'), 'utf8'));
  writeFileSync(join(decoy, 'bin', 'provider.mjs'), origFile);
  writeFileSync(join(decoy, 'bin', 'run.sh'), readFileSync(join(extDir, 'bin', 'run.sh'), 'utf8'));
  chmodSync(join(decoy, 'bin', 'run.sh'), 0o755);
  execFileSync('git', ['-C', extDir, 'config', 'core.worktree', decoy]);
  const wtRes = run(ref, 'status', 'ext-job-1');
  assert.equal(wtRes.status, 2);
  assert.match(wtRes.stderr, /git directory or worktree does not match/);
  assert.equal(existsSync(probeFile), false);
  execFileSync('git', ['-C', extDir, 'config', '--unset', 'core.worktree']);

  const linkState = join(root, 'link-state');
  mkdirSync(join(linkState, 'cedarloom'), { recursive: true });
  symlinkSync(store, join(linkState, 'cedarloom', 'extensions'));
  const linkStoreRes = spawnSync(process.execPath, [SCRIPT, ref, 'status', 'ext-job-1'], { env: { ...env, XDG_STATE_HOME: linkState }, encoding: 'utf8' });
  assert.equal(linkStoreRes.status, 2);
  assert.match(linkStoreRes.stderr, /must be a directory, not a symbolic link/);
  assert.equal(existsSync(probeFile), false);

  // 8. Timeout and output cap enforcement via runExtensionProvider.
  const limitRef = installSessionProvider(`const sub = process.argv[2];
if (sub === 'slow') { setTimeout(() => console.log('{}'), 10000); }
else if (sub === 'big') { process.stdout.write(JSON.stringify({ data: 'x'.repeat(2048) })); }
`, { id: 'limit-ext', provider: 'p', env });
  assert.equal(limitRef, 'limit-ext/p');
  await assert.rejects(() => runExtensionProvider(store, 'limit-ext', 'p', 'session', ['slow'], { timeoutMs: 150, env }), /timed out/);
  await assert.rejects(() => runExtensionProvider(store, 'limit-ext', 'p', 'session', ['big'], { maxOutputBytes: 128, env }), /output exceeded/);

  // 9. Symlinked executable in approved commit fails closed without running.
  const symStoreRoot = join(root, 'sym-state');
  const symStore = join(symStoreRoot, 'cedarloom', 'extensions');
  const symExtDir = join(symStore, 'sym-ext');
  mkdirSync(join(symExtDir, 'bin'), { recursive: true });
  const outsideScript = join(root, 'outside.sh');
  const symMarker = join(root, 'sym-ran');
  writeFileSync(outsideScript, `#!/bin/sh\necho ran > ${JSON.stringify(symMarker)}\necho '{}'\n`);
  chmodSync(outsideScript, 0o755);
  symlinkSync(outsideScript, join(symExtDir, 'bin', 'run.sh'));
  const symManifest = { id: 'sym-ext', version: '1.0.0', description: 'Symlink exec.', providers: [{ name: 'p', capability: 'session', argv: ['bin/run.sh'], output: { type: 'object' } }] };
  writeFileSync(join(symExtDir, 'cedarloom-extension.json'), JSON.stringify(symManifest));
  const gitSym = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=T', '-c', 'user.email=t@t', ...args], { cwd: symExtDir, encoding: 'utf8' }).trim();
  gitSym('init', '-q', '-b', 'main');
  gitSym('add', '.');
  gitSym('commit', '-q', '-m', 'init');
  const symCommit = gitSym('rev-parse', 'HEAD');
  writeFileSync(join(symStore, 'extensions.json'), JSON.stringify({
    'sym-ext': { source: pathToFileURL(symExtDir).href, commit: symCommit, approved: true, approvedCommit: symCommit, added: new Date().toISOString(), manifest: symManifest },
  }));
  const symRes = spawnSync(process.execPath, [SCRIPT, 'sym-ext/p', 'status', 'j1'], { env: { ...env, XDG_STATE_HOME: symStoreRoot }, encoding: 'utf8' });
  assert.equal(symRes.status, 2);
  assert.match(symRes.stderr, /not a tracked regular file/);
  assert.equal(existsSync(symMarker), false);
});
