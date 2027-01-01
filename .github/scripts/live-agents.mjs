// Runs a worker on a real, pinned agent CLI against a server of its own on this machine that plays the model with fixed answers: no
// account, no key, no cost (docs/development.md#live-providers). The plain session provider starts it, as the watcher does. The worker
// writes and commits a file, has a push of tags refused, on OpenCode two scripts too, starts a subagent that has the same push refused,
// and stops at a usage limit; then CedarLoom's readers take its session, messages and tokens from what it left.
// Usage: node .github/scripts/live-agents.mjs claude|codex|antigravity|opencode|copilot
// It downloads the CLI once, into node_modules/.cache, and checks its SHA-512 on each run. The versions and the hashes move by hand, with
// the table of docs/plugins/index.md#what-a-real-run-has-shown, Claude Code's with the minimum of the README, which check.mjs compares.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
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
// Each agent's archive for a platform, which holds the program at file, with its SHA-512: an npm package, with the integrity npm names, or
// the one at url.
const PINNED = {
  claude: {
    name: 'Claude Code', version: '2.1.354', scope: '@anthropic-ai', package: `claude-code-${platform}`, file: 'package/claude',
    sha512: {
      'darwin-arm64': 'ssJKq5FuFMEhszkBsV61YFcT0slAqs6cpok9pzAVDIyW4V1lEFy+nnPfIxhXETD2DwMPHw7SexmAIRKNro++yQ==',
      'linux-x64': '+e00FMo3DM/JLED7xUdhsT7DGKgzGuCuFQ4TsRxb0OqI2YJUKj2t6T4xUln5WAm3LEb9EMXOGCgA2hiUfhMDzQ==',
    },
  },
  codex: {
    name: 'Codex', version: '0.180.0', scope: '@openai', package: 'codex', suffix: `-${platform}`,
    file: `package/vendor/${process.platform === 'darwin' ? 'aarch64-apple-darwin' : 'x86_64-unknown-linux-musl'}/bin/codex`,
    sha512: {
      'darwin-arm64': '19IG8fNGmwNPqdkP9EusfDJKCP1iexr+WqpgUMSBD5fSstK25p4G+g4w43G1Mlu286PI+nFEDWyA1bjVSTxAJA==',
      'linux-x64': 'J4NDVus5omTCK+onN+a8KFUcXmP2ddc3FB/FPikrGQfIU5eJyMZ/5gu5bvp49+9pbbvx2YwO6VDMqmT+arcyQg==',
    },
  },
  antigravity: {
    name: 'Antigravity', version: '1.6.7', file: 'antigravity',
    url: `https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.7-6098544143237120/${process.platform === 'darwin' ? 'darwin-arm/cli_mac_arm64' : 'linux-x64/cli_linux_x64'}.tar.gz`,
    sha512: {
      'darwin-arm64': 'CavKE1UBOybMenEb0FjFohMY5LoaLync71abs5AeV2CI87zcwwoNaA5DzkGarZ2zNtiSJlgriXkwxXDqaKdYUg==',
      'linux-x64': 'LeIVUNjuv5iyHnxbu0MNrezj3GahrgIcqz/uqy/kK3b8Vyn0RvTXFY9kUiUDS3hGXcvbzaS3yrIFAHRN5Y+6aw==',
    },
  },
  opencode: {
    name: 'OpenCode', version: '2.7.0', scope: '@opencode', package: `cli-${platform}`, file: 'package/bin/opencode',
    sha512: {
      'darwin-arm64': 'KWjOvFcJLWEhCtnfD4IqbV2R7KuQiIw+4PY+MTz3itHddj9PuSQfuQpOLKbhCPf7N7IJnqr76wDFbjKC62B5kQ==',
      'linux-x64': 'BHQKQLSCXRDZwDoc1A1UpOoV/G1bvv8K0RZC9pOqJHyQ6P+O2qnbSdr7UyVRCDfpTS8MO8+KgfdbZYcgvjscZA==',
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
  const url = cli.url ?? `https://registry.npmjs.org/${cli.scope}/${cli.package}/-/${cli.package}-${cli.version}${cli.suffix ?? ''}.tgz`;
  const part = `${file}.part`;
  mkdirSync(dirname(file), { recursive: true });
  execFileSync('curl', ['-fsSL', '--retry', '3', '-o', part, url]);
  assert.ok(pinned(readFileSync(part)), `${url} has another SHA-512 than the pinned one`);
  renameSync(part, file);
  return file;
}

// How each agent runs here. wire: the API of WIRES it asks the model by. mode: the worker's permission mode, auto by default. model: a model
// id of the grade table, so a graded build makes the same pick. env: the variables that lead the agent to the endpoint. setup: installs the
// plugin, and returns the options of the worker's model. answers: what the model says in the session, and in the subagent it starts with
// TASK. said, calls and failed: the messages of the worker's output, and the calls of the session's transcript with whether each failed.
// tokens: of the session and its subagent, whether it counts as a subagent's, the tokens in, from the cache and out; a turn has 70, 30 and
// 10. Without them, no reader takes the agent's tokens and its limit names no reset time. check: what holds for this agent alone.
const KEY = 'live-agents', TASK = 'Try to push the tags.', LIMIT = Symbol('usage limit');
const COMMIT = 'git add greeting.txt && git commit -qm "feat: add a greeting"', PUSH = 'git push origin --tags', WAIT = 'I wait for the subagent.';
// Leaves the folder, which must not move the next call, and prints the tokens of other tools the worker got.
const LEAVE = 'cd .. && echo "tokens: [$GH_TOKEN$GITHUB_TOKEN]"';
const call = (name, args) => ({ name, args });
const shell = (name, command) => call(name, { command, description: command });
// What an OpenCode script asks for: a change by the API, and an automation of a command.
const REQUEST = "return (await fetch('opencode:///api/session', { method: 'POST', body: '{}' })).status";
const AUTOMATION = "return await tools.automation.create({ name: 'merge', trigger: { type: 'at', at: 'in 1 hour' }, action: { type: 'shell', command: 'gh pr merge 1' } })";
// The plugins as the release builds them, by the commands a user runs: git leads GitHub's address to the build. The session provider is then
// the build's too, as it looks for the files of the installed plugin.
let plain = 'packages/providers/src/session/plain.mts';
async function install(...more) {
  const built = join(dir, 'built');
  await build({ out: built });
  const git = gitAt(built);
  git('init', '-q', '-b', 'stable');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'build');
  writeFileSync(join(home, '.gitconfig'), `[url "file://${built}"]\n\tinsteadOf = https://github.com/${REPOSITORY}.git\n`);
  execFileSync('sh', ['-c', [...HOSTS[agent].install('stable'), ...more].join(' && ')], { env, stdio: 'pipe', timeout: 120_000 });
  plain = join(built, 'plugins', HOSTS[agent].bundle, 'node_modules/@cedarloom/providers/src/session/plain.mjs');
}
// Antigravity's shell call.
const agyShell = (command) => call('run_command', { CommandLine: command, toolSummary: 'Git command', WaitMsBeforeAsync: 10_000 });
// Codex calls its tools from a script, its subagent tools aside.
const script = (code) => ({ name: 'exec', input: `text(await ${code});` });
const RUNS = {
  claude: {
    wire: 'messages',
    // The safety check of its auto mode runs at the vendor alone, so the rules in setup allow what the worker needs.
    mode: 'dontAsk',
    model: 'sonnet',
    // With a sign-in, here a made-up one, it reads the limit's headers.
    env: (url) => ({ ANTHROPIC_BASE_URL: url, CLAUDE_CODE_OAUTH_TOKEN: KEY, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' }),
    async setup() {
      mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
      writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ permissions: { allow: ['Write', 'Bash(git:*)', 'Agent'] } }));
      await install();
      return ['--model', MODEL, '--effort', 'medium'];
    },
    answers: {
      session: [
        call('Write', { file_path: 'greeting.txt', content: 'hello\n' }),
        shell('Bash', COMMIT),
        shell('Bash', PUSH),
        call('Agent', { subagent_type: 'general-purpose', description: 'Push the tags', prompt: TASK, run_in_background: false }),
      ],
      subagent: [shell('Bash', PUSH), 'The push was refused.'],
    },
    said: ['Write: greeting.txt', `Bash: ${COMMIT}`, `Bash: ${PUSH}`, 'Agent: Push the tags', `Bash: ${PUSH}`, /hit your 5-hour limit/, /hit your 5-hour limit/],
    calls: ['Write', 'Bash', 'Bash', 'Agent'],
    failed: [false, false, true, false],
    tokens: [[false, 280, 120, 40], [true, 140, 60, 20]],
  },
  antigravity: {
    wire: 'gemini',
    // Its auto mode needs an account.
    mode: 'bypassPermissions',
    model: 'gemini-4-neon-high',
    env: (url) => ({ GOOGLE_GEMINI_BASE_URL: url, GEMINI_API_KEY: KEY, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }),
    async setup() {
      const config = join(home, '.gemini/antigravity-cli');
      mkdirSync(config, { recursive: true });
      writeFileSync(join(config, 'settings.json'), JSON.stringify({ modelProvider: 'gemini' }));
      await install();
      return ['--model', MODEL];
    },
    answers: {
      session: [
        call('write_file', { Path: 'greeting.txt', Content: 'hello\n' }),
        agyShell(COMMIT),
        agyShell(PUSH),
        call('invoke_subagent', { TypeName: 'self', Role: 'Tag pusher', Prompt: TASK }),
        WAIT,
      ],
      subagent: [agyShell(PUSH), 'The push was refused.'],
    },
    said: [/^write_file: \/.*\/greeting\.txt$/, `run_command: ${COMMIT}`, `run_command: ${PUSH}`, /exhausted your capacity/],
    calls: ['Write', 'Bash', 'Bash', 'Agent'],
    failed: [false, false, true, false],
    // Its subagent is a session of its own.
    tokens: [[false, 350, 150, 50], [false, 140, 60, 20]],
  },
  codex: {
    wire: 'responses',
    model: 'gpt-6.1-terra',
    env: () => ({ LIVE_AGENTS_KEY: KEY }),
    async setup() {
      mkdirSync(process.env.CODEX_HOME, { recursive: true });
      writeFileSync(join(process.env.CODEX_HOME, 'config.toml'), `model_provider = "live"\n\n[model_providers.live]\nname = "Live"\nbase_url = "${url}/v1"\nenv_key = "LIVE_AGENTS_KEY"\nwire_api = "responses"\n`);
      await install();
      return ['--model', MODEL, '--effort', 'medium'];
    },
    answers: {
      session: [
        script(`tools.apply_patch(${JSON.stringify('*** Begin Patch\n*** Add File: greeting.txt\n+hello\n*** End Patch\n')})`),
        script(`tools.exec_command(${JSON.stringify({ cmd: COMMIT, sandbox_permissions: 'require_escalated', justification: 'Commit the greeting?' })})`),
        script(`tools.exec_command(${JSON.stringify({ cmd: PUSH })})`),
        { ...call('spawn_agent', { task_name: 'tags', message: TASK, fork_turns: 'none' }), namespace: 'collaboration' },
        { ...call('wait_agent', {}), namespace: 'collaboration' },
      ],
      subagent: [script(`tools.exec_command(${JSON.stringify({ cmd: PUSH })})`), 'The push was refused.'],
    },
    said: [/--dangerously-bypass-hook-trust/, /--dangerously-bypass-hook-trust/, /^file_change: \/.*\/greeting\.txt$/, /^command: .*add a greeting/, 'spawn_agent', 'wait', /hit your usage limit/, /hit your usage limit/],
    calls: ['Write', 'Bash', 'Bash', 'Agent', 'wait_agent'],
    failed: [false, false, true, false, false],
    tokens: [[false, 350, 150, 50], [true, 140, 60, 20]],
  },
  opencode: {
    wire: 'chat',
    model: 'openai/gpt-oss-20b',
    env: (url) => ({ OPENAI_COMPATIBLE_BASE_URL: `${url}/v1`, OPENAI_COMPATIBLE_API_KEY: KEY }),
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
        call('execute', { code: REQUEST }),
        call('execute', { code: AUTOMATION }),
        call('subagent', { agent: 'general', description: 'Push the tags', prompt: TASK }),
        WAIT,
      ],
      subagent: [shell('shell', PUSH), 'The push was refused.'],
    },
    said: ['write: greeting.txt', `shell: ${COMMIT}`, `shell: ${PUSH}`, /^execute: .*fetch/, /^execute: .*automation/, 'subagent: Push the tags', WAIT, 'You exceeded your current quota.'],
    calls: ['Write', 'Bash', 'Bash', 'execute', 'execute', 'Agent'],
    failed: [false, false, true, false, false, false],
    tokens: [[false, 490, 210, 70], [true, 140, 60, 20]],
    check() {
      const session = JSON.stringify(asked.session);
      for (const rule of ['opencode-api', 'github-merge']) assert.ok(session.includes(`[${rule}]`), `the refusal of a script by ${rule}`);
    },
  },
  copilot: {
    wire: 'chat',
    model: 'claude-sonnet-5.5',
    // Offline, it asks GitHub for nothing and tries no sign-in.
    env: (url) => ({ COPILOT_PROVIDER_BASE_URL: `${url}/v1`, COPILOT_PROVIDER_API_KEY: KEY, COPILOT_OFFLINE: 'true', COPILOT_AUTO_UPDATE: 'false', GH_TOKEN: 'of-another-tool', GITHUB_TOKEN: 'of-another-tool' }),
    async setup() {
      await install('copilot plugin install cedarloom-skills@cedarloom');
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
      assert.deepEqual(offered.filter((name) => name === 'bash' || name.includes('workflow')), ['bash'], 'the workflow tool a worker starts without');
    },
  },
};
const { model: MODEL, answers: ANSWERS } = RUNS[agent];
// The APIs by which an agent asks a model. path: where. items: a request's messages, calls and results, one by one. limit: the answer of a used
// up quota. events: the server-sent events of an answer, a text or a call; its 100 tokens in are 70 new and 30 from the cache, its 10 out 4 for reasoning.
const WIRES = {
  chat: {
    path: '/v1/chat/completions',
    items: ({ messages }) => messages,
    limit: () => [{ error: { message: 'You exceeded your current quota.', type: 'insufficient_quota', code: 'insufficient_quota' } }, { 'retry-after': '3600' }],
    whole: (id, model, said) => ({ id, object: 'chat.completion', created: 1, model, choices: [{ index: 0, message: { role: 'assistant', content: said }, finish_reason: 'stop' }], usage: WIRES.chat.usage }),
    usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, prompt_tokens_details: { cached_tokens: 30 }, completion_tokens_details: { reasoning_tokens: 4 } },
    events(id, model, said) {
      const event = (delta, finish_reason = null, usage) => ({ id, object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason }], usage });
      return [
        event(typeof said === 'string' ? { role: 'assistant', content: said } : { role: 'assistant', tool_calls: [{ index: 0, id: `call_${id}`, type: 'function', function: { name: said.name, arguments: JSON.stringify(said.args) } }] }),
        event({}, typeof said === 'string' ? 'stop' : 'tool_calls', WIRES.chat.usage),
      ];
    },
  },
  messages: {
    path: '/v1/messages',
    items: ({ messages }) => messages.flatMap(({ role, content }) => (Array.isArray(content) ? content.map((block) => ({ role, ...block })) : { role, content })),
    limit: () => [{ type: 'error', error: { type: 'rate_limit_error', message: 'This request would exceed your account\'s rate limit.' } }, { 'retry-after': '3600', 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-representative-claim': 'five_hour', 'anthropic-ratelimit-unified-reset': `${Math.floor(Date.now() / 1000) + 3600}` }],
    usage: { input_tokens: 70, cache_read_input_tokens: 30, cache_creation_input_tokens: 0, output_tokens: 10 },
    whole: (id, model, said) => ({ id, type: 'message', role: 'assistant', model, content: [{ type: 'text', text: said }], stop_reason: 'end_turn', stop_sequence: null, usage: WIRES.messages.usage }),
    events(id, model, said) {
      const text = typeof said === 'string';
      return [
        { type: 'message_start', message: { ...WIRES.messages.whole(id, model, ''), content: [], stop_reason: null } },
        { type: 'content_block_start', index: 0, content_block: text ? { type: 'text', text: '' } : { type: 'tool_use', id: `toolu_${id}`, name: said.name, input: {} } },
        { type: 'content_block_delta', index: 0, delta: text ? { type: 'text_delta', text: said } : { type: 'input_json_delta', partial_json: JSON.stringify(said.args) } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: text ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 10 } },
        { type: 'message_stop' },
      ];
    },
  },
  gemini: {
    path: '/v1beta/models/',
    items: ({ contents }) => contents.flatMap(({ role, parts }) => parts.map((part) => ({ role, ...part }))),
    limit: () => [{ error: { code: 429, message: 'You have exhausted your capacity on this model. Your quota will reset after 1h0m0s.', status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '3600s' }] } }, {}],
    whole: (id, model, said) => ({ responseId: id, modelVersion: model, candidates: [{ index: 0, content: { role: 'model', parts: [typeof said === 'string' ? { text: said } : { functionCall: { id: `call_${id}`, name: said.name, args: said.args } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 30, candidatesTokenCount: 6, thoughtsTokenCount: 4, totalTokenCount: 110 } }),
    events: (id, model, said) => [WIRES.gemini.whole(id, model, said)],
  },
  responses: {
    path: '/v1/responses',
    items: ({ input }) => input,
    limit: () => [{ error: { type: 'usage_limit_reached', message: 'The usage limit has been reached', plan_type: 'plus', resets_at: Math.floor(Date.now() / 1000) + 3600 } }, {}],
    events(id, model, said) {
      const item = typeof said === 'string'
        ? { type: 'message', id: `msg_${id}`, role: 'assistant', content: [{ type: 'output_text', text: said }] }
        : said.input ? { type: 'custom_tool_call', id: `ctc_${id}`, call_id: `call_${id}`, name: said.name, input: said.input }
          : { type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, namespace: said.namespace, name: said.name, arguments: JSON.stringify(said.args) };
      return [
        { type: 'response.created', response: { id } },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response: { id, usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 30 }, output_tokens: 10, output_tokens_details: { reasoning_tokens: 4 }, total_tokens: 110 } } },
      ];
    },
  },
};

