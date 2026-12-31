// Chat (docs/watcher/chat.md): the owner answers a question and files an idea from a messaging service. The watcher sends its notices there
// (chatNotify), a question's options as buttons; the intake (intake.mts) reads what comes back (followChats) and acts on the one account
// the user config names, in its private chat alone. A message can do two things: answer an open question, with the check `cedarloom answer`
// makes, and file a ticket that starts nothing (chat-acts.mts). No log line holds a token or a message.
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chatOf } from '@cedarloom/config/config';
import type { ChatButton, ChatEvent, ChatName, ChatService } from '@cedarloom/contracts/chat';
import type { Notice, NotifyProvider, Sent } from '@cedarloom/contracts/notify';
import { CHAT_SERVICES } from '@cedarloom/providers/chat/registry';
import { userDoc } from '@cedarloom/providers/notify/registry';
import { workerTools } from '@cedarloom/providers/session/registry';
import { openQuestion } from '@cedarloom/shared/question';
import { redactShapes } from '@cedarloom/shared/redact';
import type { Act, Done } from './chat-acts.mts';
import { type Config, DIR, execBeside, labelsOf, message, readJson, trackerOf, writeJson } from './common.mts';

const CHAT = join(DIR, 'chat');
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
// The buttons of a question: a file <id>.json, which the first tap takes away. label: each option's words when it was sent.
type Asked = { service: string; repo: string; n: number; question: string; labels: Record<string, string> };
const askedFile = (dir: string, id: string) => join(dir, `${id}.json`);
const ASKED = /^[0-9a-f]{32}\.json$/, DATA = /^([0-9a-f]{32})\.([A-D])$/;
// How long a question's buttons count.
const KEPT = 30 * DAY;
const isChat = (name: string): name is ChatName => Object.hasOwn(CHAT_SERVICES, name);
const cursorFile = (dir: string, service: string) => join(dir, `${service}-cursor.json`);
const secretOf = (name: string, token: unknown, doc: Record<string, unknown>) => workerTools.configSecret(`chat.${name}.token`, token, doc);

// The words of a question whose answer could pass for a yes to a merge, a release, a removal or a setting: it gets no buttons, only its link.
// Neither would its answer be one: each of those asks for its own command or label.
const BY_LINK = /\b(?:un)?(?:merg|releas|publish|deploy|remov|delet|uninstall|setting|config|permission|secret|token|credential|password)/i;
const QUESTION_LENGTH = 1500;
const cut = (text: string, most: number) => { const all = Array.from(text); return all.length > most ? `${all.slice(0, most - 3).join('')}...` : text; };
// The open question a notice is about, null where there is none a button may answer.
function questionOf({ kind, repo, number, url }: Notice) {
  if (kind !== 'needs-human' || repo === undefined || number === undefined) return null;
  const read = trackerOf(repo).questionRead(repo, number, labelsOf(repo).needsHuman);
  // Where pull requests are numbered apart, this is the issue of the same number.
  if (url !== undefined && read.issue.url.toLowerCase() !== url.toLowerCase()) return null;
  const open = openQuestion(read);
  if (!open?.text || !open.options.length || BY_LINK.test([open.text, ...open.options.map((o) => o.label)].join('\n'))) return null;
  return { repo, n: number, question: open.id, text: redactShapes(cut(open.text, QUESTION_LENGTH)), options: open.options };
}

