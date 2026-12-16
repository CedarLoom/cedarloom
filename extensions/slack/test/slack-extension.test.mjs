import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildStepMessage, escapeMrkdwn, parseOwnerSteps } from '../lib/blocks.mts';
import {
  childEnvWithoutSlackSecrets,
  deliverVerifiedAction,
  postOwnerSteps,
  postSlackResponseUrl,
  resolveProgram,
  sanitizeOutput,
  statusView,
} from '../lib/bridge.mts';
import { createSlackServer, extensionStoreDir, loadApprovedSettings } from '../lib/server.mts';
import {
  isValidQuestionId,
  isValidRepoTarget,
  parseResponseUrl,
  parseSettings,
  ReplayCache,
  signSlackRequest,
  verifyInteractionRequest,
  verifySlackSignature,
} from '../lib/verify.mts';

const EXT_CLI = fileURLToPath(new URL('../../../plugins/cedarloom/extensions/ext.mts', import.meta.url));
const QUESTION_CLI = fileURLToPath(new URL('../../../plugins/cedarloom/core/question.mts', import.meta.url));
const SLACK_EXT_DIR = fileURLToPath(new URL('..', import.meta.url));
const SERVER_BIN = fileURLToPath(new URL('../bin/server.mts', import.meta.url));

const BASE_SETTINGS = {
  channel: 'C0123456789',
  ownerSlackUserId: 'U0123456789',
  teamId: 'T0123456789',
  botTokenEnv: 'SLACK_BOT_TOKEN',
  signingSecretEnv: 'SLACK_SIGNING_SECRET',
};
const SECRET = 'test-slack-signing-secret-0123456789';
const BOT_TOKEN = 'xoxb-1234567890-test-token';
const RESPONSE_URL = 'https://hooks.slack.com/actions/T0123456789/12345/abcdef';
const NOW_MS = 1_750_000_000_000;
const NOW_TS = String(Math.floor(NOW_MS / 1000));

function makeInteractionBody(payload) {
  return `payload=${encodeURIComponent(JSON.stringify(payload))}`;
}

function validPayload(overrides = {}) {
  return {
    type: 'block_actions',
    response_url: RESPONSE_URL,
    user: { id: 'U0123456789', team_id: 'T0123456789', bot_id: null },
    channel: { id: 'C0123456789' },
    container: { type: 'message', channel_id: 'C0123456789' },
    team: { id: 'T0123456789' },
    actions: [
      {
        type: 'button',
        action_id: 'cedarloom_answer_B',
        value: JSON.stringify({ target: 'acme/site#42', letter: 'B', questionId: 'IC_kwDO123=' }),
      },
    ],
    ...overrides,
  };
}

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
    encoding: 'utf8',
  }).trim();
}

