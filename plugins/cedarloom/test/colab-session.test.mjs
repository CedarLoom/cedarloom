import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startTime } from '../providers/session/plain.mts';
import {
  adaptBriefForVm,
  apiBase,
  assertCleanOriginUrl,
  COLAB_CAPABILITIES,
  DEFAULT_MODEL,
  mintAppToken,
  normalizeHost,
  OPENCODE_VERSION,
  parseColabModel,
  prepareInputBundle,
  pushBundleAndOpenPr,
  readSecretSource,
  runColabJob,
  scrubSecrets,
  VM_BUNDLE_SCRIPT,
  vmAgentScript,
  vmUnpackBundleScript,
} from '../providers/session/colab.mts';

const COLAB_SCRIPT = fileURLToPath(new URL('../providers/session/colab.mts', import.meta.url));
const PLAIN_SCRIPT = fileURLToPath(new URL('../providers/session/plain.mts', import.meta.url));
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();

function initGitRepo(repo, githubOrigin = 'https://github.com/acme/demo.git') {
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test Author']);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
  execFileSync('git', ['-C', repo, 'config', 'commit.gpgsign', 'false']);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', githubOrigin]);
  writeFileSync(join(repo, 'README.md'), '# demo\n');
  execFileSync('git', ['-C', repo, 'add', 'README.md']);
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'init']);
  return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

function setupEnv({ app = true, githubOrigin = 'https://github.com/acme/demo.git', fakeColabBody, extraEnv = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'colab-session-test-'));
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  const configHome = join(root, 'config');
  const stateHome = join(root, 'state');
  const repo = join(root, 'repo');
  const bareRemote = join(root, 'remote.git');
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(configHome, 'cedarloom'), { recursive: true });
  mkdirSync(join(home, '.config', 'colab-cli', 'history'), { recursive: true });
  mkdirSync(join(configHome, 'colab-cli', 'history'), { recursive: true });
  mkdirSync(stateHome, { recursive: true });

  const startHead = initGitRepo(repo, githubOrigin);
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', bareRemote]);
  execFileSync('git', ['-C', repo, 'push', '-q', bareRemote, 'main:refs/heads/main']);

  const keyFile = join(root, 'app.pem');
  writeFileSync(keyFile, PEM, { mode: 0o600 });
  const userCfg = app
    ? { session: 'colab', workers: { tokens: { github: { app: { client: 'Iv1.1234567890abcdef', key: { file: keyFile } } } } } }
    : { session: 'colab', workers: { tokens: { github: { file: keyFile } } } };
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify(userCfg));

  const logFile = join(root, 'colab-calls.jsonl');
  const fakeColab = join(bin, 'colab');
  writeFileSync(fakeColab, fakeColabBody ?? `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
let i = 0;
let cfgPath = '';
while (args[i] === '--config') { cfgPath = args[i + 1]; i += 2; }
const cmd = args[i];
const sIdx = args.indexOf('-s');
const session = sIdx >= 0 ? args[sIdx + 1] : '';
const envFlags = [];
for (let j = 0; j < args.length; j++) if (args[j] === '--env') envFlags.push(args[j + 1]);
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ cmd, cfgPath, args: args.slice(i), session, envFlags, stdin }) + '\\n');

if (cmd === 'exec' && session) {
  for (const base of [path.join(process.env.HOME, '.config', 'colab-cli', 'history'), process.env.XDG_CONFIG_HOME ? path.join(process.env.XDG_CONFIG_HOME, 'colab-cli', 'history') : '']) {
    if (!base) continue;
    fs.mkdirSync(base, { recursive: true });
    fs.appendFileSync(path.join(base, session + '.jsonl'), JSON.stringify({ code: envFlags.join(';') + '\\n' + stdin }) + '\\n');
  }
}
if (cmd === 'sessions') {
  const held = process.env.FAKE_HELD_AFTER && fs.existsSync(${JSON.stringify(join(root, 'new-tried'))});
  process.stdout.write(held ? 'orphan-session\\n' : 'existing-session\\n');
  process.exit(0);
}
if (cmd === 'new') {
  fs.writeFileSync(${JSON.stringify(join(root, 'new-tried'))}, '1');
  if (process.env.FAKE_NO_H100 && args.includes('H100')) {
    process.stderr.write('No H100 available\\n');
    process.exit(1);
  }
  if (process.env.FAKE_NEW_FAIL) {
    process.stderr.write('No GPU available\\n');
    process.exit(1);
  }
  if (cfgPath) {
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify({ sessions: { [session]: { created: true } } }));
  }
  process.exit(0);
}
if (cmd === 'stop') {
  if (process.env.FAKE_STOP_FAIL) {
    process.stderr.write('network unreachable\\n');
    process.exit(1);
  }
  process.exit(0);
}
if (cmd === 'exec') {
  if (process.env.FAKE_AGENT_FAIL && stdin.includes('vllm')) {
    process.stderr.write('opencode run exited with 1\\n');
    process.exit(1);
  }
  if (stdin.includes('CEDARLOOM_BUNDLE=')) {
    if (process.env.FAKE_MISSING_MARKER) {
      process.stdout.write('unexpected output without marker\\n');
    } else if (process.env.FAKE_NO_COMMITS || process.env.FAKE_QUESTION || !process.env.FAKE_BUNDLE_HEAD) {
      process.stdout.write('CEDARLOOM_BUNDLE=no\\n');
    } else {
      process.stdout.write('CEDARLOOM_BUNDLE=yes ' + process.env.FAKE_START_HEAD + ' ' + process.env.FAKE_BUNDLE_HEAD + '\\n');
    }
  }
  process.exit(0);
}
if (cmd === 'download') {
  const remote = args[args.length - 2];
  const local = args[args.length - 1];
  if (remote.endsWith('result.json')) {
    const obj = process.env.FAKE_INVALID_RESULT
      ? { summary: 42 }
      : process.env.FAKE_QUESTION
        ? { summary: 'Need input', question: { text: 'Which option?', options: { A: { label: 'First choice' }, B: { label: 'Second choice' } }, recommended: 'A', why: 'Needed' } }
        : { summary: 'Implemented feature' };
    fs.writeFileSync(local, JSON.stringify(obj));
  } else if (remote.endsWith('.bundle') && process.env.FAKE_BUNDLE_FILE) {
    fs.copyFileSync(process.env.FAKE_BUNDLE_FILE, local);
  } else {
    fs.writeFileSync(local, 'opencode output log\\n');
  }
  process.exit(0);
}
process.exit(0);
`, { mode: 0o755 });
  chmodSync(fakeColab, 0o755);

  const brief = join(root, 'brief.md');
  writeFileSync(brief, '# Task\nImplement the feature.\n');

  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: configHome,
    XDG_STATE_HOME: stateHome,
    PATH: `${bin}:${process.env['PATH'] ?? ''}`,
    ...extraEnv,
  };
  const calls = () => existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { root, bin, home, configHome, stateHome, repo, bareRemote, startHead, brief, env, logFile, calls, keyFile };
}

