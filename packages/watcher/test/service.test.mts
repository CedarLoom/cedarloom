// The token of a repository on a host whose CLI keeps no login: the service reads it by reference, and one that lacks a right is the
// owner's step. The key of an open-model route is read by reference too, for the route check and OpenCode workers alone. The host is a server of its own process, as the watcher asks it while it blocks.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { codexHome } from '../../shared/test/codex-home.mts';
import { linkGit } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { memory } from './poll-memory.mts';

const WATCHER = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'service-token-'));
const bin = join(root, 'bin'), asked = join(root, 'asked'), port = join(root, 'port'), token = join(root, 'token');
for (const folder of [bin, join(root, 'config', 'cedarloom'), join(root, 'state', 'cedarloom', 'watcher')]) mkdirSync(folder, { recursive: true });
writeFileSync(token, 'planted-token\n', { mode: 0o600 });
// Lists one open model to the planted model key. Of the API it answers the login alone: every other request lacks the right write:repository, as Gitea says it.
const server = spawn(process.execPath, ['-e', `const { appendFileSync, renameSync, writeFileSync } = require('node:fs');
const s = require('node:http').createServer((req, res) => {
  appendFileSync(process.argv[1], req.headers.authorization + ' ' + req.method + ' ' + req.url + '\\n');
  if (req.url === '/v1/models') {
    res.writeHead(req.headers.authorization === 'Bearer planted-model-key' ? 200 : 401, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b' }] }));
  }
  const user = req.url === '/api/v1/user';
  res.writeHead(user ? 200 : 403, { 'content-type': 'application/json' });
  res.end(JSON.stringify(user ? { id: 1, login: 'me' } : { message: 'token does not have at least one of required scope(s), required=[write:repository], token scope=read:user' }));
}).listen(0, '127.0.0.1', () => { writeFileSync(process.argv[2] + '.new', String(s.address().port)); renameSync(process.argv[2] + '.new', process.argv[2]); });`, asked, port], { stdio: 'ignore' });
after(() => { server.kill(); });
for (let i = 0; !existsSync(port) && i < 1500; i++) await sleep(20);
const host = `http://127.0.0.1:${readFileSync(port, 'utf8')}`;
const config = (workers: object, more: object = {}) => {
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ workerPermissionMode: 'acceptEdits', providers: { repository: 'gitea', issues: 'gitea' }, repos: { 'acme/app': { workMode: 'watch' } }, workers, ...more }));
};
const folders = { HOME: root, XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') };

test('watcher: start names a provider\'s token the service would lack and loads nothing, and with a reference its service file holds no token', () => {
  for (const kind of ['launchd', 'systemd']) {
    const fakes = join(root, kind), calls = join(root, `${kind}-calls`);
    mkdirSync(fakes);
    const fake = (name: string, text: string) => { writeFileSync(join(fakes, name), `#!/bin/sh\necho "${name} $*" >> '${calls}'\n${text}\n`, { mode: 0o755 }); };
    fake('launchctl', kind === 'launchd' ? 'case "$*" in "print gui/"*/*) echo "Bad request." >&2; exit 113;; esac' : 'exit 1');
    fake('systemctl', 'case "$*" in *" show "*) echo LoadState=not-found;; esac');
    fake('loginctl', 'echo yes');
    // The session that runs start has the token, which the service does not get.
    const start = () => spawnSync(process.execPath, [WATCHER, 'start'], { env: { ...folders, PATH: `${fakes}:/usr/bin:/bin`, GITEA_HOST: host, GITEA_TOKEN: 'planted-token' }, encoding: 'utf8' });
    config({});
    const refused = start();
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /not started: GITEA_TOKEN .*cedarloom config set workers\.tokens\.gitea /);
    assert.doesNotMatch(readFileSync(calls, 'utf8'), /bootstrap|enable/);
    config({ tokens: { gitea: { file: token } } });
    const started = start();
    assert.equal(started.status, 0, started.stderr);
    const file = readFileSync(JSON.parse(started.stdout).service, 'utf8');
    assert.ok(file.includes(host), file);
    assert.doesNotMatch(file, /planted-token|GITEA_TOKEN/);
  }
});

test('watcher: a poll reads the token by its reference, and a 403 that names a right is one step of the owner\'s, after which no poll asks the host for that repository again', async () => {
  linkGit(bin);
  delete process.env['GITEA_TOKEN'];
  Object.assign(process.env, folders, { PATH: `${bin}:/usr/bin:/bin`, GITEA_HOST: host });
  config({ tokens: { gitea: { file: token } } });
  const { cycle } = await import('../src/poll/cycle.mts');
  // Only the API's: another program of the machine may look at a port that opens.
  const kept = memory(), requests = () => readFileSync(asked, 'utf8').split('\n').filter((r) => r.includes(' /api/v1/'));
  const poll = async () => {
    const lines: string[] = [], log = console.log;
    console.log = (line) => lines.push(String(line));
    try { return { unread: (await cycle(kept)).unread, steps: lines.filter((l) => l.includes('lacks the right')) }; } finally { console.log = log; }
  };
  const first = await poll();
  assert.equal(first.steps.filter((l) => l.includes('GITEA_TOKEN rights: the token in GITEA_TOKEN lacks the right write:repository')).length, 1, first.steps.join('\n'));
  assert.ok(requests().length > 0 && requests().every((r) => r.startsWith('token planted-token ')), requests().join('\n'));
  const before = requests().length;
  assert.deepEqual([await poll(), await poll()], [{ unread: [], steps: [] }, { unread: [], steps: [] }]);
  assert.equal(requests().length, before);
});

