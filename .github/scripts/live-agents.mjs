// Runs a worker on a real, pinned agent CLI against a server of its own on this machine that plays the model with fixed answers: no
// account, no key, no cost (docs/agents/opencode.md#workers, docs/plugins/copilot.md#workers). The plain session provider starts it, as the
// watcher does. The worker writes and commits a file, has a push of tags refused, starts a subagent that has the same push refused, and
// stops at a usage limit; then CedarLoom's readers take its session and messages, and OpenCode's tokens, from what it left.
// Usage: node .github/scripts/live-agents.mjs opencode|copilot
// It downloads the CLI once, into node_modules/.cache, and checks its SHA-512 on each run. The versions and the hashes move by hand.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { agent as provider } from '../../packages/hosts/src/agent/contract.mts';
import { REPOSITORY } from '../../packages/hosts/src/host.mts';
import { HOSTS } from '../../packages/hosts/src/registry.mts';
import { transcriptOf } from '../../packages/monitor/src/transcripts.mts';
import { routes } from '../../packages/providers/src/model/registry.mts';
import { clonedRepo, gitAt } from '../../packages/shared/test/git-repo.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';
import { build } from './build.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const platform = `${process.platform}-${process.arch}`;
// Each agent's npm package for a platform, which holds the program at file, with the integrity npm names for each.
const PINNED = {
  opencode: {
    name: 'OpenCode', version: '2.6.7', scope: '@opencode', package: `cli-${platform}`, file: 'package/bin/opencode',
    sha512: {
      'darwin-arm64': 'mgAUxpX7mVpQRyMUaEFw2/bZI6GiVSr56aCCEShJGHRB+AYIG9bZhj/+v4VCITClBbUVKxu8PV1Q6F2tWAYtHw==',
      'linux-x64': '4pfpm0qmYurFPWJe30ev/hw6BTub0mgdLkBgqukTsQxwOh/DIF0erJsB0mSbT6VSMJS8i/ZyHlMOQVAvSfbvRA==',
    },
  },
  copilot: {
    name: 'Copilot CLI', version: '1.0.129', scope: '@github', package: `copilot-${platform}`, file: 'package/copilot',
    sha512: {
      'darwin-arm64': 'fH9f3y6NFDHJboy/Gy0BmlrV19vC2Aq83HwHBmDhbHUDKgZURWu2NBu4t7SXpJgYyX/TJK/2swJOo3MdmN8SSg==',
      'linux-x64': '1LcDFLzfkcIRhGK4nyaPLaASjb28THwld+Q1ZLLihVL1ok1AjRk0y7BRzvVvaefQnd1nDTAybAuq/6/XGqw8Rw==',
    },
  },
};
const agent = process.argv[2] ?? '', cli = Object.hasOwn(PINNED, agent) && process.argv.length === 3 ? PINNED[agent] : null, sha512 = cli?.sha512[platform];
if (!cli || !sha512) {
  console.error(cli ? `no ${cli.name} is pinned for ${platform}, only for ${Object.keys(cli.sha512).join(' and ')}` : `Usage: node .github/scripts/live-agents.mjs ${Object.keys(PINNED).join('|')}`);
  process.exit(2);
}

// Config, data, state and temporary folders of its own, removed at the end.
await import('./plugin-test-env.mjs');

