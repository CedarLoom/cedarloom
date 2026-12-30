import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, type TestContext, test } from 'node:test';
import { ask, posted, userConfig } from './chat-env.mts';
import { discordOf, OWNER, STRANGER, TOKEN } from './fake-discord.mts';

const { notice } = await import('@cedarloom/contracts/notify');
const { discord } = await import('@cedarloom/providers/chat/discord');
const { chatNotify, followChats, pair } = await import('../src/chat.mts');
const question = notice('needs-human', 'CedarLoom owner step, needs-human: acme/app#7', { repo: 'acme/app', number: 7, url: 'https://github.com/acme/app/issues/7' });

// A bot that sent the question twice and is connected as the intake connects it.
async function connected(t: TestContext) {
  const bot = await discordOf(t), warned: string[] = [], over = new AbortController();
  for (let i = 0; i < 2; i++) await chatNotify.send(question, userConfig, (line) => warned.push(line));
  const buttons = bot.sent.map((m) => m.components!.map((row) => row.components[0]!));
  bot.log.length = 0;
  followChats(bot, (line) => warned.push(line), undefined, over.signal);
  t.after(() => over.abort());
  await bot.until(() => bot.opened.length === 1);
  return { bot, buttons, warned };
}
beforeEach(() => ask());

test('chat discord: a tap is confirmed while another is still answered, posts one answer, and another account does nothing', async (t) => {
  const { bot, buttons, warned } = await connected(t), [[, b], [other]] = buttons as [typeof buttons[0], typeof buttons[0]];
  assert.deepEqual(buttons[0]!.map((x) => x.label), ['A: Use foo', 'B: Use bar (Recommended)']);
  // Messages in its own private chats, and no right to read others.
  assert.equal(bot.opened[0]!.d!.intents, 4096);
  bot.deliver(bot.tap(b!.custom_id, STRANGER));
  bot.deliver(bot.tap(b!.custom_id, OWNER, 0));
  bot.deliver(bot.text('/idea Rename it', STRANGER));
  bot.deliver(bot.text('/idea Rename it', OWNER, { guild_id: '1' }));
  bot.deliver(bot.tap(b!.custom_id));
  bot.deliver(bot.tap(b!.custom_id));
  bot.deliver(bot.tap(other!.custom_id));
  await bot.until(() => bot.log.length >= 7);
  assert.deepEqual(bot.log.slice(0, 5), [
    'confirmed 1004 with 6', 'confirmed 1005 with 6', 'confirmed 1006 with 6', 'buttons gone', 'message Answered B (Use bar) https://github.com/acme/app/issues/7#issuecomment-2',
  ]);
  assert.match(bot.log.slice(5).join('\n'), /^buttons gone\nmessage acme\/app#7: not answered: the newest question already has a reply/);
  assert.deepEqual([posted(), warned], [[{ comment: 'B' }], []]);
});

test('chat discord: a lost connection is resumed, and what Discord sends again counts once', async (t) => {
  const { bot, buttons, warned } = await connected(t), idea = bot.text('/idea Show the weather'), tap = bot.tap(buttons[0]![0]!.custom_id), filed = 'message Filed https://github.com/acme/app/issues/8';
  bot.deliver(idea);
  await bot.until(() => bot.log.length === 1);
  bot.deliver(tap);
  await bot.until(() => bot.log.length === 4);
  bot.missed.push(idea, tap, bot.text('/idea Show the tide'));
  bot.drop();
  await bot.until(() => bot.log.length >= 5);
  assert.deepEqual(bot.opened.map((p) => [p.op, p.d?.session_id]), [[2, undefined], [6, 'session']]);
  assert.deepEqual(bot.log, [filed, `confirmed ${(tap.d as { id: string }).id} with 6`, 'buttons gone', 'message Answered A (Use foo) https://github.com/acme/app/issues/7#issuecomment-2', filed]);
  assert.deepEqual(posted().map((i) => i['title'] ?? i['comment']), ['Show the weather', 'A', 'Show the tide']);
  assert.deepEqual(warned, []);
});

test('chat discord: an idea whose process ends after it filed the ticket is not called undone, and the log has the cause without the idea', async (t) => {
  const { bot, warned } = await connected(t);
  bot.deliver(bot.text('/idea Lose the result'));
  await bot.until(() => bot.log.length === 1);
  assert.deepEqual(posted().map((i) => i['title']), ['Lose the result']);
  assert.deepEqual(bot.log, ['message No result came back, so this may or may not have been done. Check your tickets before you try again.']);
  assert.deepEqual(warned, ['an idea from discord ended without a result: ended by SIGKILL']);
});

test('chat discord: the one-time code connects the account that sends it, and the connection ends', async (t) => {
  const bot = await discordOf(t), shown: string[] = [];
  const account = pair(discord, TOKEN, (line) => shown.push(line), mkdtempSync(join(tmpdir(), 'chat-pair-')), 'ABCDEFGH23');
  await bot.until(() => bot.opened.length === 1);
  bot.deliver(bot.text('ABCDEFGH23', STRANGER, { guild_id: '1' }));
  bot.deliver(bot.text('abcdefgh23'));
  assert.equal(await account, OWNER);
  assert.match(shown.join('\n'), /example_bot in Discord: ABCDEFGH23\n[^\n]*client_id=100200300400500600&scope=bot&permissions=0/);
});

test('chat discord: a long text comes in parts, and the text names in full what a button cuts', async (t) => {
  const bot = await discordOf(t), label = `A: ${'long '.repeat(20)}end`;
  await discord.send(TOKEN, OWNER, `${'a'.repeat(1500)}\n${'b'.repeat(1500)}`, [{ label, data: 'x' }]);
  assert.deepEqual(bot.sent.map((m) => [m.content.length, m.components?.length]), [[1500, undefined], [1500 + 2 + label.length, 1]]);
  assert.ok(bot.sent[1]!.content.endsWith(label));
  assert.equal(bot.sent[1]!.components![0]!.components[0]!.label.length, 80);
  // No text can ping anyone.
  assert.deepEqual(bot.sent[0]!.allowed_mentions, { parse: [] });
});

test('chat discord: a refused token ends the connection with an error that does not hold it', async (t) => {
  await discordOf(t);
  const wrong = TOKEN.replace('example', 'another');
  await assert.rejects(discord.receive(wrong, null), (e: Error) => /401: Unauthorized/.test(e.message) && !String(e.stack).includes(wrong));
});
