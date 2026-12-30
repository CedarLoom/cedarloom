import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Notice } from '@cedarloom/contracts/notify';
import { notify } from '../src/notify/registry.mts';

const root = mkdtempSync(join(tmpdir(), 'notify-chat-'));
// No desktop notifier: an empty PATH holds none.
process.env['PATH'] = '';
const file = (name: string, address: string) => { const path = join(root, name); writeFileSync(path, `${address}\n`, { mode: 0o600 }); return path; };
const SLACK = 'https://hooks.slack.com/services/T0/B0/secret-1';
const DISCORD = 'https://discord.com/api/webhooks/1/secret-2';
const TEAMS = 'https://flow.example:443/workflows/1/triggers/manual/paths/invoke?api-version=1&sig=secret-3';
const GOOGLE = 'https://chat.googleapis.com/v1/spaces/A/messages?key=k&token=secret-4';
const slack = { service: 'slack', file: file('slack', SLACK) }, discord = { service: 'discord', file: file('discord', DISCORD) };
const teams = { service: 'teams', file: file('teams', TEAMS) }, google = { service: 'google-chat', file: file('google', GOOGLE) };

// Sends notice with config as the user config's notify; answer answers each request by its URL.
async function sent(t: TestContext, config: object, notice: Notice, answer: (url: string) => Response = () => new Response('ok')) {
  const user = join(root, 'cedarloom.json');
  writeFileSync(user, JSON.stringify({ notify: config }));
  const posted: [string, unknown][] = [], lines: string[] = [];
  const mock = t.mock.method(globalThis, 'fetch', async (url: string, init: { method: string; body: string; redirect: string }) => {
    assert.deepEqual([init.method, init.redirect], ['POST', 'error']);
    posted.push([url, url.startsWith('https://ntfy') ? init.body : JSON.parse(init.body)]);
    return answer(url);
  });
  const results = await notify(notice, user, (line, level) => { if (level === 'warn') lines.push(line); });
  mock.mock.restore();
  return { posted, lines, results };
}

test('chat notice: each service gets its own message form, with the text and link and no other field of the notice, and no text pings a channel', async (t) => {
  const url = 'https://github.com/o/w/issues/7';
  const body = `<!channel> <users/all> <at>all</at> @everyone & ${url}`;
  const { posted, results } = await sent(t, { chat: [slack, discord, teams, google] }, { title: 'CedarLoom', body, kind: 'needs-human', repo: 'o/w', number: 7, url });
  assert.deepEqual(posted, [
    [SLACK, { text: `&lt;!channel&gt; &lt;users/all&gt; &lt;at&gt;all&lt;/at&gt; @everyone &amp; ${url}` }],
    [DISCORD, { content: body, allowed_mentions: { parse: [] } }],
    [TEAMS, { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', text: body, wrap: true }], actions: [{ type: 'Action.OpenUrl', title: 'Open', url }] } }] }],
    [GOOGLE, { text: `<\u200b!channel> <\u200busers/all> <\u200bat>all<\u200b/at> @everyone & ${url}` }],
  ]);
  assert.deepEqual(results.map(({ failed }) => failed), [null, null, null, null]);
});

test('chat notice: a failed send names the service and the reason, never the address, and every other place still gets the notice', async (t) => {
  const refused = (url: string) => {
    if (url === SLACK) return new Response('no_service', { status: 404 });
    if (url === DISCORD) throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`connect ${DISCORD}`), { code: 'ENOTFOUND' }) });
    return new Response('ok');
  };
  const chat = [slack, discord, { service: 'teams', file: file('clear', 'http://flow.example/secret-5') }, { service: 'irc', file: slack.file }, { service: 'slack', file: SLACK }, google];
  const { posted, lines, results } = await sent(t, { ntfy: { file: file('ntfy', 'https://ntfy.example/secret-6') }, chat }, { title: 'CedarLoom', body: 'b', kind: 'test' }, refused);
  assert.deepEqual(posted.map(([url]) => url), ['https://ntfy.example/secret-6', SLACK, DISCORD, GOOGLE]);
  const secretRule = 'must be { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] }, which name the secret and never hold it';
  const chatRule = 'must be { "service": "<slack | discord | teams | google-chat>" } with "file": "<absolute path>" or "command": ["<absolute program>", "<arg>", ...], which name the chat\'s address and never hold it';
  const failures = [
    ['slack (notify.chat[0])', 'HTTP 404'],
    ['discord (notify.chat[1])', 'fetch failed: ENOTFOUND'],
    ['teams (notify.chat[2])', 'notify.chat[2] gives no https URL with a path and no user or fragment'],
    ['notify.chat[3]', chatRule],
    ['slack (notify.chat[4])', `notify.chat[4]: ${secretRule}`],
  ];
  assert.deepEqual(results, [{ to: 'ntfy', failed: null }, ...failures.map(([to, failed]) => ({ to, failed })), { to: 'google-chat (notify.chat[5])', failed: null }]);
  assert.deepEqual(lines, failures.map(([to, failed]) => `${to} notification not sent: ${failed}`));
  assert.doesNotMatch(JSON.stringify([lines, results]), /secret-\d/);
});

test('chat notice: one refused as too many goes out once more, so a second notice of a poll is not lost', async (t) => {
  const answers = [new Response('', { status: 429 }), new Response('ok')];
  const { posted, lines, results } = await sent(t, { chat: [google] }, { title: 'CedarLoom', body: 'b', kind: 'test' }, () => answers.shift()!);
  assert.deepEqual(posted, [[GOOGLE, { text: 'b' }], [GOOGLE, { text: 'b' }]]);
  assert.deepEqual([lines, results], [[], [{ to: 'google-chat (notify.chat[0])', failed: null }]]);
});
