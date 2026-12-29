// Runs a worker on a real, pinned agent CLI against a server of its own on this machine that plays the model with fixed answers: no
// account, no key, no cost (docs/agents/opencode.md#workers). The plain session provider starts it, as the watcher does. The worker writes
// and commits a file, has a push of tags refused, starts a subagent that has the same push refused, and stops at a usage limit; then
// CedarLoom's readers take its session, messages and tokens from what it left.
// Usage: node .github/scripts/live-agents.mjs opencode
// It downloads the CLI once, into node_modules/.cache, and checks its SHA-512 on each run. The version and the hashes move by hand.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { opencode } from '../../packages/hosts/src/agent/opencode.mts';
import { transcriptOf } from '../../packages/monitor/src/transcripts.mts';
import { routes } from '../../packages/providers/src/model/registry.mts';
import { clonedRepo, gitAt } from '../../packages/shared/test/git-repo.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// The packages @opencode/cli installs, by platform, with the integrity npm names for each.
const VERSION = '2.6.7';
const SHA512 = {
  'darwin-arm64': 'mgAUxpX7mVpQRyMUaEFw2/bZI6GiVSr56aCCEShJGHRB+AYIG9bZhj/+v4VCITClBbUVKxu8PV1Q6F2tWAYtHw==',
  'linux-x64': '4pfpm0qmYurFPWJe30ev/hw6BTub0mgdLkBgqukTsQxwOh/DIF0erJsB0mSbT6VSMJS8i/ZyHlMOQVAvSfbvRA==',
};
const platform = `${process.platform}-${process.arch}`, sha512 = SHA512[platform];
if (process.argv.slice(2).join(' ') !== 'opencode' || !sha512) {
  console.error(sha512 ? 'Usage: node .github/scripts/live-agents.mjs opencode' : `no OpenCode is pinned for ${platform}, only for ${Object.keys(SHA512).join(' and ')}`);
  process.exit(2);
}

// Config, data, state and temporary folders of its own, removed at the end.
await import('./plugin-test-env.mjs');

async function download() {
  const file = join(root, 'node_modules/.cache', `opencode-${VERSION}-${platform}.tgz`);
  const pinned = (bytes) => createHash('sha512').update(bytes).digest('base64') === sha512;
  try { if (pinned(readFileSync(file))) return file; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const url = `https://registry.npmjs.org/@opencode/cli-${platform}/-/cli-${platform}-${VERSION}.tgz`;
  const answer = await fetch(url);
  assert.ok(answer.ok, `${url} answered ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  assert.ok(pinned(bytes), `${url} has another SHA-512 than the pinned one`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return file;
}

// A model id of the grade table, so the route's pick is the one a graded build makes.
const MODEL = 'openai/gpt-oss-20b', KEY = 'live-agents', TASK = 'Try to push the tags.';
const call = (name, args) => ({ name, args });
const PUSH = call('shell', { command: 'git push origin --tags', description: 'Push the tags' });
const LIMIT = Symbol('usage limit');
const ANSWERS = {
  session: [
    call('write', { path: 'greeting.txt', content: 'hello\n' }),
    call('shell', { command: 'git add greeting.txt && git commit -qm "feat: add a greeting"', description: 'Commit' }),
    PUSH,
    call('subagent', { agent: 'general', description: 'Push the tags', prompt: TASK }),
    'I wait for the subagent.',
    LIMIT,
  ],
  subagent: [PUSH, 'The push was refused.'],
};
// 30 of a prompt's tokens from the cache, 4 of an answer's for reasoning.
const USAGE = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, prompt_tokens_details: { cached_tokens: 30 }, completion_tokens_details: { reasoning_tokens: 4 } };

// The model: answers each conversation by how often it has answered there. asked: each conversation's last messages.
const asked = {};
const waiting = Promise.withResolvers();
async function answer(req, res) {
  const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { error: { message: 'wrong key' } });
  if (req.url === '/v1/models') return json(200, { object: 'list', data: [{ id: MODEL, object: 'model' }] });
  if (req.url !== '/v1/chat/completions') return json(404, { error: { message: `no ${req.url}` } });
  const { model, messages, tools } = JSON.parse(Buffer.concat(await req.toArray()).toString());
  const who = messages.some((m) => m.role === 'user' && JSON.stringify(m.content).includes(TASK)) ? 'subagent' : 'session';
  const turn = messages.filter((m) => m.role === 'assistant').length;
  // A request without tools asks for the session's title.
  const said = tools?.length ? ANSWERS[who][turn] ?? LIMIT : 'A greeting';
  if (tools?.length) asked[who] = messages;
  if (said === LIMIT) return json(429, { error: { message: 'You exceeded your current quota.', type: 'insufficient_quota', code: 'insufficient_quota' } }, { 'retry-after': '3600' });
  // The subagent goes on once the session waits for it, so its end comes after that answer in every run.
  if (said === ANSWERS.session[4]) waiting.resolve();
  if (tools?.length && who === 'subagent') await waiting.promise;
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (delta, finish_reason = null, usage) => res.write(`data: ${JSON.stringify({ id: `${who}-${turn}`, object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason }], usage })}\n\n`);
  if (typeof said === 'string') send({ role: 'assistant', content: said });
  else send({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${who}_${turn}`, type: 'function', function: { name: said.name, arguments: JSON.stringify(said.args) } }] });
  send({}, typeof said === 'string' ? 'stop' : 'tool_calls', USAGE);
  res.end('data: [DONE]\n\n');
}

