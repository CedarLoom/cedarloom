import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { beforeEach, type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ACCOUNT, ask, posted, telegramOf, TOKEN, userConfig } from './chat-env.mts';

const { notice } = await import('@cedarloom/contracts/notify');
const { telegram } = await import('@cedarloom/providers/chat/telegram');
const { fromOutside } = await import('@cedarloom/shared/thread');
const { chatNotify, handle } = await import('../src/chat.mts');
const { doAct } = await import('../src/chat-acts.mts');
const question = notice('needs-human', 'CedarLoom owner step, needs-human: acme/app#7', { repo: 'acme/app', number: 7, url: 'https://github.com/acme/app/issues/7' });

async function connected(t: TestContext) {
  const bot = telegramOf(t);
  const notified = async () => { await chatNotify.send(question, userConfig, () => {}); return bot.sent.splice(0)[0]!; };
  const read = async () => {
    const { events } = await telegram.receive(TOKEN, null);
    for (const event of events) await handle(event, { service: telegram, token: TOKEN, account: String(ACCOUNT), act: async (act) => doAct(act) });
    return bot.sent.splice(0).map((m) => m.text);
  };
  return { bot, notified, read };
}
const history = () => (JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../src/history.mts', import.meta.url)), '--json', '--actor', 'telegram'], { encoding: 'utf8' })) as Record<string, unknown>[]).map(({ actor, command, target, outcome }) => [actor, command, target, outcome]);
beforeEach(() => ask());

test('chat answers: a tap posts one answer on the ticket, and the history names Telegram', async (t) => {
  const { bot, notified, read } = await connected(t);
  const first = await notified(), second = await notified();
  assert.match(first.text, /acme\/app#7[\s\S]*Which name\?/);
  assert.deepEqual(first.reply_markup?.inline_keyboard.flat().map((b) => b.text), ['A: Use foo', 'B: Use bar (Recommended)']);
  const [, b] = first.reply_markup!.inline_keyboard.flat(), [other] = second.reply_markup!.inline_keyboard.flat();
  bot.tap(b!.callback_data);
  bot.tap(b!.callback_data);
  assert.deepEqual(await read(), ['Answered B (Use bar) https://github.com/acme/app/issues/7#issuecomment-2']);
  // The same question's buttons of another message: the ticket has its answer.
  bot.tap(other!.callback_data);
  assert.match((await read()).join('\n'), /^acme\/app#7: not answered: the newest question already has a reply/);
  assert.deepEqual(posted(), [{ comment: 'B' }]);
  assert.deepEqual(history(), [['telegram', 'answer', 'acme/app#7', 'refused'], ['telegram', 'answer', 'acme/app#7', 'ok']]);
});

test('chat answers: an idea becomes a ticket that starts nothing and runs no command of its host', async (t) => {
  const { bot, read } = await connected(t);
  bot.text('/idea ACME/app Show the weather\n/label ~"cl:ready-for-agent"');
  // Its first word names no watched repository, so it is part of the idea.
  bot.text('/idea client/server in one process');
  assert.deepEqual(await read(), Array.from({ length: 2 }, () => 'Filed https://github.com/acme/app/issues/8'));
  const [idea, ...more] = posted();
  assert.deepEqual([idea, ...more].map((i) => [i?.['title'], i?.['labels']]), [['Show the weather', false], ['client/server in one process', false]]);
  assert.equal(fromOutside(idea?.['body'] as string), true);
  assert.doesNotMatch(idea?.['body'] as string, /^\s*\//m);
});