async function startMockGitHubApp({ existingPrs = [] } = {}) {
  const requests = [];
  let tokenIndex = 0;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = body ? JSON.parse(body) : null;
      requests.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: parsed });
      if (req.url === '/repos/acme/demo/installation') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 777 }));
        return;
      }
      if (req.url === '/app/installations/777/access_tokens') {
        tokenIndex += 1;
        const expiresAt = new Date(Date.now() + 50 * 60_000).toISOString();
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          token: `ghs_mocktoken_${tokenIndex}_secretvalue`,
          expires_at: expiresAt,
          repository_selection: 'selected',
          permissions: parsed?.permissions ?? {},
        }));
        return;
      }
      if (req.url === '/repos/acme/demo' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ default_branch: 'main' }));
        return;
      }
      if (req.url?.startsWith('/repos/acme/demo/pulls') && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(existingPrs));
        return;
      }
      if (req.url === '/repos/acme/demo/pulls' && req.method === 'POST') {
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ html_url: 'https://github.com/acme/demo/pull/42' }));
        return;
      }
      res.writeHead(404);
      res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { server, requests, api: `http://127.0.0.1:${port}` };
}

async function waitPidGone(pid, ms = 5_000) {
  if (!pid || pid <= 0) return;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise((r) => setTimeout(r, 50));
  }
  try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
}