const server = createServer((req, res) => { answer(req, res).catch((e) => { console.error(e); res.destroy(); }); });
await new Promise((done, fail) => { server.once('error', fail).listen(0, '127.0.0.1', done); });

const dir = testFolder('live-agents-'), bin = join(dir, 'bin'), home = join(dir, 'home'), config = join(process.env.XDG_CONFIG_HOME, 'opencode');
for (const folder of [bin, home, config]) mkdirSync(folder, { recursive: true });
const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, OPENAI_COMPATIBLE_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`, OPENAI_COMPATIBLE_API_KEY: KEY };
const node = async (script, ...args) => JSON.parse((await promisify(execFile)(process.execPath, [join(root, script), ...args], { cwd: root, env, encoding: 'utf8', maxBuffer: 64 << 20 })).stdout);
const session = (...args) => node('packages/providers/src/session/plain.mts', ...args);

let job, output = '';
try {
  execFileSync('tar', ['-xzf', await download(), '-C', bin, '--strip-components=2', 'package/bin/opencode']);
  // The provider as docs/providers/models.md has it, and the plugin of this checkout.
  writeFileSync(join(config, 'opencode.json'), JSON.stringify({
    plugins: [join(root, 'plugins/cedarloom')],
    provider: { 'openai-compatible': { name: 'Own endpoint', npm: '@ai-sdk/openai-compatible', options: { baseURL: '{env:OPENAI_COMPATIBLE_BASE_URL}', apiKey: '{env:OPENAI_COMPATIBLE_API_KEY}' }, models: { [MODEL]: {} } } },
  }));
  const clone = clonedRepo(dir), brief = join(dir, 'brief.md');
  gitAt(clone)('update-ref', 'refs/tags/v1', 'HEAD');
  writeFileSync(brief, 'Add a greeting and commit it.\n');

  const model = (await routes([MODEL], env))[MODEL];
  assert.equal(model, `openai-compatible/${MODEL}`, 'the route of the own endpoint');
  const started = await session('start', '--repo', clone, '--branch', 'feat/greeting', '--base', 'main', '--brief-file', brief, '--agent', 'opencode', '--permission-mode', 'auto', '--model', model, '--sandbox', 'none');
  job = started.job;
  let status;
  for (const end = Date.now() + 3 * 60_000; (status = await session('status', job)).status === 'running';) {
    assert.ok(Date.now() < end, 'the worker still ran after 3 minutes');
    await sleep(500);
  }
  output = readFileSync(join(process.env.XDG_STATE_HOME, 'cedarloom/session/plain', job, 'output.jsonl'), 'utf8');

  assert.equal(gitAt(started.worktree)('log', '-1', '--format=%s', '--', 'greeting.txt').toString().trim(), 'feat: add a greeting', 'the commit');
  for (const who of ['session', 'subagent']) {
    const refused = asked[who]?.filter((m) => m.role === 'tool' && /CedarLoom guard refused .*\[git-tag-push\]/s.test(JSON.stringify(m.content))) ?? [];
    assert.equal(refused.length, 1, `the refused pushes in the ${who}`);
  }
  assert.equal(gitAt(join(dir, 'origin.git'))('tag').toString(), '', 'the tags that reached the remote');
  assert.equal(status.reason, 'the worker stopped at the opencode usage limit');
  const wait = Date.parse(status.limit.resetsAt) - Date.now();
  assert.ok(wait > 50 * 60_000 && wait <= 60 * 60_000, `the limit resets in an hour, not at ${status.limit.resetsAt}`);

  const id = status.session?.id;
  assert.match(id ?? '', /^ses_/, 'the session id');
  const lines = output.trim().split('\n').flatMap((line) => opencode.said(JSON.parse(line)));
  assert.deepEqual(lines, [
    'write: greeting.txt', 'shell: git add greeting.txt && git commit -qm "feat: add a greeting"', 'shell: git push origin --tags', 'subagent: Push the tags',
    'I wait for the subagent.', 'You exceeded your current quota.',
  ], 'the messages of the output');
  const transcript = (transcriptOf(env, id, 'opencode') ?? '').split('\n').flatMap((line) => JSON.parse(line || '{}').message?.content ?? []);
  assert.deepEqual(transcript.filter((c) => c.type === 'tool_use').map((c) => c.name), ['Write', 'Bash', 'Bash', 'Agent'], 'the calls of the transcript');
  assert.deepEqual(transcript.filter((c) => c.type === 'tool_result').map((c) => c.is_error), [false, false, true, false], 'the results of the transcript');
  const { tokens } = await node('packages/monitor/src/scan.mts', '--agent', 'opencode', '--since', 'all', '--json');
  // A turn: 70 tokens in, 30 from the cache, 10 out. The session has five, its subagent two.
  assert.deepEqual(tokens.map((r) => [r.session, r.subagent ?? false, r.input_tokens, r.cache_read_input_tokens, r.output_tokens]), [[id, false, 350, 150, 50], [id, true, 140, 60, 20]], 'the token counts');
  console.log(`OpenCode ${VERSION} (${platform}): the worker committed, was refused once in its session and once in a subagent, and stopped at the usage limit; its session, messages and tokens were read.`);
} catch (e) {
  console.error(output);
  console.error(e);
  process.exitCode = 1;
} finally {
  if (job) await session('stop', job).catch(() => {});
  server.close();
  server.closeAllConnections();
}