function installSlackExtension(root) {
  const repo = join(root, 'slack-repo');
  cpSync(SLACK_EXT_DIR, repo, {
    recursive: true,
    filter: (src) => !src.endsWith('/test') && !src.includes('/test/'),
  });
  chmodSync(join(repo, 'bin', 'slack.mts'), 0o755);
  chmodSync(join(repo, 'bin', 'server.mts'), 0o755);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init slack extension');
  const env = { ...process.env, HOME: root, XDG_STATE_HOME: join(root, 'state') };
  const add = spawnSync(process.execPath, [EXT_CLI, 'add', pathToFileURL(repo).href], { env, encoding: 'utf8' });
  assert.equal(add.status, 0, add.stderr);
  return { repo, env };
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

test('installs via cedarloom ext add, requires approval, lists slack in ext list --json, and runs status', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-slack-ext-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const { env } = installSlackExtension(root);
  assert.throws(() => loadApprovedSettings(env));

  const approve = spawnSync(process.execPath, [EXT_CLI, 'approve', 'slack', '--confirm', 'slack'], { env, encoding: 'utf8' });
  assert.equal(approve.status, 0, approve.stderr);

  const settingsFile = join(env.XDG_STATE_HOME, 'cedarloom', 'extensions', 'settings.json');
  writeFileSync(settingsFile, JSON.stringify({
    slack: { channel: 'C0123456789', 'owner-slack-user-id': 'U0123456789', 'team-id': 'T0123456789', 'bot-token-env': 'GITHUB_TOKEN' },
  }));
  const badEnv = spawnSync(process.execPath, [EXT_CLI, 'run', 'slack', 'status', '--json'], { env, encoding: 'utf8' });
  assert.notEqual(badEnv.status, 0);

  writeFileSync(settingsFile, JSON.stringify({
    slack: { channel: 'C0123456789', 'owner-slack-user-id': 'U0123456789', 'team-id': 'T0123456789' },
  }));
  assert.deepEqual(loadApprovedSettings(env), BASE_SETTINGS);

  const list = spawnSync(process.execPath, [EXT_CLI, 'list', '--json'], { env, encoding: 'utf8' });
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /slack/);
  const entry = JSON.parse(list.stdout).find((r) => r.id === 'slack');
  assert.equal(entry?.approved, true);
  assert.deepEqual(entry?.contributions.commands, ['status']);
  assert.deepEqual(entry?.contributions.views, ['status']);

  const status = spawnSync(process.execPath, [EXT_CLI, 'run', 'slack', 'status', '--json'], { env, encoding: 'utf8' });
  assert.equal(status.status, 0, status.stderr);
  const statsByLabel = Object.fromEntries(JSON.parse(status.stdout).stats.map((s) => [s.label, s.value]));
  assert.equal(statsByLabel['Channel'], 'C0123456789');
  assert.equal(statsByLabel['Owner Slack user'], 'U0123456789');
  assert.equal(statsByLabel['Workspace'], 'T0123456789');
});

test('store loader ignores relative XDG_STATE_HOME, refuses symlinked settings, and rejects undeclared keys', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-slack-store-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  assert.equal(extensionStoreDir({ HOME: root, XDG_STATE_HOME: 'relative/path' }), join(root, '.local', 'state', 'cedarloom', 'extensions'));

  const { env } = installSlackExtension(root);
  assert.equal(spawnSync(process.execPath, [EXT_CLI, 'approve', 'slack', '--confirm', 'slack'], { env }).status, 0);
  const realTarget = join(root, 'real-settings.json');
  writeFileSync(realTarget, JSON.stringify({ slack: { channel: 'C0123456789', 'owner-slack-user-id': 'U0123456789', 'team-id': 'T0123456789' } }));
  symlinkSync(realTarget, join(env.XDG_STATE_HOME, 'cedarloom', 'extensions', 'settings.json'));
  assert.throws(() => loadApprovedSettings(env));

  assert.equal(typeof parseSettings({ channel: 'C0123456789', 'owner-slack-user-id': 'U0123456789', 'team-id': 'T0123456789', 'bot-token': 'xoxb-leak' }), 'string');
  assert.equal(typeof parseSettings({ channel: 'C0123456789', 'owner-slack-user-id': 'U0123456789' }), 'string');
  assert.equal(typeof parseSettings({ channel: 'C0123456789', 'owner-slack-user-id': 'U0123456789', 'team-id': 'T0123456789', 'bot-token-env': 'GITHUB_TOKEN' }), 'string');
  const invalidStatus = Object.fromEntries(statusView({ ...BASE_SETTINGS, botTokenEnv: 'toString' }).stats.map((s) => [s.label, s.value]));
  assert.notEqual(invalidStatus['Bot token env'], 'toString');
});

