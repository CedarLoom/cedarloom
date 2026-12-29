import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runExtensionProvider } from '@cedarloom/extensions/run';
import { hosted, loadPictures } from '../src/registry.mts';
import { command } from '../src/session/run.mts';
import { codexHome } from '../../shared/test/codex-home.mts';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { AGY_LISTS } from '../../shared/test/fake-claude.mts';
import { clonedRepo } from '../../shared/test/git-repo.mts';
import { stopAfter } from '../../shared/test/leftovers.mts';

const SCRIPT = fileURLToPath(new URL('../src/session/run.mts', import.meta.url));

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
  const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });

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
  console.log(JSON.stringify({ job: 'ext-job-1', worktree: '/tmp/wt-1', branch: \`feat/1-\${settings.region ?? ''}\` }));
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
    console.log(JSON.stringify({ job: 'ext-job-large', status: 'done', result: null, reason: 'x'.repeat(131072) }));
  } else if (rest[0] === 'extra-field') {
    console.log(JSON.stringify({ job: rest[0], status: 'done', result: null, extra: true }));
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
  });
  assert.equal(ref, 'cloud-ext/sandbox');
  // command() must route through packages/providers/src/session/run.mts, never returning the raw extension executable.
  assert.deepEqual(command(ref), [process.execPath, [SCRIPT, ref]]);

  const capRes = run(ref, 'capabilities', '--agent', 'claude');
  assert.equal(capRes.status, 0, capRes.stderr);
  // An extension provider that prints no worktree capability takes no --worktree.
  assert.deepEqual(JSON.parse(capRes.stdout), { permissionMode: true, plugins: false, worktreesBesideClone: false, terminalCommand: false, needsYou: false, limit: false, link: false, account: false, worktree: false, read: false, note: false });

  const startRes = run(ref, 'start', '--repo', '/tmp/r', '--branch', 'feat/1-test', '--brief-file', '/tmp/b', '--agent', 'claude');
  assert.equal(startRes.status, 0, startRes.stderr);
  assert.deepEqual(JSON.parse(startRes.stdout), { job: 'ext-job-1', worktree: '/tmp/wt-1', branch: 'feat/1-eu-west' });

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
  assert.equal(largeParsed.reason.length, 131072);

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

  // Output failing core's session schema fails closed with exit 2 and empty stdout, a field the schema lacks too.
  for (const job of ['bad-schema', 'extra-field']) {
    const badSchema = run(ref, 'status', job);
    assert.equal(badSchema.status, 2);
    assert.equal(badSchema.stdout, '');
    assert.match(badSchema.stderr, /failed schema/);
  }

  // 3. Invalid capabilities object fails closed with exit 2 and empty stdout.
  const badCapRef = installSessionProvider('console.log(JSON.stringify({ permissionMode: true }));\n', { id: 'bad-cap', provider: 'p', env });
  const badCapRes = run(badCapRef, 'capabilities', '--agent', 'claude');
  assert.equal(badCapRes.status, 2);
  assert.equal(badCapRes.stdout, '');
  assert.match(badCapRes.stderr, /failed schema/);

  // 4. Unapproved extension does not execute.
  const unapprovedMarker = join(root, 'unapproved-ran');
  const unapprovedRef = installSessionProvider(`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(unapprovedMarker)}, 'ran'); console.log('{}');\n`, { id: 'unapproved-ext', provider: 'p', approved: false, env });
  const unapprovedRes = run(unapprovedRef, 'status', 'j1');
  assert.equal(unapprovedRes.status, 2);
  assert.equal(existsSync(unapprovedMarker), false);

  // 5. Another capability (notify) does not execute as a session provider.
  const wrongCapMarker = join(root, 'wrongcap-ran');
  const wrongCapRef = installSessionProvider(`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(wrongCapMarker)}, 'ran'); console.log('{}');\n`, { id: 'notify-ext', provider: 'p', capability: 'notify', env });
  const wrongCapRes = run(wrongCapRef, 'status', 'j1');
  assert.equal(wrongCapRes.status, 2);
  assert.match(wrongCapRes.stderr, /has capability notify, not session/);
  assert.equal(existsSync(wrongCapMarker), false);

  // 6. A tampered working tree fails closed without spawning; ext run has the other cases of the same check (packages/extensions/test).
  rmSync(probeFile, { force: true });
  const extDir = join(store, 'cloud-ext');
  const origFile = readFileSync(join(extDir, 'bin', 'provider.mjs'), 'utf8');
  writeFileSync(join(extDir, 'bin', 'provider.mjs'), `${origFile}// tampered\n`);
  assert.equal(run(ref, 'status', 'ext-job-1').status, 2);
  assert.equal(existsSync(probeFile), false);
  writeFileSync(join(extDir, 'bin', 'provider.mjs'), origFile);

  // 7. Timeout and output cap enforcement via runExtensionProvider.
  const limitRef = installSessionProvider(`const sub = process.argv[3];
if (sub === 'slow') { setTimeout(() => console.log('{}'), 10000); }
else if (sub === 'big') { process.stdout.write(JSON.stringify({ data: 'x'.repeat(2048) })); }
`, { id: 'limit-ext', provider: 'p', env });
  assert.equal(limitRef, 'limit-ext/p');
  await assert.rejects(() => runExtensionProvider(store, 'limit-ext', 'p', 'session', ['status', 'slow'], { timeoutMs: 150, env }), /timed out/);
  await assert.rejects(() => runExtensionProvider(store, 'limit-ext', 'p', 'session', ['status', 'big'], { maxOutputBytes: 128, env }), /output exceeded/);
  // A subcommand core's schema does not name never runs.
  await assert.rejects(() => runExtensionProvider(store, 'limit-ext', 'p', 'session', ['big'], { env }), /a session provider has no subcommand big/);

  // 8. Symlinked executable in approved commit fails closed without running.
  const symStoreRoot = join(root, 'sym-state');
  const symStore = join(symStoreRoot, 'cedarloom', 'extensions');
  const symExtDir = join(symStore, 'sym-ext');
  mkdirSync(join(symExtDir, 'bin'), { recursive: true });
  const outsideScript = join(root, 'outside.sh');
  const symMarker = join(root, 'sym-ran');
  writeFileSync(outsideScript, `#!/bin/sh\necho ran > ${JSON.stringify(symMarker)}\necho '{}'\n`);
  chmodSync(outsideScript, 0o755);
  symlinkSync(outsideScript, join(symExtDir, 'bin', 'run.sh'));
  const symManifest = { schemaVersion: 1, id: 'sym-ext', version: '1.0.0', description: 'Symlink exec.', providers: [{ name: 'p', capability: 'session', argv: ['bin/run.sh'] }] };
  writeFileSync(join(symExtDir, 'cedarloom-extension.json'), JSON.stringify(symManifest));
  const gitSym = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=T', '-c', 'user.email=t@t', ...args], { cwd: symExtDir, encoding: 'utf8' }).trim();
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