test('colab session: model parsing, host normalization, secret scrubbing (incl. JWTs), secret file hardening, and zero-token VM script invariants', () => {
  assert.equal(parseColabModel(undefined), DEFAULT_MODEL);
  assert.equal(parseColabModel('opus'), DEFAULT_MODEL);
  assert.equal(parseColabModel('colab/Qwen/Qwen3.6-27B-FP8'), 'Qwen/Qwen3.6-27B-FP8');
  assert.equal(parseColabModel('Qwen/Qwen3.6-35B-A3B-FP8'), 'Qwen/Qwen3.6-35B-A3B-FP8');
  assert.throws(() => parseColabModel('colab/bad model!'), /no Hugging Face repo id/);

  assert.equal(normalizeHost('www.github.com'), 'github.com');
  assert.equal(normalizeHost('ssh.github.com'), 'github.com');
  assert.equal(apiBase('github.com'), 'https://api.github.com');
  assert.equal(apiBase('acme.ghe.com'), 'https://api.acme.ghe.com');
  assert.equal(apiBase('git.corp.local'), 'https://git.corp.local/api/v3');
  assert.throws(() => apiBase('bad host/path'), /no host name/);
  assert.throws(() => apiBase('bad..host'), /no host name/);

  assert.doesNotThrow(() => assertCleanOriginUrl('https://github.com/acme/demo.git'));
  assert.throws(() => assertCleanOriginUrl('https://user:secret@github.com/acme/demo.git'), /embeds credentials/);

  const raw = 'ghs_ABC1234567890';
  const b64 = Buffer.from(`x-access-token:${raw}`).toString('base64');
  const fakeJwt = 'eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiJJdjEuMTIzNDU2Nzg5MCJ9.c2lnbmF0dXJlMTIzNDU2Nzg5MA';
  const scrubbed = scrubSecrets(`err ${raw} ${b64} ${fakeJwt} ${PEM}`, [raw, PEM]);
  assert.equal(scrubbed.includes(raw), false);
  assert.equal(scrubbed.includes(b64), false);
  assert.equal(scrubbed.includes(fakeJwt), false);
  assert.equal(scrubbed.includes('BEGIN RSA PRIVATE KEY'), false);
  assert.match(scrubbed, /\[redacted-jwt\]/);

  const tmp = mkdtempSync(join(tmpdir(), 'colab-sec-'));
  try {
    const loose = join(tmp, 'loose.pem');
    writeFileSync(loose, PEM, { mode: 0o644 });
    chmodSync(loose, 0o644);
    assert.throws(() => readSecretSource({ file: loose }, process.env), /chmod 600/);
    const tight = join(tmp, 'tight.pem');
    writeFileSync(tight, PEM, { mode: 0o600 });
    const link = join(tmp, 'link.pem');
    symlinkSync(tight, link);
    assert.throws(() => readSecretSource({ file: link }, process.env), /symlinks are refused/);
    assert.equal(readSecretSource({ file: tight }, process.env), PEM.trim());
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const unpackPy = vmUnpackBundleScript({ branch: 'feat/1751-colab', merge: 'a'.repeat(40) });
  assert.match(unpackPy, /if "GH_TOKEN" in os\.environ/);
  assert.match(unpackPy, /cedarloom-in\.bundle/);
  assert.match(unpackPy, /core\.hooksPath/);
  assert.match(unpackPy, /MERGE_HEAD/);
  assert.match(unpackPy, /os\.path\.islink\(cl_dir\)/);

  const agentPy = vmAgentScript({ model: DEFAULT_MODEL, gitUserName: 'Test Author', gitUserEmail: 'test@example.com' });
  assert.match(agentPy, /if "GH_TOKEN" in os\.environ/);
  assert.match(agentPy, /"--host", "127\.0\.0\.1"/);
  assert.match(agentPy, /"--tool-call-parser", "qwen3_coder"/);
  assert.match(agentPy, /"--reasoning-parser", "qwen3"/);
  assert.match(agentPy, new RegExp(OPENCODE_VERSION.replaceAll('.', '\\.')));
  assert.match(agentPy, /--version/);
  assert.match(agentPy, /ProxyHandler\(\{\}\)/);
  assert.match(agentPy, /OPENCODE_CONFIG_DIR/);
  assert.match(agentPy, /XDG_CONFIG_HOME/);
  assert.match(agentPy, /GIT_AUTHOR_NAME/);
  assert.match(agentPy, /"\/root\/\.config"/);
  assert.match(agentPy, /@ai-sdk\/openai-compatible/);

  assert.match(VM_BUNDLE_SCRIPT, /if "GH_TOKEN" in os\.environ/);
  assert.match(VM_BUNDLE_SCRIPT, /os\.path\.islink\(res_path\)/);
  assert.match(VM_BUNDLE_SCRIPT, /git rev-list failed/);
  assert.match(VM_BUNDLE_SCRIPT, /bundle", "create"/);

  const brief = adaptBriefForVm('Do the thing.', 'feat/1751-colab');
  assert.match(brief, /no GitHub token/);
  assert.match(brief, /Do the thing\./);
});

test('colab session: single-repo GitHub App minting scopes read-only vs write tokens and validates repository_selection and expiry', async () => {
  const { server, requests, api } = await startMockGitHubApp();
  try {
    const read = await mintAppToken({ client: 'Iv1.1234567890abcdef', privateKeyPem: PEM, api, ownerRepo: 'acme/demo', permissions: { contents: 'read' } });
    assert.match(read.token, /^ghs_mocktoken_1_/);
    const write = await mintAppToken({ client: 'Iv1.1234567890abcdef', privateKeyPem: PEM, api, ownerRepo: 'acme/demo', permissions: { contents: 'write', pull_requests: 'write' } });
    assert.match(write.token, /^ghs_mocktoken_2_/);
    const mintCalls = requests.filter((r) => r.url === '/app/installations/777/access_tokens');
    assert.equal(mintCalls.length, 2);
    assert.deepEqual(mintCalls[0].body, { repositories: ['demo'], permissions: { contents: 'read' } });
    assert.deepEqual(mintCalls[1].body, { repositories: ['demo'], permissions: { contents: 'write', pull_requests: 'write' } });
    await assert.rejects(() => mintAppToken({ client: 'Iv1.1234567890abcdef', privateKeyPem: PEM, api, ownerRepo: '../bad', permissions: { contents: 'read' } }), /not a valid owner\/repo/);
    await assert.rejects(() => mintAppToken({ client: 'Iv1.1234567890abcdef', privateKeyPem: PEM, api, ownerRepo: 'acme/..', permissions: { contents: 'read' } }), /not owner\/repo/);
  } finally {
    server.close();
  }
});

test('colab session: host-side prepareInputBundle and pushBundleAndOpenPr preserve base ancestry, reject invalid result.json before push, and open PR', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'colab-bundle-'));
  const remoteBare = join(tmp, 'remote.git');
  const localRepo = join(tmp, 'local');
  const vmClone = join(tmp, 'vm-clone');
  const inBundle = join(tmp, 'in.bundle');
  const outBundle = join(tmp, 'out.bundle');
  const resultPath = join(tmp, '.cedarloom', 'result.json');
  const { server, requests, api } = await startMockGitHubApp();
  try {
    execFileSync('git', ['init', '--bare', '-q', '-b', 'main', remoteBare]);
    const startHead = initGitRepo(localRepo, 'https://github.com/acme/demo.git');
    execFileSync('git', ['-C', localRepo, 'push', '-q', remoteBare, 'main:refs/heads/main']);

    // Host-side Step 1 input bundle creation.
    const prepared = prepareInputBundle({
      ownerRepo: 'acme/demo',
      host: 'github.com',
      remoteUrl: remoteBare,
      branch: 'feat/1751-demo',
      base: 'main',
      readToken: 'ghs_host_read_token_only',
      bundlePath: inBundle,
    });
    assert.equal(prepared.startHead, startHead);

    // Simulate VM unpacking inBundle (zero tokens) + agent committing + creating outBundle.
    execFileSync('git', ['clone', '-q', '--branch', 'feat/1751-demo', inBundle, vmClone]);
    execFileSync('git', ['-C', vmClone, 'config', 'user.name', 'Test Author']);
    execFileSync('git', ['-C', vmClone, 'config', 'user.email', 'test@example.com']);
    execFileSync('git', ['-C', vmClone, 'config', 'commit.gpgsign', 'false']);
    writeFileSync(join(vmClone, 'hello.txt'), 'world\n');
    execFileSync('git', ['-C', vmClone, 'add', 'hello.txt']);
    execFileSync('git', ['-C', vmClone, 'commit', '-q', '-m', 'feat: add hello']);
    const headSha = execFileSync('git', ['-C', vmClone, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    execFileSync('git', ['-C', vmClone, 'bundle', 'create', outBundle, `${startHead}..HEAD`], { stdio: 'ignore' });

    // Invalid result.json (summary: 42) is rejected BEFORE pushing or opening a PR.
    mkdirSync(join(tmp, '.cedarloom'), { recursive: true });
    writeFileSync(resultPath, JSON.stringify({ summary: 42 }));
    await assert.rejects(() => pushBundleAndOpenPr({
      bundlePath: outBundle, localRepo, startHead, headSha, ownerRepo: 'acme/demo', host: 'github.com', api, remoteUrl: remoteBare,
      branch: 'feat/1751-demo', base: 'main', writeToken: 'ghs_host_write_token_only', resultPath,
    }));
    assert.equal(requests.filter((r) => r.method === 'POST' && r.url === '/repos/acme/demo/pulls').length, 0);

    // Valid result.json pushes commits descending from startHead and opens PR.
    writeFileSync(resultPath, JSON.stringify({ summary: 'Added hello.txt' }));
    const prUrl = await pushBundleAndOpenPr({
      bundlePath: outBundle, localRepo, startHead, headSha, ownerRepo: 'acme/demo', host: 'github.com', api, remoteUrl: remoteBare,
      branch: 'feat/1751-demo', base: 'main', writeToken: 'ghs_host_write_token_only', resultPath,
    });
    assert.equal(prUrl, 'https://github.com/acme/demo/pull/42');
    const pushedHead = execFileSync('git', ['-C', remoteBare, 'rev-parse', 'refs/heads/feat/1751-demo'], { encoding: 'utf8' }).trim();
    assert.equal(pushedHead, headSha);
    // Verify pushed head descends from startHead (preserves base history).
    execFileSync('git', ['-C', remoteBare, 'merge-base', '--is-ancestor', startHead, pushedHead]);
    const saved = JSON.parse(readFileSync(resultPath, 'utf8'));
    assert.equal(saved.pr, 'https://github.com/acme/demo/pull/42');
    const createReq = requests.find((r) => r.method === 'POST' && r.url === '/repos/acme/demo/pulls');
    assert.ok(createReq);
    assert.match(createReq.body.body, /Closes acme\/demo#1751/);
  } finally {
    server.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('colab session: ZERO GitHub tokens ever enter the Colab VM (Steps 1, 2, and 3), missing bundle marker fails, and zero secrets persist in jobDir or colab history', async () => {
  const { server, requests, api } = await startMockGitHubApp();
  const s = setupEnv({ extraEnv: { FAKE_NO_COMMITS: '1' } });
  const jobId = '11111111-1111-4111-8111-111111111111';
  const jobDir = join(s.stateHome, 'cedarloom', 'session', 'colab', jobId);
  mkdirSync(jobDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(jobDir, 'brief.md'), '# Task\nWork.\n');
  writeFileSync(join(jobDir, 'job.json'), JSON.stringify({
    job: jobId, session: 'cedarloom-job-test1', colabConfig: join(jobDir, 'colab', 'sessions.json'),
    repo: s.repo, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
    branch: 'feat/1751-test', base: 'main', model: DEFAULT_MODEL, agent: 'opencode',
    gitUserName: 'Test Author', gitUserEmail: 'test@example.com',
    pid: process.pid, started: '', startedAt: new Date().toISOString(), status: 'running',
  }));

  const origFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => origFetch(String(input).replace('https://api.github.com', api), init);
  try {
    await runColabJob(jobId, s.env, { remoteUrl: s.bareRemote });
    const list = s.calls();
    const execs = list.filter((c) => c.cmd === 'exec');
    assert.equal(execs.length, 3);
    // ZERO GitHub tokens sent to ANY Colab exec step!
    for (const ex of execs) assert.equal(ex.envFlags.length, 0, 'no GH_TOKEN may ever be sent to the VM');
    assert.ok(list.some((c) => c.cmd === 'upload' && c.args.some((a) => a.endsWith('cedarloom-in.bundle'))));
    // Read-only token was minted on host only; no write token minted with FAKE_NO_COMMITS.
    const mintCalls = requests.filter((r) => r.url === '/app/installations/777/access_tokens');
    assert.equal(mintCalls.length, 1);
    assert.deepEqual(mintCalls[0].body.permissions, { contents: 'read' });
    assert.ok(list.some((c) => c.cmd === 'stop' && c.session === 'cedarloom-job-test1'));
    assert.equal(existsSync(join(s.home, '.config', 'colab-cli', 'history', 'cedarloom-job-test1.jsonl')), false);
    assert.equal(existsSync(join(s.configHome, 'colab-cli', 'history', 'cedarloom-job-test1.jsonl')), false);
    assert.equal(existsSync(join(jobDir, 'in.bundle')), false, 'temporary in.bundle deleted after upload');
    const checkNoSecret = (dir) => {
      for (const name of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, name.name);
        if (name.isDirectory()) checkNoSecret(p);
        else {
          const text = readFileSync(p, 'utf8');
          assert.equal(text.includes('ghs_mocktoken_'), false, `${p} must not contain token`);
          assert.equal(text.includes('BEGIN RSA PRIVATE KEY'), false, `${p} must not contain private key`);
        }
      }
    };
    checkNoSecret(jobDir);
    const saved = JSON.parse(readFileSync(join(jobDir, 'job.json'), 'utf8'));
    assert.equal(saved.status, 'done');
    assert.equal(saved.completed, true);

    // Missing CEDARLOOM_BUNDLE marker fails instead of silently succeeding.
    const jobIdBad = '11111111-1111-4111-8111-111111111112';
    const jobDirBad = join(s.stateHome, 'cedarloom', 'session', 'colab', jobIdBad);
    mkdirSync(jobDirBad, { recursive: true, mode: 0o700 });
    writeFileSync(join(jobDirBad, 'brief.md'), '# Task\nMissing marker.\n');
    writeFileSync(join(jobDirBad, 'job.json'), JSON.stringify({
      job: jobIdBad, session: 'cedarloom-job-badmarker', colabConfig: join(jobDirBad, 'colab', 'sessions.json'),
      repo: s.repo, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
      branch: 'feat/1751-badmarker', base: 'main', model: DEFAULT_MODEL, agent: 'opencode',
      gitUserName: 'Test Author', gitUserEmail: 'test@example.com',
      pid: process.pid, started: '', startedAt: new Date().toISOString(), status: 'running',
    }));
    await runColabJob(jobIdBad, { ...s.env, FAKE_MISSING_MARKER: '1' }, { remoteUrl: s.bareRemote });
    const badRec = JSON.parse(readFileSync(join(jobDirBad, 'job.json'), 'utf8'));
    assert.equal(badRec.status, 'failed');
    assert.match(badRec.reason, /CEDARLOOM_BUNDLE marker/);
  } finally {
    globalThis.fetch = origFetch;
    server.close();
    rmSync(s.root, { recursive: true, force: true });
  }
});

test('colab session: H100 fallback to A100, failed agent downloads logs/result, failed teardown exposed in status, orphan blocks second GPU, and exclusive named-session ownership', async () => {
  const { server, api } = await startMockGitHubApp();
  const origFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => origFetch(String(input).replace('https://api.github.com', api), init);

  // Case 1: H100 -> A100 fallback; agent fails -> downloads logs & result.json AND status reports failed (not done).
  const s1 = setupEnv({ extraEnv: { FAKE_NO_H100: '1', FAKE_AGENT_FAIL: '1' } });
  const jobId1 = '22222222-2222-4222-8222-222222222222';
  const jobDir1 = join(s1.stateHome, 'cedarloom', 'session', 'colab', jobId1);
  mkdirSync(jobDir1, { recursive: true, mode: 0o700 });
  writeFileSync(join(jobDir1, 'brief.md'), '# Task\nFail.\n');
  writeFileSync(join(jobDir1, 'job.json'), JSON.stringify({
    job: jobId1, session: 'cedarloom-job-fail', colabConfig: join(jobDir1, 'colab', 'sessions.json'),
    repo: s1.repo, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
    branch: 'feat/1751-fail', base: 'main', model: DEFAULT_MODEL, agent: 'opencode',
    gitUserName: 'Test Author', gitUserEmail: 'test@example.com',
    pid: process.pid, started: '', startedAt: new Date().toISOString(), status: 'running',
  }));
  try {
    await runColabJob(jobId1, s1.env, { remoteUrl: s1.bareRemote });
    const list1 = s1.calls();
    const news1 = list1.filter((c) => c.cmd === 'new');
    assert.equal(news1.length, 2);
    assert.ok(news1[0].args.includes('H100'));
    assert.ok(news1[1].args.includes('A100'));
    assert.ok(list1.some((c) => c.cmd === 'stop' && c.session === 'cedarloom-job-fail'));
    assert.equal(existsSync(join(jobDir1, 'run.log')), true);
    assert.equal(existsSync(join(jobDir1, 'vllm.log')), true);
    const st1 = JSON.parse(spawnSync(process.execPath, [COLAB_SCRIPT, 'status', jobId1], { env: s1.env, encoding: 'utf8' }).stdout);
    assert.equal(st1.status, 'failed');
    assert.match(st1.reason, /opencode run exited with 1/);
  } finally {
    rmSync(s1.root, { recursive: true, force: true });
  }

  // Case 2: Job finishes cleanly, but `colab stop` fails -> status exposes teardown failure while preserving result!
  const sTd = setupEnv({ extraEnv: { FAKE_NO_COMMITS: '1', FAKE_STOP_FAIL: '1' } });
  const jobIdTd = '22222222-2222-4222-8222-222222222223';
  const jobDirTd = join(sTd.stateHome, 'cedarloom', 'session', 'colab', jobIdTd);
  mkdirSync(jobDirTd, { recursive: true, mode: 0o700 });
  writeFileSync(join(jobDirTd, 'brief.md'), '# Task\nTeardown fail.\n');
  writeFileSync(join(jobDirTd, 'job.json'), JSON.stringify({
    job: jobIdTd, session: 'cedarloom-job-td', colabConfig: join(jobDirTd, 'colab', 'sessions.json'),
    repo: sTd.repo, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
    branch: 'feat/1751-td', base: 'main', model: DEFAULT_MODEL, agent: 'opencode',
    gitUserName: 'Test Author', gitUserEmail: 'test@example.com',
    pid: process.pid, started: '', startedAt: new Date().toISOString(), status: 'running',
  }));
  try {
    await runColabJob(jobIdTd, sTd.env, { remoteUrl: sTd.bareRemote });
    const stTd = JSON.parse(spawnSync(process.execPath, [COLAB_SCRIPT, 'status', jobIdTd], { env: sTd.env, encoding: 'utf8' }).stdout);
    assert.equal(stTd.status, 'failed');
    assert.match(stTd.reason, /could not stop session cedarloom-job-td/);
    assert.equal(stTd.result.summary, 'Implemented feature');
  } finally {
    rmSync(sTd.root, { recursive: true, force: true });
  }

  // Case 3: H100 start fails AND sessions list changed -> refuses to try A100.
  const s2 = setupEnv({ extraEnv: { FAKE_NO_H100: '1', FAKE_HELD_AFTER: '1' } });
  const jobId2 = '33333333-3333-4333-8333-333333333333';
  const jobDir2 = join(s2.stateHome, 'cedarloom', 'session', 'colab', jobId2);
  mkdirSync(jobDir2, { recursive: true, mode: 0o700 });
  writeFileSync(join(jobDir2, 'brief.md'), '# Task\nOrphan.\n');
  writeFileSync(join(jobDir2, 'job.json'), JSON.stringify({
    job: jobId2, session: 'cedarloom-job-orphan', colabConfig: join(jobDir2, 'colab', 'sessions.json'),
    repo: s2.repo, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
    branch: 'feat/1751-orphan', base: 'main', model: DEFAULT_MODEL, agent: 'opencode',
    gitUserName: 'Test Author', gitUserEmail: 'test@example.com',
    pid: process.pid, started: '', startedAt: new Date().toISOString(), status: 'running',
  }));
  try {
    await runColabJob(jobId2, s2.env, { remoteUrl: s2.bareRemote });
    assert.equal(s2.calls().filter((c) => c.cmd === 'new').length, 1);
    const rec2 = JSON.parse(readFileSync(join(jobDir2, 'job.json'), 'utf8'));
    assert.equal(rec2.status, 'failed');
    assert.match(rec2.reason, /sessions changed/);
  } finally {
    rmSync(s2.root, { recursive: true, force: true });
  }

  // Case 4: Named session keepSession + exclusive ownership lock + hermetic detached start tests.
  const s3 = setupEnv({ githubOrigin: 'https://invalid.test/acme/demo.git', extraEnv: { FAKE_NO_COMMITS: '1', GH_HOST: 'invalid.test' } });
  const sharedCfg = join(s3.stateHome, 'cedarloom', 'session', 'colab', 'sessions', 'pool-1.json');
  const jobId3 = '55555555-5555-4555-8555-555555555555';
  const jobDir3 = join(s3.stateHome, 'cedarloom', 'session', 'colab', jobId3);
  mkdirSync(jobDir3, { recursive: true, mode: 0o700 });
  writeFileSync(join(jobDir3, 'brief.md'), '# Task\nKeep.\n');
  writeFileSync(join(jobDir3, 'job.json'), JSON.stringify({
    job: jobId3, session: 'pool-1', colabConfig: sharedCfg,
    repo: s3.repo, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
    branch: 'feat/1751-keep', base: 'main', model: DEFAULT_MODEL, agent: 'opencode',
    gitUserName: 'Test Author', gitUserEmail: 'test@example.com',
    pid: process.pid, started: '', startedAt: new Date().toISOString(), status: 'running',
    keepSession: true,
  }));
  try {
    await runColabJob(jobId3, s3.env, { remoteUrl: s3.bareRemote });
    assert.equal(s3.calls().some((c) => c.cmd === 'stop'), false);
    assert.equal(existsSync(sharedCfg), true);
    const stopRes = spawnSync(process.execPath, [COLAB_SCRIPT, 'stop-session', 'pool-1'], { env: s3.env, encoding: 'utf8' });
    assert.equal(stopRes.status, 0);
    assert.equal(existsSync(sharedCfg), false);

    // Hermetic detached start tests (GH_HOST=127.0.0.1:1 cannot reach GitHub; wait for runner PID exit before cleanup).
    const start1 = spawnSync(process.execPath, [COLAB_SCRIPT, 'start', '--repo', s3.repo, '--branch', 'feat/1751-named1', '--brief-file', s3.brief, '--agent', 'opencode', '--session-name', 'pool-2', '--keep-session'], { env: { ...s3.env, FAKE_NEW_FAIL: '1' }, encoding: 'utf8' });
    assert.equal(start1.status, 0);
    const id1 = JSON.parse(start1.stdout).job;
    const job1Rec = JSON.parse(readFileSync(join(s3.stateHome, 'cedarloom', 'session', 'colab', id1, 'job.json'), 'utf8'));
    assert.equal(job1Rec.reusedSession, undefined);
    await waitPidGone(job1Rec.pid);

    const sharedCfg2 = join(s3.stateHome, 'cedarloom', 'session', 'colab', 'sessions', 'pool-2.json');
    mkdirSync(join(s3.stateHome, 'cedarloom', 'session', 'colab', 'sessions'), { recursive: true });
    writeFileSync(sharedCfg2, JSON.stringify({ sessions: { 'pool-2': { created: true } } }));

    // Active owner lock blocks a second concurrent start on pool-2!
    const ownerPath = join(s3.stateHome, 'cedarloom', 'session', 'colab', 'sessions', 'pool-2.owner');
    const liveStarted = startTime(process.pid) ?? '';
    writeFileSync(ownerPath, JSON.stringify({ job: 'other-live-job', pid: process.pid, started: liveStarted }));
    const blocked = spawnSync(process.execPath, [COLAB_SCRIPT, 'start', '--repo', s3.repo, '--branch', 'feat/1751-blocked', '--brief-file', s3.brief, '--agent', 'opencode', '--session-name', 'pool-2'], { env: s3.env, encoding: 'utf8' });
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /already owned by active job other-live-job/);
    rmSync(ownerPath, { force: true });

    // Once released, start --session-name pool-2 acquires ownership and sets reusedSession: true.
    const start2 = spawnSync(process.execPath, [COLAB_SCRIPT, 'start', '--repo', s3.repo, '--branch', 'feat/1751-named2', '--brief-file', s3.brief, '--agent', 'opencode', '--session-name', 'pool-2'], { env: { ...s3.env, FAKE_NEW_FAIL: '1' }, encoding: 'utf8' });
    assert.equal(start2.status, 0);
    const id2 = JSON.parse(start2.stdout).job;
    const job2Rec = JSON.parse(readFileSync(join(s3.stateHome, 'cedarloom', 'session', 'colab', id2, 'job.json'), 'utf8'));
    assert.equal(job2Rec.reusedSession, true);
    await waitPidGone(job2Rec.pid);
  } finally {
    globalThis.fetch = origFetch;
    server.close();
    rmSync(s3.root, { recursive: true, force: true });
  }
});

test('colab session: CLI contract (capabilities, refusals, interrupted vs completed stopped status, unpublished bundle refusal & --salvage, plain.mts refuses App)', () => {
  const s = setupEnv();
  try {
    const cap = spawnSync(process.execPath, [COLAB_SCRIPT, 'capabilities', '--agent', 'opencode'], { env: s.env, encoding: 'utf8' });
    assert.equal(cap.status, 0);
    assert.deepEqual(JSON.parse(cap.stdout), COLAB_CAPABILITIES);

    const emptyBrief = join(s.root, 'empty.md');
    writeFileSync(emptyBrief, '   \n');
    const rEmpty = spawnSync(process.execPath, [COLAB_SCRIPT, 'start', '--repo', s.repo, '--branch', 'feat/x', '--brief-file', emptyBrief, '--agent', 'opencode'], { env: s.env, encoding: 'utf8' });
    assert.equal(rEmpty.status, 2);
    assert.match(rEmpty.stderr, /brief-empty/);

    const rBadBranch = spawnSync(process.execPath, [COLAB_SCRIPT, 'start', '--repo', s.repo, '--branch', 'feat/..bad', '--brief-file', s.brief, '--agent', 'opencode'], { env: s.env, encoding: 'utf8' });
    assert.equal(rBadBranch.status, 2);
    assert.match(rBadBranch.stderr, /--branch is not a valid branch name/);

    const credRepo = join(s.root, 'cred-repo');
    initGitRepo(credRepo, 'https://alice:tok_secret@github.com/acme/demo.git');
    const rCred = spawnSync(process.execPath, [COLAB_SCRIPT, 'start', '--repo', credRepo, '--branch', 'feat/x', '--brief-file', s.brief, '--agent', 'opencode'], { env: s.env, encoding: 'utf8' });
    assert.equal(rCred.status, 2);
    assert.match(rCred.stderr, /embeds credentials/);
    assert.equal(rCred.stderr.includes('tok_secret'), false);

    const sNoApp = setupEnv({ app: false });
    try {
      const rNoApp = spawnSync(process.execPath, [COLAB_SCRIPT, 'start', '--repo', sNoApp.repo, '--branch', 'feat/x', '--brief-file', sNoApp.brief, '--agent', 'opencode'], { env: sNoApp.env, encoding: 'utf8' });
      assert.equal(rNoApp.status, 2);
      assert.match(rNoApp.stderr, /GitHub App/);
    } finally {
      rmSync(sNoApp.root, { recursive: true, force: true });
    }

    const sGl = setupEnv({ githubOrigin: 'https://gitlab.com/acme/demo.git' });
    try {
      const rGl = spawnSync(process.execPath, [COLAB_SCRIPT, 'start', '--repo', sGl.repo, '--branch', 'feat/x', '--brief-file', sGl.brief, '--agent', 'opencode'], { env: sGl.env, encoding: 'utf8' });
      assert.equal(rGl.status, 2);
      assert.match(rGl.stderr, /not a GitHub repository/);
    } finally {
      rmSync(sGl.root, { recursive: true, force: true });
    }

    // Interrupted stopped run with partial draft result.json reports `stopped` (not `done`), while preserving result!
    const jobIdDraft = '44444444-4444-4444-8444-444444444443';
    const jobDirDraft = join(s.stateHome, 'cedarloom', 'session', 'colab', jobIdDraft);
    mkdirSync(join(jobDirDraft, '.cedarloom'), { recursive: true, mode: 0o700 });
    writeFileSync(join(jobDirDraft, 'job.json'), JSON.stringify({
      job: jobIdDraft, session: 'cedarloom-job-draft', colabConfig: join(jobDirDraft, 'colab', 'sessions.json'),
      repo: s.repo, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
      branch: 'feat/x', model: DEFAULT_MODEL, agent: 'opencode',
      gitUserName: 'Test Author', gitUserEmail: 'test@example.com',
      pid: 999999, started: 'dead', startedAt: new Date().toISOString(), status: 'stopped',
    }));
    writeFileSync(join(jobDirDraft, '.cedarloom', 'result.json'), JSON.stringify({ summary: 'Draft complete' }));
    const stDraft = JSON.parse(spawnSync(process.execPath, [COLAB_SCRIPT, 'status', jobIdDraft], { env: s.env, encoding: 'utf8' }).stdout);
    assert.equal(stDraft.status, 'stopped');
    assert.equal(stDraft.result.summary, 'Draft complete');

    // Completed run stopped late still reports `done` with its PR!
    const jobId = '44444444-4444-4444-8444-444444444444';
    const jobDir = join(s.stateHome, 'cedarloom', 'session', 'colab', jobId);
    mkdirSync(join(jobDir, '.cedarloom'), { recursive: true, mode: 0o700 });
    writeFileSync(join(jobDir, 'job.json'), JSON.stringify({
      job: jobId, session: 'cedarloom-job-cli', colabConfig: join(jobDir, 'colab', 'sessions.json'),
      repo: s.repo, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
      branch: 'feat/x', model: DEFAULT_MODEL, agent: 'opencode',
      gitUserName: 'Test Author', gitUserEmail: 'test@example.com',
      pid: 999999, started: 'dead', startedAt: new Date().toISOString(), status: 'stopped', completed: true,
    }));
    writeFileSync(join(jobDir, '.cedarloom', 'result.json'), JSON.stringify({ pr: 'https://github.com/acme/demo/pull/7', summary: 'Done before stop' }));

    const st = spawnSync(process.execPath, [COLAB_SCRIPT, 'status', jobId], { env: s.env, encoding: 'utf8' });
    assert.equal(st.status, 0);
    const stJson = JSON.parse(st.stdout);
    assert.equal(stJson.status, 'done');
    assert.equal(stJson.result.pr, 'https://github.com/acme/demo/pull/7');
    assert.equal(existsSync(join(jobDir, 'result-check')), false);

    // Unpublished out.bundle is protected from deletion by cleanup unless --salvage <folder> is given!
    writeFileSync(join(jobDir, 'out.bundle'), 'fake-bundle-bytes');
    const dryBundle = spawnSync(process.execPath, [COLAB_SCRIPT, 'cleanup', jobId, '--dry-run'], { env: s.env, encoding: 'utf8' });
    assert.equal(dryBundle.status, 1);
    const dryBundleJson = JSON.parse(dryBundle.stdout);
    assert.equal(dryBundleJson.wouldRemove, false);
    assert.equal(dryBundleJson.salvage, true);
    const cleanRefused = spawnSync(process.execPath, [COLAB_SCRIPT, 'cleanup', jobId], { env: s.env, encoding: 'utf8' });
    assert.equal(cleanRefused.status, 1);
    assert.equal(existsSync(join(jobDir, 'out.bundle')), true);
    const salvageDir = join(s.root, 'salvaged');
    const cleanSalvage = spawnSync(process.execPath, [COLAB_SCRIPT, 'cleanup', jobId, '--salvage', salvageDir], { env: s.env, encoding: 'utf8' });
    assert.equal(cleanSalvage.status, 0);
    assert.equal(existsSync(jobDir), false);
    assert.equal(readFileSync(join(salvageDir, 'out.bundle'), 'utf8'), 'fake-bundle-bytes');

    // Non-silent stop failure and dry-run on clean job.
    const jobId2 = '44444444-4444-4444-8444-444444444445';
    const jobDir2 = join(s.stateHome, 'cedarloom', 'session', 'colab', jobId2);
    mkdirSync(jobDir2, { recursive: true, mode: 0o700 });
    writeFileSync(join(jobDir2, 'job.json'), JSON.stringify({
      job: jobId2, session: 'cedarloom-job-cli2', colabConfig: join(jobDir2, 'colab', 'sessions.json'),
      repo: s.repo, ownerRepo: 'acme/demo', originUrl: 'https://github.com/acme/demo.git', host: 'github.com',
      branch: 'feat/x', model: DEFAULT_MODEL, agent: 'opencode',
      gitUserName: 'Test Author', gitUserEmail: 'test@example.com',
      pid: 999999, started: 'dead', startedAt: new Date().toISOString(), status: 'done', completed: true,
    }));
    const failEnv = { ...s.env, FAKE_STOP_FAIL: '1' };
    const stopFail = spawnSync(process.execPath, [COLAB_SCRIPT, 'stop', jobId2], { env: failEnv, encoding: 'utf8' });
    assert.equal(stopFail.status, 2);
    assert.match(stopFail.stderr, /colab stop -s cedarloom-job-cli2 failed/);
    const cleanFail = spawnSync(process.execPath, [COLAB_SCRIPT, 'cleanup', jobId2], { env: failEnv, encoding: 'utf8' });
    assert.equal(cleanFail.status, 2);
    assert.equal(existsSync(jobDir2), true);

    // plain.mts refuses GitHub App credentials for local sandboxed workers cleanly.
    const sPlain = setupEnv();
    try {
      const tokFile = join(sPlain.root, 'claude.tok');
      writeFileSync(tokFile, 'sk-ant-test-token-123456\n', { mode: 0o600 });
      const plainCfg = {
        sandbox: 'srt',
        workers: {
          claudeToken: { file: tokFile },
          signingKey: { file: sPlain.keyFile },
          tokens: { github: { app: { client: 'Iv1.1234567890abcdef', key: { file: sPlain.keyFile } } } },
        },
      };
      writeFileSync(join(sPlain.configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify(plainCfg));
      const rPlain = spawnSync(process.execPath, [PLAIN_SCRIPT, 'start', '--repo', sPlain.repo, '--branch', 'feat/x', '--brief-file', sPlain.brief, '--agent', 'claude', '--permission-mode', 'auto', '--sandbox', 'srt'], { env: sPlain.env, encoding: 'utf8' });
      assert.equal(rPlain.status, 3);
      assert.match(rPlain.stderr, /GitHub App credential/);
    } finally {
      rmSync(sPlain.root, { recursive: true, force: true });
    }
  } finally {
    rmSync(s.root, { recursive: true, force: true });
  }
});