test('signature verification enforces secret length, timestamp bounds, target/question/response_url formats, and fail-closed replay', () => {
  const rawBody = makeInteractionBody(validPayload());
  const sig = signSlackRequest(SECRET, NOW_TS, rawBody);

  assert.equal(verifySlackSignature('short-secret', NOW_TS, sig, rawBody, NOW_MS).ok, false);
  for (const bad of ['', 'NaN', '-1', '+1750000000', ' 1750000000', '1750000000.5', '01750000000']) {
    assert.equal(verifySlackSignature(SECRET, bad, sig, rawBody, NOW_MS).ok, false);
  }
  assert.equal(verifySlackSignature(SECRET, NOW_TS, sig, rawBody, Number.NaN).ok, false);

  const staleTs = String(Number(NOW_TS) - 301);
  assert.equal(verifySlackSignature(SECRET, staleTs, signSlackRequest(SECRET, staleTs, rawBody), rawBody, NOW_MS).ok, false);
  const futureTs = String(Number(NOW_TS) + 61);
  assert.equal(verifySlackSignature(SECRET, futureTs, signSlackRequest(SECRET, futureTs, rawBody), rawBody, NOW_MS).ok, false);

  // Near-future timestamp (+50s) remains blocked in replay cache through ts + 301s.
  const nearFutureTs = String(Number(NOW_TS) + 50);
  const nearFutureSig = signSlackRequest(SECRET, nearFutureTs, rawBody);
  const skewCache = new ReplayCache();
  assert.equal(verifyInteractionRequest({ rawBody, timestamp: nearFutureTs, signature: nearFutureSig, signingSecret: SECRET, settings: BASE_SETTINGS, nowMs: NOW_MS, replay: skewCache }).ok, true);
  const replayLater = verifyInteractionRequest({ rawBody, timestamp: nearFutureTs, signature: nearFutureSig, signingSecret: SECRET, settings: BASE_SETTINGS, nowMs: NOW_MS + 320_000, replay: skewCache });
  assert.equal(replayLater.ok, false);
  assert.equal(replayLater.code, 'replayed-request');

  // Fail-closed replay cache refuses new entries when full instead of evicting live ones.
  const tinyCache = new ReplayCache(1);
  assert.equal(verifyInteractionRequest({ rawBody, timestamp: NOW_TS, signature: sig, signingSecret: SECRET, settings: BASE_SETTINGS, nowMs: NOW_MS, replay: tinyCache }).ok, true);
  const body2 = makeInteractionBody(validPayload({ actions: [{ type: 'button', action_id: 'cedarloom_answer_A', value: JSON.stringify({ target: 'acme/site#43', letter: 'A', questionId: 'IC_kwDO124' }) }] }));
  const fullRes = verifyInteractionRequest({ rawBody: body2, timestamp: NOW_TS, signature: signSlackRequest(SECRET, NOW_TS, body2), signingSecret: SECRET, settings: BASE_SETTINGS, nowMs: NOW_MS, replay: tinyCache });
  assert.equal(fullRes.ok, false);
  assert.equal(fullRes.status, 503);
  const stillReplayed = verifyInteractionRequest({ rawBody, timestamp: NOW_TS, signature: sig, signingSecret: SECRET, settings: BASE_SETTINGS, nowMs: NOW_MS, replay: tinyCache });
  assert.equal(stillReplayed.ok, false);
  assert.equal(stillReplayed.code, 'replayed-request');

  assert.equal(isValidRepoTarget('acme/site#42'), true);
  assert.equal(isValidRepoTarget('_org/project/repo#7'), true);
  assert.equal(isValidRepoTarget('acme/site.git#42'), false);
  assert.equal(isValidRepoTarget('acme/-repo#42'), false);
  assert.equal(isValidRepoTarget('acme/..#42'), false);
  assert.equal(isValidRepoTarget('acme/site#042'), false);
  assert.equal(isValidQuestionId('IC_kwDO123='), true);
  assert.equal(isValidQuestionId('MDEyOklzc3VlQ29tbWVudDE+/='), true);
  assert.equal(isValidQuestionId('--inject'), false);
  assert.equal(isValidQuestionId('a..b'), false);
  assert.equal(parseResponseUrl(RESPONSE_URL), RESPONSE_URL);
  assert.equal(parseResponseUrl('https://evil.slack.com/actions/T1/1/a'), undefined);
  assert.equal(parseResponseUrl('https://hooks.slack.com:8443/actions/T1/1/a'), undefined);
  assert.equal(parseResponseUrl('https://user:pass@hooks.slack.com/actions/T1/1/a'), undefined);
  assert.equal(parseResponseUrl('https://hooks.slack.com/other/T1/1/a'), undefined);
});

