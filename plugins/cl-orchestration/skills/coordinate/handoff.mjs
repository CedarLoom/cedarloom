// Usage: node handoff.mjs <orca> <bot> <prompt file> --subject <text> [--follow <result file> --model <id> --account <name>]: hands one build, plan or fix run of the builder bot (bot-builder.md) to a chat of that bot with `<orca> orchestration send --to bot:<bot> --type handoff --chat <chat>`, the body naming this folder's SOUL.md and the prompt file, and prints { chat } as JSON, the chat id it continued or "new".
// With --follow, the result file of the pull request's last build or fix run: that run's chat continues while it is warm (warmChat), read with `<orca> bot chats --json`, else a new chat starts; --model and --account are what the next run should run on. Any error prints one line and exits 2: nothing was sent, but a send that timed out may still have reached Orca.
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { escaped, isMain, json, sh } from './policy.mjs';
import { readRegular } from './worker-settings.mjs';

const BOT = /^cl-[a-z0-9][a-z0-9-]*$/;
const CHAT = /^[A-Za-z0-9][\w-]*$/;
const IDLE_MS = 60 * 60 * 1000;
const CONTEXT_MAX = 100_000;

// The lines a build or fix run ends its result file with (bot-builder.md, Report); the last of each counts, as a pull request body above them may quote one.
export function runFacts(text) {
  const last = (name) => [...text.matchAll(new RegExp(`^${name}: (.+)$`, 'gm'))].at(-1)?.[1].trim();
  const context = last('Context');
  return { chat: last('Chat'), model: last('Model'), account: last('Account'), context: /^\d+$/.test(context ?? '') ? Number(context) : null, compacted: last('Compacted') };
}

// The chat the next run continues, or 'new'. A chat stays warm only on the model and account the next run wants, idle under an hour, under 100k tokens of context and never compacted:
// a colder chat would reload its cache, or carry a summary instead of what it read. A fact the run did not report or reported as unknown, or a chat Orca does not list with closed false and a numeric last activity, starts a new one.
export function warmChat(facts, chats, want, now) {
  if (!CHAT.test(facts.chat ?? '')) return 'new';
  const row = chats.find((c) => c.id === facts.chat);
  const idle = now - row?.lastActivityAt;
  const same = (key) => Boolean(facts[key]) && facts[key] !== 'unknown' && facts[key] === want[key];
  const warm = row?.closed === false && Number.isFinite(row.lastActivityAt) && idle >= 0 && idle < IDLE_MS && same('model') && same('account') && facts.context !== null && facts.context < CONTEXT_MAX && facts.compacted === 'no';
  return warm ? facts.chat : 'new';
}

// The argv of the handoff, after the Orca executable.
export function handoffArgs({ bot, chat, subject, prompt, soul }) {
  return ['orchestration', 'send', '--to', `bot:${bot}`, '--type', 'handoff', '--chat', chat, '--subject', subject, '--body', `Read ${soul}, then the prompt file ${prompt}.`, '--json'];
}

if (isMain(import.meta.url)) {
  try {
    const usage = 'usage: node handoff.mjs <orca> <bot> <prompt file> --subject <text> [--follow <result file> --model <id> --account <name>]';
    const { values, positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, strict: true, options: { subject: { type: 'string' }, follow: { type: 'string' }, model: { type: 'string' }, account: { type: 'string' } } });
    const [orca, bot, prompt, ...rest] = positionals;
    const follow = values.follow !== undefined;
    if (!orca || !prompt || rest.length || !values.subject?.trim() || [values.model, values.account].some((v) => (v === undefined) === follow)) throw new Error(usage);
    if (!BOT.test(bot)) throw new Error(`${escaped(bot)} is no cl-<name> bot`);
    if (!isAbsolute(prompt) || !existsSync(prompt)) throw new Error(`${escaped(prompt)} is no absolute path of a prompt file`);
    let chat = 'new';
    if (follow) {
      const chats = JSON.parse(sh(process.cwd(), orca, ['bot', 'chats', '--bot', bot, '--json'])).result.chats;
      chat = warmChat(runFacts(readRegular(values.follow) ?? ''), chats, { model: values.model, account: values.account }, Date.now());
    }
    sh(process.cwd(), orca, handoffArgs({ bot, chat, subject: values.subject, prompt, soul: fileURLToPath(new URL('./SOUL.md', import.meta.url)) }));
    console.log(json({ chat }));
  } catch (e) {
    console.error(escaped(e.message));
    process.exitCode = 2;
  }
}
