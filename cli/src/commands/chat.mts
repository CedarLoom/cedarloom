// cedarloom chat: the messaging services in which the owner answers questions and files ideas.
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { chatOf, isSecret } from '@cedarloom/config/config';
import type { ChatName } from '@cedarloom/contracts/chat';
import { CHAT_SERVICES } from '@cedarloom/providers/chat/registry';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { write } from '../config-write.mts';
import { linesOf } from '../forward.mts';
import { pluginScript, userFile } from '../plugin.mts';
import { readJson } from '../values.mts';

const NAMES = Object.keys(CHAT_SERVICES).join('|');
const USAGE = `chat connect ${NAMES} (--token-file <path> | --token-command <JSON list>) [--json], chat connect slack [--json] or chat disconnect ${NAMES}`;
// token: none to print what the service makes the bot's app from.
type Chat = { name: 'chat connect'; service: ChatName; json: boolean; token?: { file: string } | { command: string[] } } | { name: 'chat disconnect'; service: ChatName };
const isChat = (name: string): name is ChatName => Object.hasOwn(CHAT_SERVICES, name);

function chatArgs([sub = '', ...rest]: string[]): Chat {
  const s = scan(rest, sub === 'connect' ? { 'token-file': { value: 'plain' }, 'token-command': { value: 'plain' }, json: {} } : {}, USAGE, { max: 1 });
  const [service = ''] = s.positionals, file = s.one('token-file'), program = s.one('token-command'), json = sub === 'connect' && s.has('json');
  if (!isChat(service)) throw new Usage(USAGE);
  if (sub === 'disconnect') return { name: 'chat disconnect', service };
  if (sub === 'connect' && file === undefined && program === undefined && CHAT_SERVICES[service].app !== undefined) return { name: 'chat connect', service, json };
  if (sub !== 'connect' || (file === undefined) === (program === undefined)) throw new Usage(USAGE);
  if (file !== undefined) return { name: 'chat connect', service, json, token: { file } };
  // The error does not name the value, which may be the token, put there by mistake.
  let token: unknown;
  try { token = { command: JSON.parse(program!) }; } catch { /* refused below */ }
  if (!isSecret(token) || !('command' in token)) throw new Usage(`--token-command takes a JSON list, the absolute path of a program and its arguments, as ["/usr/bin/security", "find-generic-password", "-w"]; ${USAGE}`);
  return { name: 'chat connect', service, json, token };
}

export default command({
  help: { order: 547, text: `  chat connect telegram|discord|slack (--token-file <path> | --token-command <JSON list>) [--json]
                                   answer questions and file ideas from Telegram, Discord or Slack: reads your bot's token from a file or a program and
                                   prints a one-time code, which you send to the bot; from then on your account alone counts (experimental);
                                   for Slack, the one file or program gives both tokens
  chat connect slack [--json]      print the description to make your Slack app from
  chat disconnect telegram|discord|slack
                                   read and send no more messages there` },
  parse: chatArgs,
  async run(c) {
    const { title, app } = CHAT_SERVICES[c.service], key = ['chat', c.service], set = Object.hasOwn(chatOf(readJson(userFile())), c.service);
    if (c.name === 'chat disconnect') {
      if (!set) throw new Error(`${title} is not connected`);
      write({ name: 'config set', scope: 'user', key, value: null, present: true });
      return console.log(`${title}: disconnected`);
    }
    if (!c.token) {
      console.log(c.json ? JSON.stringify({ app }) : app);
      return console.error(`Make a ${title} app from this description, put its tokens in a file and run this command again with --token-file <path>: https://cedarloom.github.io/cedarloom/guides/answer-from-${c.service}`);
    }
    if (set) throw new Error(`${title} is connected already: cedarloom chat disconnect ${c.service} ends that first`);
    // Its value may be the token itself, put there by mistake.
    if ('file' in c.token && (!isAbsolute(c.token.file) || !statSync(c.token.file, { throwIfNoEntry: false })?.isFile())) throw new Error('--token-file takes the absolute path of a file that holds the token, not the token');
    let account: string | undefined;
    await linesOf(pluginScript('packages/watcher/src/chat-cli.mts'), ['connect', c.service, JSON.stringify(c.token)], (line) => {
      if ('account' in line) account = line.account as string;
      else if (c.json) console.log(JSON.stringify(line));
    });
    write({ name: 'config set', scope: 'user', key, value: { token: c.token, account } }, undefined, c.json);
    console.log(c.json ? JSON.stringify({ connected: c.service }) : `${title}: connected, your account alone counts; cedarloom notify test sends it a message`);
  },
  action: (c) => (c.name === 'chat connect' && !c.token ? undefined : { command: c.name, target: c.service }),
});