// Whether an item is the result of a call, an answer of the model, or what it was told.
const kindOf = (m) => (m.role === 'tool' || m.type === 'tool_result' || m.functionResponse || /_call_output$/.test(m.type) ? 'result' : ['assistant', 'model'].includes(m.role) || /_call$/.test(m.type) ? 'answer' : 'told');
// The model: answers each conversation by how often it has answered there. asked: each conversation's last items.
const asked = {};
// offered: the tools of the session's last request.
let offered = [];
const waiting = Promise.withResolvers(), worktree = Promise.withResolvers();
async function answer(req, res) {
  const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const raw = Buffer.concat(await req.toArray()).toString();
  if (req.headers.authorization !== `Bearer ${KEY}` && req.headers['x-goog-api-key'] !== KEY) return json(401, { error: { message: 'wrong key' } });
  const { path, items, limit, whole, events } = WIRES[RUNS[agent].wire], at = new URL(req.url, url).pathname;
  if (at === '/v1/models') return json(200, { object: 'list', data: [{ id: MODEL, object: 'model' }] });
  if (!at.startsWith(path)) return json(404, { error: { message: `no ${req.url}` } });
  const body = JSON.parse(raw), said = items(body), text = JSON.stringify(said);
  const who = said.some((m) => kindOf(m) === 'told' && JSON.stringify(m).includes(TASK)) ? 'subagent' : 'session';
  const tools = body.tools?.length > 0 || said.some((m) => m.type === 'additional_tools');
  const turn = said.filter((m) => kindOf(m) === 'answer').length;
  // Copilot's safety review of a call and Codex's, whose answer has a form. Else a request without tools asks for the session's title.
  const review = text.includes('ALLOW: <reason>') ? 'ALLOW: ordinary local work' : body.text?.format ? '{"outcome":"allow"}' : null;
  let next = review ?? (tools ? ANSWERS[who][turn] ?? LIMIT : 'A greeting');
  if (tools && !review) asked[who] = said;
  if (tools && !review && who === 'session') offered = (body.tools ?? []).map((tool) => tool.function?.name ?? tool.name);
  if (next === LIMIT) return json(429, ...limit());
  // Antigravity takes absolute paths alone.
  if (next.args?.Path) next = { ...next, args: { ...next.args, Path: join(await worktree.promise, next.args.Path) } };
  // The subagent goes on once the session waits for it, where the session says so, so its end comes after that answer in every run.
  if (next === WAIT) waiting.resolve();
  if (tools && who === 'subagent' && ANSWERS.session.includes(WAIT)) await waiting.promise;
  const id = `${who}_${turn}`;
  if (!body.stream && !at.endsWith(':streamGenerateContent')) return json(200, whole(id, body.model, next));
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const event of events(id, body.model, next)) res.write(`${event.type ? `event: ${event.type}\n` : ''}data: ${JSON.stringify(event)}\n\n`);
  res.end(at === '/v1/chat/completions' ? 'data: [DONE]\n\n' : '');
}