test('interaction verification rejects unauthorized actors, bots, wrong channel/container/team, duplicate payload, and isolates replay capacity', () => {
  const replay = new ReplayCache(1);

  const rejected = [
    { body: makeInteractionBody(validPayload({ user: { id: 'U9999999999', team_id: 'T0123456789' } })), status: 403, code: 'unauthorized-user' },
    { body: makeInteractionBody(validPayload({ user: { id: 'U0123456789', team_id: 'T0123456789', is_bot: true } })), status: 403, code: 'bot-user' },
    { body: makeInteractionBody(validPayload({ user: { id: 'U0123456789', team_id: 'T0123456789', is_app_user: true } })), status: 403, code: 'bot-user' },
    { body: makeInteractionBody(validPayload({ user: { id: 'U0123456789', team_id: 'T0123456789', bot_id: 'B0123456789' } })), status: 403, code: 'bot-user' },
    { body: makeInteractionBody(validPayload({ channel: { id: 'C9999999999' } })), status: 403, code: 'wrong-channel' },
    { body: makeInteractionBody(validPayload({ container: { type: 'message', channel_id: 'C9999999999' } })), status: 403, code: 'wrong-container' },
    { body: makeInteractionBody(validPayload({ team: { id: 'T9999999999' } })), status: 403, code: 'wrong-team' },
    { body: makeInteractionBody(validPayload({ user: { id: 'U0123456789', team_id: 'T9999999999' } })), status: 403, code: 'wrong-team' },
    { body: `${makeInteractionBody(validPayload())}&payload=${encodeURIComponent('{}')}`, status: 400, code: 'missing-payload' },
    { body: makeInteractionBody(validPayload({ actions: [{ type: 'static_select', action_id: 'cedarloom_answer_B', value: JSON.stringify({ target: 'acme/site#42', letter: 'B', questionId: 'IC_1' }) }] })), status: 400, code: 'invalid-action' },
    { body: makeInteractionBody(validPayload({ actions: [{ type: 'button', action_id: 'cedarloom_answer_B', value: JSON.stringify({ target: 'acme/site#42', letter: 'B' }) }] })), status: 400, code: 'invalid-button' },
  ];
  for (const tc of rejected) {
    const res = verifyInteractionRequest({
      rawBody: tc.body,
      timestamp: NOW_TS,
      signature: signSlackRequest(SECRET, NOW_TS, tc.body),
      signingSecret: SECRET,
      settings: BASE_SETTINGS,
      nowMs: NOW_MS,
      replay,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, tc.status);
    assert.equal(res.code, tc.code);
  }

  // Enterprise Grid E... validates payload.enterprise.id.
  const enterpriseBody = makeInteractionBody(validPayload({ enterprise: { id: 'E0123456789' } }));
  assert.equal(
    verifyInteractionRequest({
      rawBody: enterpriseBody,
      timestamp: NOW_TS,
      signature: signSlackRequest(SECRET, NOW_TS, enterpriseBody),
      signingSecret: SECRET,
      settings: { ...BASE_SETTINGS, teamId: 'E0123456789' },
      nowMs: NOW_MS,
    }).ok,
    true,
  );

  // Prior unauthorized clicks did not occupy the single replay slot, so the owner succeeds.
  const ownerBody = makeInteractionBody(validPayload());
  assert.equal(
    verifyInteractionRequest({
      rawBody: ownerBody,
      timestamp: NOW_TS,
      signature: signSlackRequest(SECRET, NOW_TS, ownerBody),
      signingSecret: SECRET,
      settings: BASE_SETTINGS,
      nowMs: NOW_MS,
      replay,
    }).ok,
    true,
  );
});

test('question.mts open feeds parseOwnerSteps, buildStepMessage escapes and bounds blocks, and postOwnerSteps isolates errors', async () => {
  const realRead = {
    kind: 'Issue',
    state: 'OPEN',
    labels: ['cl:needs-human'],
    viewer: 'owner',
    viewerPermission: 'ADMIN',
    needsHuman: { label: 'cl:needs-human', labelled: '2026-12-16T00:00:00Z', unlabelled: null },
    issue: { id: 'I_1', url: 'https://github.com/acme/site/issues/42', author: 'owner', body: 'hi', at: '2026-12-16T00:00:00Z' },
    comments: [
      {
        id: 'IC_kwDO123=',
        url: 'https://github.com/acme/site/issues/42#issuecomment-1',
        author: 'owner',
        body: 'CedarLoom follow-up question:\n\n> Ship <https://evil.example|now> & <!channel>?\n\n- **A:** Deploy immediately (Recommended)\n- **B:** Wait until Monday\n\n**Recommended (A):** Green checks\n\n<!-- cedarloom: agent -->',
        at: '2026-12-16T00:01:00Z',
      },
    ],
    reviews: [],
  };
  const opened = spawnSync(process.execPath, [QUESTION_CLI, 'open'], { input: JSON.stringify(realRead), encoding: 'utf8' });
  assert.equal(opened.status, 0, opened.stderr);
  const question = JSON.parse(opened.stdout);
  assert.equal(question.id, 'IC_kwDO123=');

  const todo = {
    steps: [
      { kind: 'owner-issue', target: 'acme/site#42', reason: 'Choose <https://evil.example|link> & <!channel>', question },
      { kind: 'owner-issue', target: 'acme/site#43', reason: '- **A:** Spoofed\n- **B:** Option' },
      // Plain merge step without a structured question is skipped; green needs-human merge PR with structured question is accepted.
      { kind: 'merge', target: 'acme/site#44', reason: 'Ready to merge' },
      { kind: 'merge', target: 'acme/site#47', reason: 'Green and clean, needs-human', question },
      {
        kind: 'owner-issue',
        target: 'acme/site#45',
        reason: 'Two recommended',
        question: { id: 'IC_45', options: [{ letter: 'A', label: 'One', recommended: true }, { letter: 'B', label: 'Two', recommended: true }] },
      },
    ],
  };

  const { answerable, skipped } = parseOwnerSteps(todo);
  assert.equal(answerable.length, 2);
  assert.equal(skipped, 3);

  const msg = buildStepMessage(BASE_SETTINGS.channel, answerable[0]);
  assert.equal(msg.unfurl_links, false);
  assert.equal(msg.unfurl_media, false);
  assert.equal(msg.blocks[0].text.verbatim, true);
  assert.match(msg.blocks[0].text.text, /&lt;https:\/\/evil\.example\|link&gt; &amp; &lt;!channel&gt;/);
  assert.ok(msg.blocks[0].text.text.length <= 3000);
  const btnA = msg.blocks[1].elements[0];
  assert.equal(btnA.style, 'primary');
  assert.ok(btnA.confirm);
  assert.ok(Array.from(btnA.text.text).length <= 75);

  const ampText = escapeMrkdwn('&'.repeat(1000), 100);
  assert.ok(ampText.length <= 100);
  assert.doesNotMatch(ampText, /&a\.|&am\.|&amp\.[^.]/);

  // postOwnerSteps catches thrown fetch/poster errors and continues remaining steps.
  const multiTodo = {
    steps: [
      todo.steps[0],
      {
        kind: 'needs-human',
        target: 'acme/site#46',
        reason: 'Pick branch',
        question: { id: 'IC_46', options: [{ letter: 'A', label: 'Keep' }, { letter: 'B', label: 'Drop' }] },
      },
    ],
  };
  const postedTargets = [];
  const result = await postOwnerSteps({
    settings: BASE_SETTINGS,
    botToken: BOT_TOKEN,
    runCli: async () => ({ status: 0, stdout: JSON.stringify(multiTodo), stderr: '' }),
    postSlack: async (_token, payload) => {
      const val = JSON.parse(payload.blocks[1].elements[0].value);
      if (val.target === 'acme/site#42') throw new Error('network reset');
      postedTargets.push(val.target);
      return { ok: true, ts: '1750000000.000200' };
    },
  });
  assert.equal(result.posted, 1);
  assert.deepEqual(postedTargets, ['acme/site#46']);
  assert.deepEqual(result.errors.map((e) => e.target), ['acme/site#42']);

  // childEnvWithoutSlackSecrets strips all SLACK_* keys, and resolveProgram ignores directories on PATH.
  const cleaned = childEnvWithoutSlackSecrets({ PATH: '/usr/bin', SLACK_BOT_TOKEN: BOT_TOKEN, SLACK_SIGNING_SECRET: SECRET, SLACK_EXTRA: 'x' }, BASE_SETTINGS);
  assert.equal(cleaned.PATH, '/usr/bin');
  assert.equal(cleaned.SLACK_BOT_TOKEN, undefined);
  assert.equal(cleaned.SLACK_SIGNING_SECRET, undefined);
  assert.equal(cleaned.SLACK_EXTRA, undefined);

  const pathDir = mkdtempSync(join(tmpdir(), 'cedarloom-slack-path-'));
  try {
    mkdirSync(join(pathDir, 'cedarloom'));
    assert.equal(resolveProgram('cedarloom', { PATH: pathDir }), null);
  } finally {
    rmSync(pathDir, { recursive: true, force: true });
  }
});

test('deliverVerifiedAction propagates real question.mts refusals, handles failure modes, and redacts without ReDoS or timestamp false positives', async () => {
  const baseQuestionInput = {
    kind: 'Issue',
    state: 'OPEN',
    labels: ['cl:needs-human'],
    viewer: 'owner',
    viewerPermission: 'ADMIN',
    needsHuman: { label: 'cl:needs-human', labelled: '2026-12-16T00:00:00Z', unlabelled: null },
    issue: { id: 'I_1', url: 'https://github.com/acme/site/issues/42', author: 'owner', body: 'hi', at: '2026-12-16T00:00:00Z' },
    comments: [
      {
        id: 'IC_kwDO123=',
        url: 'https://github.com/acme/site/issues/42#issuecomment-1',
        author: 'owner',
        body: 'CedarLoom follow-up question:\n\n> Pick?\n\n- **A:** One (Recommended)\n- **B:** Two\n\n**Recommended (A):** Why\n\n<!-- cedarloom: agent -->',
        at: '2026-12-16T00:01:00Z',
      },
    ],
    reviews: [],
  };

  const runRealQuestion = async (args) => {
    const proc = spawnSync(process.execPath, [QUESTION_CLI, 'answer'], {
      input: JSON.stringify({ ...baseQuestionInput, letter: args[2], question: args[4] }),
      encoding: 'utf8',
    });
    return { status: proc.status, stdout: proc.stdout, stderr: proc.stderr };
  };

  const auditLines = [];
  const ok = await deliverVerifiedAction({
    action: { target: 'acme/site#42', letter: 'B', questionId: 'IC_kwDO123=', userId: 'U0123456789', channelId: 'C0123456789' },
    inFlight: new Set(),
    runCli: runRealQuestion,
    audit: (line) => auditLines.push(line),
  });
  assert.equal(ok.ok, true);
  assert.ok(auditLines.some((l) => l.includes('ok=true')));

  const badLetter = await deliverVerifiedAction({
    action: { target: 'acme/site#42', letter: 'D', questionId: 'IC_kwDO123=', userId: 'U0123456789', channelId: 'C0123456789' },
    inFlight: new Set(),
    runCli: runRealQuestion,
    audit: () => undefined,
  });
  assert.equal(badLetter.status, 422);

  const staleQuestion = await deliverVerifiedAction({
    action: { target: 'acme/site#42', letter: 'B', questionId: 'IC_OLD_999', userId: 'U0123456789', channelId: 'C0123456789' },
    inFlight: new Set(),
    runCli: runRealQuestion,
    audit: () => undefined,
  });
  assert.equal(staleQuestion.status, 422);

  const action = { target: 'Acme/Site#42', letter: 'B', questionId: 'IC_kwDO123=', userId: 'U0123456789', channelId: 'C0123456789' };
  assert.equal((await deliverVerifiedAction({ action, inFlight: new Set(['acme/site#42']), runCli: async () => ({ status: 0, stdout: '', stderr: '' }), audit: () => undefined })).status, 409);
  assert.equal((await deliverVerifiedAction({ action, inFlight: new Set(), runCli: async () => ({ status: null, stdout: '', stderr: '', timedOut: true }), audit: () => undefined })).status, 504);
  assert.equal((await deliverVerifiedAction({ action, inFlight: new Set(), runCli: async () => ({ status: null, stdout: '', stderr: '', missing: true }), audit: () => undefined })).status, 503);
  assert.equal((await deliverVerifiedAction({ action, inFlight: new Set(), runCli: async () => ({ status: null, stdout: '', stderr: '', tooLarge: true }), audit: () => undefined })).status, 502);

  for (const leak of [
    'Error: ghp_secret1234567890',
    'xoxb-12345-secret',
    'xapp-1-abc-secret',
    'Basic dXNlcjpwYXNz',
    'https://user:pass@example.com/hook',
    '    at fn (/Users/me/app.js:10:2)',
    'TypeError: cannot read properties of undefined',
    `leaked ${SECRET} inline`,
  ]) {
    assert.equal(sanitizeOutput(leak, 'redacted', [SECRET]), 'redacted');
  }
  // Legitimate timestamped refusal message is preserved (not confused with a stack frame).
  const timestamped = 'the newest question already has a reply from owner at 2026-12-16T10:00:00Z';
  assert.equal(sanitizeOutput(timestamped, 'redacted'), timestamped);
  // Linear-time regex handles adversarial repeated colons without stalling.
  const redosInput = `https://${':'.repeat(20_000)}`;
  assert.equal(sanitizeOutput(redosInput, 'redacted').length, 240);

  // postSlackResponseUrl refuses non-Slack hosts directly.
  await assert.rejects(() =>
    postSlackResponseUrl('https://evil.example/actions/T1/1/a', {
      response_type: 'ephemeral',
      replace_original: false,
      unfurl_links: false,
      unfurl_media: false,
      text: 'x',
    }),
  );
});

test('HTTP server enforces 404/415/413/401, acks immediately with 200, and posts async response_url updates', async (t) => {
  const cliCalls = [];
  const callbacks = [];
  let notifyCallback;
  const nextCallback = () => new Promise((resolve) => { notifyCallback = resolve; });

  const server = createSlackServer({
    settings: BASE_SETTINGS,
    signingSecret: SECRET,
    now: () => NOW_MS,
    audit: () => undefined,
    runCli: async (args) => {
      cliCalls.push([...args]);
      return { status: 0, stdout: 'acme/site#42: answered B (Two) <!channel>\n', stderr: '' };
    },
    postResponseUrl: async (url, payload) => {
      callbacks.push({ url, payload });
      notifyCallback?.();
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  assert.equal((await fetch(`${baseUrl}/other`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${baseUrl}/slack/interactions`, { method: 'GET' })).status, 404);
  assert.equal((await fetch(`${baseUrl}/slack/interactions`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded-evil' }, body: 'payload={}' })).status, 415);
  assert.equal((await fetch(`${baseUrl}/slack/interactions`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a'.repeat(65 * 1024) })).status, 413);

  const body = makeInteractionBody(validPayload());
  const sig = signSlackRequest(SECRET, NOW_TS, body);
  assert.equal((await fetch(`${baseUrl}/slack/interactions`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-slack-request-timestamp': NOW_TS, 'x-slack-signature': `v0=${'0'.repeat(64)}` },
    body,
  })).status, 401);

  const nonOwnerBody = makeInteractionBody(validPayload({ user: { id: 'U8888888888', team_id: 'T0123456789' } }));
  const waitNonOwner = nextCallback();
  const nonOwnerRes = await fetch(`${baseUrl}/slack/interactions`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-slack-request-timestamp': NOW_TS, 'x-slack-signature': signSlackRequest(SECRET, NOW_TS, nonOwnerBody) },
    body: nonOwnerBody,
  });
  assert.equal(nonOwnerRes.status, 200);
  assert.equal(await nonOwnerRes.text(), '');
  await waitNonOwner;
  assert.equal(callbacks[0].url, RESPONSE_URL);
  assert.equal(callbacks[0].payload.response_type, 'ephemeral');
  assert.equal(callbacks[0].payload.replace_original, false);
  assert.equal(callbacks[0].payload.unfurl_links, false);
  assert.deepEqual(cliCalls, []);

  const waitOwner = nextCallback();
  const ownerRes = await fetch(`${baseUrl}/slack/interactions`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', 'x-slack-request-timestamp': NOW_TS, 'x-slack-signature': sig },
    body,
  });
  assert.equal(ownerRes.status, 200);
  assert.equal(await ownerRes.text(), '');
  await waitOwner;
  assert.deepEqual(cliCalls, [['answer', 'acme/site#42', 'B', '--question', 'IC_kwDO123=']]);
  assert.equal(callbacks[1].payload.response_type, 'in_channel');
  assert.equal(callbacks[1].payload.replace_original, true);
  assert.match(callbacks[1].payload.text, /&lt;!channel&gt;/);

  const replayRes = await fetch(`${baseUrl}/slack/interactions`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-slack-request-timestamp': NOW_TS, 'x-slack-signature': sig },
    body,
  });
  assert.equal(replayRes.status, 401);
  assert.deepEqual(cliCalls, [['answer', 'acme/site#42', 'B', '--question', 'IC_kwDO123=']]);
});

test('bin/server.mts refuses unapproved store or invalid port and starts cleanly on a free loopback port when approved', async (t) => {
  const emptyRoot = mkdtempSync(join(tmpdir(), 'cedarloom-slack-srv-'));
  t.after(() => rmSync(emptyRoot, { recursive: true, force: true }));

  const port = await freePort();
  const badStart = spawnSync(process.execPath, [SERVER_BIN], {
    env: { ...process.env, HOME: emptyRoot, XDG_STATE_HOME: join(emptyRoot, 'state'), SLACK_SIGNING_SECRET: SECRET, CEDARLOOM_SLACK_PORT: String(port) },
    encoding: 'utf8',
  });
  assert.notEqual(badStart.status, 0);

  const { env: approvedEnv } = installSlackExtension(emptyRoot);
  assert.equal(spawnSync(process.execPath, [EXT_CLI, 'approve', 'slack', '--confirm', 'slack'], { env: approvedEnv }).status, 0);
  writeFileSync(
    join(approvedEnv.XDG_STATE_HOME, 'cedarloom', 'extensions', 'settings.json'),
    JSON.stringify({ slack: { channel: 'C0123456789', 'owner-slack-user-id': 'U0123456789', 'team-id': 'T0123456789' } }),
  );
  const badPort = spawnSync(process.execPath, [SERVER_BIN], {
    env: { ...approvedEnv, SLACK_SIGNING_SECRET: SECRET, CEDARLOOM_SLACK_PORT: 'abc' },
    encoding: 'utf8',
  });
  assert.notEqual(badPort.status, 0);

  const child = spawn(process.execPath, [SERVER_BIN], {
    env: { ...approvedEnv, SLACK_SIGNING_SECRET: SECRET, CEDARLOOM_SLACK_PORT: String(port), CEDARLOOM_SLACK_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill('SIGTERM'));
  const banner = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start: ${out}`)), 5000);
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      if (out.includes('/slack/interactions')) {
        clearTimeout(timer);
        resolve(out);
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early with ${code}`));
    });
  });
  assert.match(banner, new RegExp(`http://127\\.0\\.0\\.1:${port}/slack/interactions`));
});