test('watcher: a token near its end is read again without a restart, and a refused one once', async () => {
  delete process.env['AZURE_DEVOPS_EXT_PAT'];
  Object.assign(process.env, folders);
  const program = join(root, 'entra'), next = join(root, 'next'), runs = join(root, 'runs');
  writeFileSync(program, `#!/bin/sh\necho run >> '${runs}'\ncat '${next}'\n`, { mode: 0o755 });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ providers: { repository: 'azure', issues: 'azure' }, repos: { 'acme/web/app': { workMode: 'watch' } }, workers: { tokens: { azure: { command: [program] } } } }));
  const { loader } = await import('../src/common.mts');
  const { readTokens } = await import('../src/provider-tokens.mts');
  const { hosted } = await import('@cedarloom/providers/registry');
  const entra = (id: string, minutes: number) => [{ alg: 'RS256' }, { id, exp: Math.floor(Date.now() / 1000) + minutes * 60 }, id].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
  const [ending, first, second, third] = [entra('ending', 3), entra('first', 60), entra('second', 60), entra('third', 60)] as const;
  const kept = memory();
  // What two polls leave after the command's next answer: the token held, and how often the command has run.
  const polls = (answer: string) => {
    writeFileSync(next, answer);
    for (let i = 0; i < 2; i++) readTokens(loader(), kept);
    return [process.env['AZURE_DEVOPS_EXT_PAT'], readFileSync(runs, 'utf8').split('\n').length - 1];
  };
  const refused = () => assert.throws(() => hosted({ repository: 'azure', issues: 'azure' }, { repository: () => JSON.stringify({ status: 401, headers: {}, body: '' }) }).repository.pullRequest('acme/web/app', 1), /HTTP 401/);
  writeFileSync(next, ending);
  readTokens(loader(), kept);
  assert.equal(process.env['AZURE_DEVOPS_EXT_PAT'], ending);
  assert.deepEqual(polls(first), [first, 2]);
  refused();
  assert.deepEqual(polls(second), [second, 3]);
  refused();
  assert.deepEqual(polls(third), [second, 3]);
});

test('watcher: the route check reads a model key by its reference, and an OpenCode worker gets it with the address while a worker on another agent and the watcher\'s own environment do not', async () => {
  const key = join(root, 'model-key'), clis = join(root, 'clis'), openDir = join(root, 'opencode'), origin = join(root, 'origin'), repo = join(root, 'repo'), brief = join(root, 'brief.md');
  for (const folder of [clis, openDir, origin]) mkdirSync(folder);
  writeFileSync(key, 'planted-model-key\n', { mode: 0o600 });
  writeFileSync(brief, 'the brief');
  writeFileSync(join(openDir, 'opencode.json'), JSON.stringify({ plugins: [fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url))] }));
  linkGit(clis);
  symlinkSync(process.execPath, join(clis, 'node'));
  // Each CLI writes its environment, then a result; OpenCode first answers the start's version check.
  for (const name of ['opencode', 'codex']) writeFileSync(join(clis, name), `#!/bin/sh\n${name === 'opencode' ? '[ "$1" = --version ] && { echo 2.3.0; exit 0; }\n' : ''}env > '${join(root, name)}.new' && mv '${join(root, name)}.new' '${join(root, name)}-env'\nmkdir -p .cedarloom && echo '{"pr":null,"summary":"s","followUps":[]}' > .cedarloom/result.json\n`, { mode: 0o755 });
  initRepo(origin);
  spawnSync('git', ['clone', '-q', origin, repo]);
  Object.assign(process.env, folders, { PATH: `${clis}:/usr/bin:/bin`, OPENCODE_CONFIG_DIR: openDir, CODEX_HOME: codexHome() });
  config({ models: { 'openai-compatible': { baseUrl: `${host}/v1`, file: key } } }, { agents: ['claude', 'codex', 'opencode'] });
  const [{ withOpen }, { loader }] = await Promise.all([import('../src/starts.mts'), import('../src/common.mts')]);
  assert.deepEqual(withOpen({ grade: 'fast', candidates: [] }, loader()), [{ agent: 'opencode', model: 'openai-compatible/openai/gpt-oss-20b' }]);
  const plain = fileURLToPath(new URL('../../providers/src/session/plain.mts', import.meta.url));
  const envOf = async (agent: string, model: string) => {
    const started = spawnSync(process.execPath, [plain, 'start', '--sandbox', 'none', '--agent', agent, '--repo', repo, '--branch', 'main', '--brief-file', brief, '--permission-mode', 'auto', '--model', model], { encoding: 'utf8' });
    assert.equal(started.status, 0, started.stderr);
    for (let i = 0; !existsSync(join(root, `${agent}-env`)) && i < 1500; i++) await sleep(20);
    return readFileSync(join(root, `${agent}-env`), 'utf8').split('\n').filter((line) => line.startsWith('OPENAI_COMPATIBLE_') || line.includes('planted-model-key')).sort();
  };
  assert.deepEqual(await envOf('opencode', 'openai-compatible/openai/gpt-oss-20b'), ['OPENAI_COMPATIBLE_API_KEY=planted-model-key', `OPENAI_COMPATIBLE_BASE_URL=${host}/v1`]);
  assert.deepEqual(await envOf('codex', 'gpt-x'), []);
  assert.doesNotMatch(JSON.stringify(process.env), /planted-model-key/);
});