// The caller waits without its event loop, so the tracker is a process of its own. Each answer's last bytes are the login it got.
const TRACKER = `require('node:http').createServer((q, r) => {
  const png = Buffer.from('89504e470d0a1a0a', 'hex'), login = Buffer.from(q.headers.authorization ?? 'none');
  const n = q.url.slice(-2);
  if (n === '02') { r.writeHead(302, { location: '/storage/2' }); r.end(); return; }
  if (n === '03') { r.writeHead(200, { 'content-type': 'image/png' }); r.end('<script>alert(1)</script>'); return; }
  if (n === '04') { r.writeHead(200, { 'content-type': 'image/png' }); r.end(Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)])); return; }
  if (n === '05') { r.writeHead(404); r.end(); return; }
  if (n === '06') { r.writeHead(302, { location: 'http://localhost:1/x' }); r.end(); return; }
  r.end(Buffer.concat([png, login]));
}).listen(0, '127.0.0.1', function () { console.log(this.address().port); });`;

test("pictures of a ticket: an upload on the tracker's own host becomes a file, any other is left out and named, and the login reaches that host alone", async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pictures-')), before = { ...process.env };
  const server = spawn(process.execPath, ['-e', TRACKER], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { server.kill(); process.env = before; rmSync(root, { recursive: true, force: true }); });
  const [port] = await once(server.stdout, 'data') as [Buffer];
  const base = `http://127.0.0.1:${port.toString().trim()}`;
  Object.assign(process.env, { GITEA_HOST: base, GITEA_TOKEN: 'secret' });
  const { issues } = hosted({ repository: 'github', issues: 'gitea' });
  const upload = (n: number) => `/attachments/00000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`;
  const folder = join(root, 'out');
  const text = [`![a [1]](${upload(1)})`, `<img width="9" src="${base}${upload(2)}" />`, `![](https://evil.example${upload(1)})`, ...[3, 4, 5, 6].map((n) => `![](${upload(n)})`), `[no picture](${upload(7)}) ![again](${upload(1)})`].join('\n');
  assert.deepEqual(loadPictures(issues, 'o/r', text, folder), [
    { link: upload(1), file: join(folder, 'picture-1.png') },
    { link: `${base}${upload(2)}`, file: join(folder, 'picture-2.png') },
    { link: `https://evil.example${upload(1)}`, why: "it is no upload on the tracker's own host" },
    { link: upload(3), why: 'its content is no PNG, JPEG, GIF or WebP image' },
    { link: upload(4), why: 'it holds more than 5 MB' },
    { link: upload(5), why: 'HTTP 404' },
    { link: upload(6), why: 'its host redirects to an address without https' },
  ]);
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  assert.deepEqual(readFileSync(join(folder, 'picture-1.png')), Buffer.concat([png, Buffer.from('token secret')]));
  assert.deepEqual(readFileSync(join(folder, 'picture-2.png')), Buffer.concat([png, Buffer.from('none')]));
  assert.equal(existsSync(join(folder, 'picture-3.png')), false);

  // Each link reaches the tracker whole; a label nothing defines names no picture.
  const links = ['![shot][S]', '![b][]', '![c]', '![d][none]', '![e](</uploads/e (1).png>)', '![f](/uploads/f(1).png "title")', '', '[s]: /uploads/a.png', '> [b]: </uploads/b(1).png>', '[c]:', '  /uploads/c.png', '[s]: /uploads/second.png'].join('\n');
  assert.deepEqual(loadPictures({ picture: () => null }, 'o/r', links, folder).map((p) => p.link), ['/uploads/a.png', '/uploads/b(1).png', '/uploads/c.png', '/uploads/e (1).png', '/uploads/f(1).png']);

  const many = loadPictures(issues, 'o/r', Array.from({ length: 11 }, (_, i) => `![](${upload(i + 10)})`).join('\n'), join(root, 'many'));
  assert.deepEqual([many.filter((p) => 'file' in p).length, many[10]], [10, { link: upload(20), why: 'a worker gets 10 pictures at most' }]);
  assert.deepEqual(loadPictures(issues, 'o/r', `![](${upload(1)})`, null), [{ link: upload(1), why: 'the session provider gives its workers no folder to read' }]);
});

