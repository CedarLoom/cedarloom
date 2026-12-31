import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ACCOUNT, ask, telegramOf, TOKEN, TOKEN_FILE, userConfig } from './chat-env.mts';

const { notice } = await import('@cedarloom/contracts/notify');
const { telegram } = await import('@cedarloom/providers/chat/telegram');
const { chatNotify, handle, pair, pruneChats } = await import('../src/chat.mts');
type Act = Parameters<Parameters<typeof handle>[1]['act']>[0];
const CHAT_CLI = fileURLToPath(new URL('../src/chat-cli.mts', import.meta.url));
const CHAT = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'watcher', 'chat');
const STRANGER = 6666;
const question = notice('needs-human', 'CedarLoom owner step, needs-human: acme/app#7', { repo: 'acme/app', number: 7, url: 'https://github.com/acme/app/issues/7' });

// A bot that sent the notice of the question; read hands on what came in and gives the acts it led to.
async function asked(t: TestContext) {
  const bot = telegramOf(t);
  await chatNotify.send(question, userConfig, () => {});
  const buttons = bot.sent.splice(0)[0]?.reply_markup?.inline_keyboard.flat() ?? [];
  const acts: Act[] = [];
  let again = false;
  const read = async () => {
    acts.length = 0;
    const { events } = await telegram.receive(TOKEN, null);
    for (const event of events) await handle(event, { service: telegram, token: TOKEN, account: String(ACCOUNT), act: async (act) => { acts.push(act); return { text: 'done', ...(again ? { again: true as const } : {}) }; } });
    return [...acts];
  };
  return { bot, buttons, read, failing: (on: boolean) => { again = on; } };
}
beforeEach(() => ask());

test('chat: another account, a group, a forwarded message, an old button and a second tap do nothing', async (t) => {
  const { bot, buttons, read } = await asked(t);
  const b = buttons[1]!.callback_data;
  bot.calls.length = 0;
  bot.tap(b, STRANGER);
  bot.tap(b, ACCOUNT, true);
  bot.text('/idea Rename it', STRANGER);
  bot.text('/idea Rename it', ACCOUNT, true);
  bot.text('/idea Rename it', ACCOUNT, false, { forward_origin: { type: 'user' } });
  assert.deepEqual(await read(), []);
  // Nobody but the owner gets as much as an answer.
  assert.deepEqual(bot.calls, ['getUpdates']);
  bot.tap(`${'0'.repeat(32)}.B`);
  bot.tap('../../jobs.A');
  bot.tap(`${b.split('.')[0]}.D`);
  assert.deepEqual(await read(), []);
  bot.tap(b);
  bot.tap(b);
  bot.tap(buttons[0]!.callback_data);
  assert.deepEqual(await read(), [{ service: 'telegram', repo: 'acme/app', n: 7, question: 'IC_1', letter: 'B', label: 'Use bar' }]);
  assert.deepEqual(bot.sent.map((m) => [m.chat_id, m.text]), [[ACCOUNT, 'done']]);
});

test('chat: a tap whose answer failed can be tapped again, and buttons past 30 days are gone', async (t) => {
  const { bot, buttons, read, failing } = await asked(t);
  failing(true);
  bot.tap(buttons[0]!.callback_data);
  assert.equal((await read()).length, 1);
  bot.tap(buttons[0]!.callback_data);
  assert.equal((await read()).length, 1);
  const file = join(CHAT, `${buttons[0]!.callback_data.split('.')[0]}.json`), old = new Date(Date.now() - 31 * 24 * 3600_000);
  utimesSync(file, old, old);
  pruneChats();
  assert.equal(existsSync(file), false);
});

test('chat: a question about a merge, a release, a removal or a setting is a link without buttons', async (t) => {
  const bot = telegramOf(t);
  for (const about of ['Merge it now?', 'Publish the release?', 'May I delete the old table?', 'Change the setting maxWorkers?']) {
    ask(about);
    await chatNotify.send(question, userConfig, () => {});
  }
  assert.deepEqual(bot.sent.map((m) => [m.text, m.reply_markup]), Array.from({ length: 4 }, () => [question.body, undefined]));
});

test('chat: only the one-time code in a private chat connects an account', async (t) => {
  const bot = telegramOf(t), dir = mkdtempSync(join(tmpdir(), 'chat-pair-'));
  bot.text('/start WRONGCODE1', STRANGER);
  bot.text('ABCDEFGH23', STRANGER, true);
  bot.text('/start ABCDEFGH23');
  const shown: string[] = [];
  assert.equal(await pair(telegram, TOKEN, (line) => shown.push(line), dir, 'ABCDEFGH23'), String(ACCOUNT));
  assert.match(shown.join('\n'), /https:\/\/t\.me\/example_bot\?start=ABCDEFGH23/);
  // Nothing sent before the code counts once the account is connected.
  assert.deepEqual(readdirSync(dir), ['telegram-cursor.json']);
  await assert.rejects(pair(telegram, TOKEN, () => {}, dir, 'ABCDEFGH23', AbortSignal.abort()), /no code arrived/);
});

test('chat: connect prints the code and the account as JSON lines, and no line holds the token', () => {
  // A Telegram that sends back the code the command printed.
  const fake = `let code; const log = console.log;
    console.log = (line) => { code ??= JSON.parse(line).code; log(line); };
    globalThis.fetch = async (url) => Response.json({ ok: true, result: url.endsWith('getMe') ? { id: 1, username: 'example_bot' }
      : url.endsWith('getUpdates') ? [{ update_id: 1, message: { message_id: 1, from: { id: ${ACCOUNT} }, chat: { id: ${ACCOUNT}, type: 'private' }, text: code } }] : true });`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(fake)}`, CHAT_CLI, 'connect', 'telegram', JSON.stringify({ file: TOKEN_FILE })], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(status, 0, stderr);
  const [said, done] = stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.match(said.code, /^[A-Z2-9]{10}$/);
  assert.deepEqual(said, { code: said.code, bot: '@example_bot', reach: `or open https://t.me/example_bot?start=${said.code} on the device you use Telegram on, and tap Start` });
  assert.deepEqual(done, { account: String(ACCOUNT) });
  assert.ok(!`${stdout}${stderr}`.includes(TOKEN));
});

test('chat: no error of a call to Telegram holds the token', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => { throw new Error(`failed: ${url}`); });
  await assert.rejects(telegram.receive(TOKEN, null), (e: Error) => !String(e.stack).includes(TOKEN) && e.cause === undefined);
  t.mock.method(globalThis, 'fetch', async (url: string) => Response.json({ ok: false, description: `Not Found: ${url}` }, { status: 404 }));
  await assert.rejects(telegram.receive(TOKEN, null), (e: Error) => /Not Found/.test(e.message) && !e.message.includes(TOKEN));
});