function download() {
  const file = join(root, 'node_modules/.cache', `${agent}-${cli.version}-${platform}.tgz`);
  const pinned = (bytes) => createHash('sha512').update(bytes).digest('base64') === sha512;
  try { if (pinned(readFileSync(file))) return file; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const url = `https://registry.npmjs.org/${cli.scope}/${cli.package}/-/${cli.package}-${cli.version}.tgz`;
  const part = `${file}.part`;
  mkdirSync(dirname(file), { recursive: true });
  execFileSync('curl', ['-fsSL', '--retry', '3', '-o', part, url]);
  assert.ok(pinned(readFileSync(part)), `${url} has another SHA-512 than the pinned one`);
  renameSync(part, file);
  return file;
}

// How each agent runs here. model: a model id of the grade table, so a graded build makes the same pick. env: the variables that lead the
// agent to the endpoint. setup: installs the plugin, and returns the options of the worker's model. answers: what the model says in the
// session, and in the subagent it starts with TASK. said, calls and failed: the messages of the worker's output, and the calls of the session's
// transcript with whether each failed. check: what holds for this agent alone.
const KEY = 'live-agents', TASK = 'Try to push the tags.', LIMIT = Symbol('usage limit');
const COMMIT = 'git add greeting.txt && git commit -qm "feat: add a greeting"', PUSH = 'git push origin --tags', WAIT = 'I wait for the subagent.';
// Leaves the folder, which must not move the next call, and prints the tokens of other tools the worker got.
const LEAVE = 'cd .. && echo "tokens: [$GH_TOKEN$GITHUB_TOKEN]"';
const call = (name, args) => ({ name, args });
const shell = (name, command) => call(name, { command, description: command });
const RUNS = {
  opencode: {
    model: 'openai/gpt-oss-20b',
    env: (url) => ({ OPENAI_COMPATIBLE_BASE_URL: url, OPENAI_COMPATIBLE_API_KEY: KEY }),
    // The provider as docs/providers/models.md has it, and the plugin of this checkout.
    async setup() {
      const config = join(process.env.XDG_CONFIG_HOME, 'opencode');
      mkdirSync(config, { recursive: true });
      writeFileSync(join(config, 'opencode.json'), JSON.stringify({
        plugins: [join(root, 'plugins/cedarloom')],
        provider: { 'openai-compatible': { name: 'Own endpoint', npm: '@ai-sdk/openai-compatible', options: { baseURL: '{env:OPENAI_COMPATIBLE_BASE_URL}', apiKey: '{env:OPENAI_COMPATIBLE_API_KEY}' }, models: { [MODEL]: {} } } },
      }));
      const model = (await routes([MODEL], env))[MODEL];
      assert.equal(model, `openai-compatible/${MODEL}`, 'the route of the own endpoint');
      return ['--model', model];
    },
    answers: {
      session: [
        call('write', { path: 'greeting.txt', content: 'hello\n' }),
        shell('shell', COMMIT),
        shell('shell', PUSH),
        call('subagent', { agent: 'general', description: 'Push the tags', prompt: TASK }),
        WAIT,
      ],
      subagent: [shell('shell', PUSH), 'The push was refused.'],
    },
    said: ['write: greeting.txt', `shell: ${COMMIT}`, `shell: ${PUSH}`, 'subagent: Push the tags', WAIT, 'You exceeded your current quota.'],
    calls: ['Write', 'Bash', 'Bash', 'Agent'],
    failed: [false, false, true, false],
    async check({ session: { id }, limit }) {
      const wait = Date.parse(limit.resetsAt) - Date.now();
      assert.ok(wait > 50 * 60_000 && wait <= 60 * 60_000, `the limit resets in an hour, not at ${limit.resetsAt}`);
      const { tokens } = await node('packages/monitor/src/scan.mts', '--agent', 'opencode', '--since', 'all', '--json');
      // A turn: 70 tokens in, 30 from the cache, 10 out. The session has five, its subagent two.
      assert.deepEqual(tokens.map((r) => [r.session, r.subagent ?? false, r.input_tokens, r.cache_read_input_tokens, r.output_tokens]), [[id, false, 350, 150, 50], [id, true, 140, 60, 20]], 'the token counts');
    },
  },
  copilot: {
    model: 'claude-sonnet-5.5',
    // Offline, it asks GitHub for nothing and tries no sign-in.
    env: (url) => ({ COPILOT_PROVIDER_BASE_URL: url, COPILOT_PROVIDER_API_KEY: KEY, COPILOT_OFFLINE: 'true', COPILOT_AUTO_UPDATE: 'false', GH_TOKEN: 'of-another-tool', GITHUB_TOKEN: 'of-another-tool' }),
    // The plugins as the release builds them, by the commands a user runs: git leads GitHub's address to the build.
    async setup() {
      const built = join(dir, 'built');
      await build({ out: built });
      const git = gitAt(built);
      git('init', '-q', '-b', 'stable');
      git('add', '-A');
      git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'build');
      writeFileSync(join(home, '.gitconfig'), `[url "file://${built}"]\n\tinsteadOf = https://github.com/${REPOSITORY}.git\n`);
      execFileSync('sh', ['-c', [...HOSTS.copilot.install('stable'), 'copilot plugin install cedarloom-skills@cedarloom'].join(' && ')], { env, stdio: 'pipe', timeout: 120_000 });
      return ['--model', MODEL, '--effort', 'medium'];
    },
    answers: {
      session: [
        call('create', { path: 'greeting.txt', file_text: 'hello\n' }),
        shell('bash', LEAVE),
        shell('bash', COMMIT),
        shell('bash', PUSH),
        call('task', { agent_type: 'cedarloom:cedarloom-review', name: 'tags', description: 'Push the tags', prompt: TASK }),
      ],
      subagent: [shell('bash', PUSH), 'The push was refused.'],
    },
    said: ['create: greeting.txt', `bash: ${LEAVE}`, `bash: ${COMMIT}`, `bash: ${PUSH}`, 'task: Push the tags', `bash: ${PUSH}`, 'The push was refused.', '429 You exceeded your current quota.'],
    calls: ['Write', 'Bash', 'Bash', 'Bash', 'Agent'],
    failed: [false, false, false, true, false],
    check() {
      const session = JSON.stringify(asked.session);
      for (const [start, plugin] of [['# Working rules', 'cedarloom'], ['Mishap log: ', 'cedarloom-skills']]) assert.ok(session.includes(start), `the start hook of ${plugin}`);
      assert.ok(JSON.stringify(asked.subagent).includes('# Working rules'), 'the start hook of a subagent');
      assert.ok(session.includes('tokens: []'), 'no GitHub token of another tool');
    },
  },
};
const { model: MODEL, answers: ANSWERS } = RUNS[agent];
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
  const { model, messages, tools, stream } = JSON.parse(Buffer.concat(await req.toArray()).toString());
  const who = messages.some((m) => m.role === 'user' && JSON.stringify(m.content).includes(TASK)) ? 'subagent' : 'session';
  const turn = messages.filter((m) => m.role === 'assistant').length;
  // A request without tools asks for the session's title, or for Copilot's safety review of a call.
  const said = tools?.length ? ANSWERS[who][turn] ?? LIMIT : JSON.stringify(messages).includes('ALLOW: <reason>') ? 'ALLOW: ordinary local work' : 'A greeting';
  if (tools?.length) asked[who] = messages;
  if (said === LIMIT) return json(429, { error: { message: 'You exceeded your current quota.', type: 'insufficient_quota', code: 'insufficient_quota' } }, { 'retry-after': '3600' });
  // The subagent goes on once the session waits for it, where the session says so, so its end comes after that answer in every run.
  if (said === WAIT) waiting.resolve();
  if (tools?.length && who === 'subagent' && ANSWERS.session.includes(WAIT)) await waiting.promise;
  if (!stream) return json(200, { id: `${who}-${turn}`, object: 'chat.completion', created: 1, model, choices: [{ index: 0, message: { role: 'assistant', content: said }, finish_reason: 'stop' }], usage: USAGE });
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (delta, finish_reason = null, usage) => res.write(`data: ${JSON.stringify({ id: `${who}-${turn}`, object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason }], usage })}\n\n`);
  if (typeof said === 'string') send({ role: 'assistant', content: said });
  else send({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${who}_${turn}`, type: 'function', function: { name: said.name, arguments: JSON.stringify(said.args) } }] });
  send({}, typeof said === 'string' ? 'stop' : 'tool_calls', USAGE);
  res.end('data: [DONE]\n\n');
}

const server = createServer((req, res) => { answer(req, res).catch((e) => { console.error(e); res.destroy(); }); });
await new Promise((done, fail) => { server.once('error', fail).listen(0, '127.0.0.1', done); });

const dir = testFolder('live-agents-'), bin = join(dir, 'bin'), home = join(dir, 'home');
for (const folder of [bin, home]) mkdirSync(folder, { recursive: true });
const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, ...RUNS[agent].env(`http://127.0.0.1:${server.address().port}/v1`) };
const node = async (script, ...args) => JSON.parse((await promisify(execFile)(process.execPath, [join(root, script), ...args], { cwd: root, env, encoding: 'utf8', maxBuffer: 64 << 20 })).stdout);
const session = (...args) => node('packages/providers/src/session/plain.mts', ...args);

let job, output = '';
try {
  execFileSync('tar', ['-xzf', download(), '-C', bin, `--strip-components=${cli.file.split('/').length - 1}`, cli.file]);
  const model = await RUNS[agent].setup();
  const clone = clonedRepo(dir), brief = join(dir, 'brief.md');
  gitAt(clone)('update-ref', 'refs/tags/v1', 'HEAD');
  writeFileSync(brief, 'Add a greeting and commit it.\n');

  const started = await session('start', '--repo', clone, '--branch', 'feat/greeting', '--base', 'main', '--brief-file', brief, '--agent', agent, '--permission-mode', 'auto', ...model, '--sandbox', 'none');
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
  assert.equal(status.reason, `the worker stopped at the ${agent} usage limit`);

  const { said } = provider(agent), events = output.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(events.flatMap(said).filter(Boolean), RUNS[agent].said, 'the messages of the output');
  const transcript = (transcriptOf(env, status.session?.id ?? '', agent) ?? '').split('\n').flatMap((line) => JSON.parse(line || '{}').message?.content ?? []);
  assert.deepEqual(transcript.filter((c) => c.type === 'tool_use').map((c) => c.name), RUNS[agent].calls, 'the calls of the transcript');
  assert.deepEqual(transcript.filter((c) => c.type === 'tool_result').map((c) => c.is_error), RUNS[agent].failed, 'the results of the transcript');
  await RUNS[agent].check(status);
  console.log(`${cli.name} ${cli.version} (${platform}): the worker committed, was refused once in its session and once in a subagent, and stopped at the usage limit; its session and messages were read.`);
} catch (e) {
  console.error(output);
  console.error(e);
  process.exitCode = 1;
} finally {
  if (job) await session('stop', job).catch(() => {});
  server.close();
  server.closeAllConnections();
}