// The notify provider of the chat services the user config connects.
export const chatNotify: NotifyProvider = {
  name: 'chat',
  send: async (notice, userFile, log) => {
    const doc = userDoc(userFile, 'chat message', log), links = Object.entries(chatOf(doc)).flatMap(([name, link]) => (isChat(name) ? [{ name, ...link }] : []));
    if (!doc || !links.length) return [];
    let asked: ReturnType<typeof questionOf> = null;
    try { asked = questionOf(notice); } catch (e) { log(`${notice.repo}#${notice.number}: its question was not read, so the chat message shows no buttons: ${message(e)}`, 'warn'); }
    const sent: Sent[] = [];
    for (const { name, token, account } of links) {
      let failed: string | null = null;
      try {
        const service = CHAT_SERVICES[name], secret = secretOf(name, token, doc);
        await service.send(secret, account, asked ? `${notice.body}\n\n${asked.text}` : notice.body, asked ? buttonsOf(name, asked) : []);
      } catch (e) {
        failed = message(e);
        log(`chat message not sent: ${failed}`, 'warn');
      }
      sent.push({ to: name, failed });
    }
    return sent;
  },
};
function buttonsOf(service: string, { repo, n, question, options }: NonNullable<ReturnType<typeof questionOf>>, dir = CHAT): ChatButton[] {
  const id = randomBytes(16).toString('hex');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeJson(askedFile(dir, id), { service, repo, n, question, labels: Object.fromEntries(options.map((o) => [o.letter, o.label])) } satisfies Asked);
  return options.map((o) => ({ label: `${o.letter}: ${o.label}${o.recommended ? ' (Recommended)' : ''}`, data: `${id}.${o.letter}` }));
}

const HELP = 'Tap a button to answer a question, or send /idea and a few words to file a ticket. Everything else happens on the ticket, in the app or in the terminal.';
type Handler = { service: ChatService; token: string; account: string; act: (act: Act) => Promise<Done>; dir?: string };
// Does what one event asks for. Any event but one of account in its private chat is dropped without a trace.
export async function handle(event: ChatEvent, { service, token, account, act, dir = CHAT }: Handler) {
  if (!event.private || event.account !== account) return;
  const say = (text: string) => service.send(token, account, text);
  if ('text' in event) {
    const idea = /^\/idea(?:@\w+)?(?:\s+([^]*))?$/i.exec(event.text.trim())?.[1]?.trim();
    return say(idea ? (await act({ service: service.name, idea })).text : HELP);
  }
  const { tap } = event;
  // The app shows the button as busy until then; a failure of it holds no answer back.
  await service.arrived(token, tap).catch(() => {});
  const [, id = '', letter = ''] = DATA.exec(tap.data) ?? [], file = askedFile(dir, id);
  const asked = id ? readJson<Asked | null>(file, null) : null, label = asked?.labels[letter];
  if (!asked || asked.service !== service.name || label === undefined) return;
  // Before the answer, so a second tap finds none, also after a crash.
  rmSync(file);
  const { repo, n, question } = asked;
  const done = await act({ service: service.name, repo, n, question, letter, label });
  // Nothing was posted, or its answer was lost: the next tap's check reads the ticket again and refuses a second one.
  if (done.again) writeJson(file, asked);
  else await service.close(token, account, tap).catch(() => {});
  await say(done.text);
}