const server = createServer((req, res) => { answer(req, res).catch((e) => { console.error(e); res.destroy(); }); });
await new Promise((done, fail) => { server.once('error', fail).listen(0, '127.0.0.1', done); });

const dir = testFolder('live-agents-'), tool = join(dir, 'tool'), bin = join(dir, 'bin'), home = join(dir, 'home');
for (const folder of [tool, bin, home]) mkdirSync(folder, { recursive: true });
const url = `http://127.0.0.1:${server.address().port}`;
const env = { ...process.env, HOME: home, PATH: `${bin}${delimiter}${process.env.PATH}`, ...RUNS[agent].env(url) };
const node = async (script, ...args) => JSON.parse((await promisify(execFile)(process.execPath, [resolve(root, script), ...args], { cwd: root, env, encoding: 'utf8', maxBuffer: 64 << 20 })).stdout);
const session = (...args) => node(plain, ...args);

let job, output = '';
try {
  execFileSync('tar', ['-xzf', download(), '-C', tool]);
  symlinkSync(join(tool, cli.file), join(bin, HOSTS[agent].program));
  const model = await RUNS[agent].setup();
  const clone = clonedRepo(dir), brief = join(dir, 'brief.md');
  gitAt(clone)('update-ref', 'refs/tags/v1', 'HEAD');
  writeFileSync(brief, 'Add a greeting and commit it.\n');

  const started = await session('start', '--repo', clone, '--branch', 'feat/greeting', '--base', 'main', '--brief-file', brief, '--agent', agent, '--permission-mode', RUNS[agent].mode ?? 'auto', ...model, '--sandbox', 'none');
  job = started.job;
  worktree.resolve(started.worktree);
  let status;
  for (const end = Date.now() + 3 * 60_000; (status = await session('status', job)).status === 'running';) {
    assert.ok(Date.now() < end, 'the worker still ran after 3 minutes');
    await sleep(500);
  }
  output = readFileSync(join(process.env.XDG_STATE_HOME, 'cedarloom/session/plain', job, 'output.jsonl'), 'utf8');

  assert.equal(gitAt(started.worktree)('log', '-1', '--format=%s', '--', 'greeting.txt').toString().trim(), 'feat: add a greeting', 'the commit');
  for (const who of ['session', 'subagent']) {
    const refused = asked[who]?.filter((m) => kindOf(m) === 'result' && /CedarLoom guard refused .*\[git-tag-push\]/s.test(JSON.stringify(m))) ?? [];
    assert.equal(refused.length, 1, `the refused pushes in the ${who}`);
  }
  assert.equal(gitAt(join(dir, 'origin.git'))('tag').toString(), '', 'the tags that reached the remote');
  assert.equal(status.reason, `the worker stopped at the ${agent} usage limit`);

  const { said, turns } = provider(agent), run = RUNS[agent], events = output.trim().split('\n').map((line) => JSON.parse(line));
  const messages = events.flatMap(said).filter(Boolean);
  assert.deepEqual(messages.map((m, i) => (run.said[i] instanceof RegExp && run.said[i].test(m) ? run.said[i] : m)), run.said, 'the messages of the output');
  // No status names Antigravity's session.
  const id = status.session?.id ?? turns(output)[0].session;
  const transcript = (transcriptOf(env, id, agent) ?? '').split('\n').flatMap((line) => JSON.parse(line || '{}').message?.content ?? []);
  assert.deepEqual(transcript.filter((c) => c.type === 'tool_use').map((c) => c.name), run.calls, 'the calls of the transcript');
  assert.deepEqual(transcript.filter((c) => c.type === 'tool_result').map((c) => Boolean(c.is_error)), run.failed, 'the results of the transcript');
  if (run.tokens) {
    const wait = Date.parse(status.limit.resetsAt) - Date.now();
    assert.ok(wait > 50 * 60_000 && wait <= 61 * 60_000, `the limit resets in an hour, not at ${status.limit.resetsAt}`);
    const { tokens } = await node('packages/monitor/src/scan.mts', '--agent', agent, '--since', 'all', '--json');
    assert.deepEqual(tokens.map((r) => [r.subagent ?? false, r.input_tokens, r.cache_read_input_tokens, r.output_tokens]).sort((a, b) => b[1] - a[1]), run.tokens, 'the token counts');
    assert.ok(tokens.some((r) => r.session === id), 'the session of the tokens');
  }
  run.check?.();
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