test('pictures of a ticket: each tracker takes a link of its own host alone, and sends its login nowhere else', (t) => {
  const before = { ...process.env };
  t.after(() => { process.env = before; });
  for (const name of ['GH_HOST', 'GITLAB_HOST', 'GITLAB_SUBFOLDER', 'LINEAR_HOST', 'AZURE_DEVOPS_ORG_URL']) delete process.env[name];
  Object.assign(process.env, { GITLAB_TOKEN: 'gl', LINEAR_API_KEY: 'lin', AZURE_DEVOPS_EXT_PAT: 'az' });
  const id = '00000000-0000-0000-0000-000000000001', secret = '0123456789abcdef0123456789abcdef';
  const signed = `https://private-user-images.githubusercontent.com/1/2-${id}.png?jwt=x`;
  const of = (issues: string, run: (args: string[]) => string = () => { throw new Error('no call'); }) => hosted({ repository: 'github', issues }, { issues: run }).issues;
  const github = `https://github.com/user-attachments/assets/${id}`;
  assert.deepEqual(of('github', (args) => (args.includes(`text=![](${github})`) ? `<a href="${signed}"><img src="${signed}"></a>` : '')).picture('o/r', github), { url: signed, headers: {} });
  assert.throws(() => of('github', () => `<img src="${github}">`).picture('o/r', github), /no signed link/);
  assert.deepEqual(of('gitlab').picture('g/p', `/uploads/${secret}/a.png`), { url: `https://gitlab.com/api/v4/projects/g%2Fp/uploads/${secret}/a.png`, headers: { 'PRIVATE-TOKEN': 'gl' } });
  assert.deepEqual(of('linear').picture('ENG', `https://uploads.linear.app/${id}/${id}`), { url: `https://uploads.linear.app/${id}/${id}`, headers: { Authorization: 'lin' } });
  assert.deepEqual(of('azure').picture('org/p/r', `https://dev.azure.com/org/p/_apis/wit/attachments/${id}?fileName=a.png`), { url: `https://dev.azure.com/org/p/_apis/wit/attachments/${id}?api-version=7.1`, headers: { Authorization: 'Basic OmF6' } });
  assert.equal(of('azure').picture('org/p/r', `/org/p/_apis/wit/attachments/${id}?fileName=a.png`)?.url, `https://dev.azure.com/org/p/_apis/wit/attachments/${id}?api-version=7.1`);
  for (const [issues, repo, link] of [
    ['github', 'o/r', `https://github.com.evil.example/user-attachments/assets/${id}`],
    ['github', 'o/r', `https://github.com@evil.example/user-attachments/assets/${id}`],
    ['github', 'o/r', 'https://github.com/o/other/raw/main/a.png'],
    ['gitlab', 'g/p', `https://gitlab.com.evil.example/uploads/${secret}/a.png`],
    ['gitlab', 'g/p', `//evil.example/uploads/${secret}/a.png`],
    ['linear', 'ENG', `https://uploads.linear.app.evil.example/${id}`],
    ['azure', 'org/p/r', `https://dev.azure.com/other/p/_apis/wit/attachments/${id}`],
    ['azure', 'org/p/r', `/other/p/_apis/wit/attachments/${id}`],
    ['azure', 'org/p/r', `//evil.example/org/p/_apis/wit/attachments/${id}`],
  ] as const) assert.equal(of(issues).picture(repo, link), null, link);
});