const SELF = fileURLToPath(new URL('./cedarloom.mts', import.meta.url));
// An act in a process of its own: its calls to the host hold up no delivery of the intake, and it reads the config as it is now.
// One that ends without a result may have posted before it: the owner is told so, and warn gets the cause.
const actBeside = async (act: Act, warn: (line: string) => void): Promise<Done> => {
  try { return JSON.parse(await execBeside(process.execPath, [SELF, 'chat', JSON.stringify(act)])) as Done; } catch (e) {
    warn(`${'letter' in act ? `the answer to ${act.repo}#${act.n}` : 'an idea'} from ${act.service} ended without a result: ${causeOf(e)}`);
    return { text: 'No result came back, so this may or may not have been done. Check your tickets before you try again.', again: true };
  }
};
// Never the error's own message: it quotes the command line or the output, and so the owner's text.
function causeOf(e: unknown): string {
  if (e instanceof SyntaxError) return 'its output is not a result';
  const { killed, signal, code, stderr } = e as { killed?: boolean; signal?: string | null; code?: number | string | null; stderr?: string };
  const end = killed && signal ? `stopped at its time limit (${signal})` : signal ? `ended by ${signal}` : `ended with ${code ?? 'an unknown error'}`;
  return stderr?.trim() ? `${end}: ${redactShapes(message({ stderr }))}` : end;
}

const FIRST_WAIT = 5_000, LONGEST_WAIT = 10 * MINUTE;
// Follows each chat service cfg connects, until the process or signal ends. A call that fails is made again after a wait that doubles.
export function followChats(cfg: Pick<Config, 'chat'>, warn: (line: string) => void, dir = CHAT, signal?: AbortSignal) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const follow = async (service: ChatService, { token: source, account }: Config['chat'][string]) => {
    const file = cursorFile(dir, service.name);
    // One act at a time, while each tap is confirmed as it comes: Discord waits three seconds for that.
    let last: Promise<unknown> = Promise.resolve();
    const act = (what: Act) => {
      const done = last.then(() => actBeside(what, warn));
      last = done;
      return done;
    };
    for (let wait = FIRST_WAIT; !signal?.aborted;) {
      try {
        const token = secretOf(service.name, source, cfg);
        while (!signal?.aborted) {
          const before = readJson<string | null>(file, null), { events, cursor } = await service.receive(token, before, signal);
          // Before the events are handled: a crash loses one, which its owner sends again, and does none twice.
          if (cursor !== before) writeJson(file, cursor);
          for (const event of events) void handle(event, { service, token, account, act, dir }).catch((e: unknown) => warn(`a ${service.title} message was not handled to its end: ${message(e)}`));
          wait = FIRST_WAIT;
        }
      } catch (e) {
        if (signal?.aborted) return;
        warn(`${service.title}: ${message(e)}; tried again`);
        await sleep(wait);
        wait = Math.min(wait * 2, LONGEST_WAIT);
      }
    }
  };
  const names = Object.keys(cfg.chat).filter(isChat);
  for (const name of names) void follow(CHAT_SERVICES[name], cfg.chat[name]!);
  return names.map((name) => CHAT_SERVICES[name].title);
}

// The buttons past KEPT go.
export function pruneChats(dir = CHAT, now = Date.now()) {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  for (const name of names.filter((n) => ASKED.test(n))) if (now - (statSync(join(dir, name), { throwIfNoEntry: false })?.mtimeMs ?? now) >= KEPT) rmSync(join(dir, name), { force: true });
}

// How long a one-time code counts.
const PAIR_MINUTES = 10;
// Letters and digits that read alike on no screen.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
// What the owner needs to send the one-time code: reach: how to get to the bot's chat, where its name alone does not say.
export type PairingCode = { code: string; bot: string; reach: string | null };
// Connects the account that sends the bot a one-time code in a private chat, and gives its id. show gets what the owner does, also as data.
export async function pair(service: ChatService, token: string, show: (line: string, said: PairingCode) => void, dir = CHAT, code = newCode(), time = AbortSignal.timeout(PAIR_MINUTES * MINUTE)): Promise<string> {
  const bot = await service.bot(token), reach = bot.reach?.(code);
  show(`Within ${PAIR_MINUTES} minutes, send this code to ${bot.name} in ${service.title}: ${code}${reach === undefined ? '' : `\n${reach}`}`, { code, bot: bot.name, reach: reach ?? null });
  const paired = new AbortController(), signal = AbortSignal.any([time, paired.signal]);
  try {
    for (let cursor: string | null = null; !time.aborted;) {
      let events: ChatEvent[];
      try { ({ events, cursor } = await service.receive(token, cursor, signal)); } catch (e) { if (time.aborted) break; throw e; }
      const from = events.find((e) => e.private && 'text' in e && e.text.replace(/^\/start\s+/, '').trim().toUpperCase() === code);
      if (!from) continue;
      // What came before the code never counts.
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeJson(cursorFile(dir, service.name), cursor);
      await service.send(token, from.account, `This account now answers for CedarLoom. ${HELP}`);
      return from.account;
    }
  } finally { paired.abort(); }
  throw new Error(`no code arrived within ${PAIR_MINUTES} minutes, so nothing was connected`);
}
