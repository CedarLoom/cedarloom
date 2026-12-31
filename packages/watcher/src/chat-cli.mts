// Connects a chat service for `cedarloom chat connect` (cli/src/commands/chat.mts), which writes the user config: reads the bot's token,
// shows a one-time code on stderr, waits until an account sends it to the bot and prints that account. On stdout, a JSON line each: {code, bot,
// reach}, then {account}. No line holds the token.
// Usage: node chat-cli.mts connect <service> <the token's source as JSON>
import { CHAT_SERVICES } from '@cedarloom/providers/chat/registry';
import { workerTools } from '@cedarloom/providers/session/registry';
import { escaped } from '@cedarloom/shared/child';
import { report } from '@cedarloom/shared/failure';
import { help } from '@cedarloom/shared/help';
import { pair } from './chat.mts';
import { loader } from './common.mts';

class BadInput extends Error {}
async function main([sub, name = '', source, ...more]: string[]) {
  const service = Object.values(CHAT_SERVICES).find((s) => s.name === name);
  if (sub !== 'connect' || !service || source === undefined || more.length) throw new BadInput(`usage: node chat-cli.mts connect ${Object.keys(CHAT_SERVICES).join('|')} <source>`);
  const token = workerTools.configSecret(`chat.${name}.token`, JSON.parse(source), loader());
  const account = await pair(service, token, (line, said) => { console.error(line); console.log(JSON.stringify(said)); });
  console.log(JSON.stringify({ account }));
}

if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  try { await main(process.argv.slice(2)); } catch (e) {
    report(e, e instanceof BadInput);
    console.error(escaped((e as Error).message));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