test('plain provider: a Codex and an Antigravity worker without a result file get one more turn on their session, in their mode and model, and no second one', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'session-nudge-'));
  stopAfter(t, root);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = clonedRepo(root), bin = join(root, 'bin'), brief = join(root, 'brief.md');
  mkdirSync(bin);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME: codexHome() };
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [SCRIPT, 'plain', ...args], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const id = '66666666-7777-8888-9999-aaaaaaaaaaaa';
  // Each fake prints the event of codex-cli 0.174.0 or agy 1.5.25 that names its session, and writes the result file in the second turn of a brief "once".
  for (const [agent, program, event, second] of [
    ['codex', 'codex', `{"type":"thread.started","thread_id":"${id}"}`, new RegExp(`^exec --json --dangerously-bypass-approvals-and-sandbox --dangerously-bypass-hook-trust -m some-model .*resume ${id} Your turn ended without \\.cedarloom/result\\.json\\.`)],
    ['antigravity', 'agy', `{"event":"init","conversation_id":"${id}"}`, new RegExp(`^--output-format stream-json --dangerously-skip-permissions --model some-model --conversation ${id} -p Your turn ended without \\.cedarloom/result\\.json\\.`)],
  ] as const) {
    for (const [text, status] of [['once', 'done'], ['never', 'failed']] as const) {
      const log = join(root, `${agent}-${text}`);
      writeFileSync(join(bin, program), `#!/bin/sh
${AGY_LISTS}
[ -e '${log}' ] && [ ${text} = once ] && echo '{"summary":"ok"}' > .cedarloom/result.json
echo "$*" | head -1 >> '${log}'
echo '${event}'
`, { mode: 0o755 });
      writeFileSync(brief, text);
      const { job } = run('start', '--sandbox', 'none', '--agent', agent, '--repo', repo, '--branch', 'main', '--brief-file', brief, '--permission-mode', 'bypassPermissions', '--model', 'some-model');
      let out = run('status', job);
      for (let i = 0; i < 100 && out.status === 'running'; i++) { await sleep(100); out = run('status', job); }
      assert.equal(out.status, status, agent);
      const runs = readFileSync(log, 'utf8').trim().split('\n');
      assert.equal(runs.length, 2, agent);
      assert.match(runs[1] ?? '', second);
    }
  }
});
