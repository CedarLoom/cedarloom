// What `cedarloom hooks list` and `hooks test` show of the senders of alerts (docs/watcher/intake.md); hooks add and remove write the user
// config (cli/src/commands/hooks.mts). Neither prints a secret or the arguments of a command that gives one.
// Usage: node hooks-cli.mts list
//        node hooks-cli.mts test <name> [<payload file>|-]
// test sends no delivery, stores nothing and files no ticket: it reads the secret, takes the title and link of the payload, where one is
// given, and asks whether the intake listens. Exit 0 ok, 1 a failed step, 2 bad input.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { HookSource } from '@cedarloom/config/config';
import { escaped } from '@cedarloom/shared/child';
import { report } from '@cedarloom/shared/failure';
import { help } from '@cedarloom/shared/help';
import { loader } from './common.mts';
import { alertOf, LOCALHOST, verifierOf } from './intake.mts';

class BadInput extends Error {}
const say = (line: string) => console.log(escaped(line));
const addressOf = (port: number, name: string) => `http://${LOCALHOST}:${port}/hooks/${name}`;
const checkOf = (source: HookSource) => ('standard' in source ? 'Standard Webhooks' : 'hmac' in source ? `HMAC-SHA256 in ${source.hmac}` : `token in ${source.token}`);
const secretOf = ({ secret }: HookSource) => ('file' in secret ? `file ${secret.file}` : `command ${basename(secret.command[0] ?? '')}`);

async function main([sub, name, payload, ...more]: string[]) {
  const { hooks } = loader();
  if (sub === 'list' && name === undefined) {
    const sources = Object.entries(hooks.sources);
    if (!sources.length) say('no senders of alerts: cedarloom hooks add sets one up');
    for (const [sender, s] of sources) say(`${sender}: ${addressOf(hooks.port, sender)} -> ${s.repo}; check ${checkOf(s)}; secret ${secretOf(s)}; title ${s.title}${s.link ? `; link ${s.link}` : ''}${s.alert ? `; alert ${s.alert}` : ''}`);
    return;
  }
  if (sub !== 'test' || name === undefined || more.length) throw new BadInput('usage: node hooks-cli.mts list | test <name> [<payload file>|-]');
  const source = Object.hasOwn(hooks.sources, name) ? hooks.sources[name] : undefined;
  if (!source) throw new Error(`the user config names no sender ${name}: cedarloom hooks list shows them`);
  verifierOf({ hooks }, name);
  say(`secret: read from ${secretOf(source)}`);
  if (payload === undefined) say('fields: not checked, name a file with a delivery\'s body to see its title and link');
  else {
    const { title, link } = alertOf(name, source, readFileSync(payload === '-' ? 0 : payload));
    say(`title: ${title}`);
    say(`link: ${link ?? (source.link ? `none at ${source.link}` : 'none, no field set')}`);
  }
  const url = addressOf(hooks.port, name);
  let status: number | string;
  // Only a POST delivers: the intake answers a GET for a sender it knows with 405.
  try { status = (await fetch(url, { signal: AbortSignal.timeout(5_000) })).status; } catch { status = 'no answer'; }
  if (status !== 405) throw new Error(`not listening for ${name} at ${url} (${status}): start the watcher with cedarloom start, or see cedarloom logs`);
  say(`listening: ${url}`);
}

if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  try { await main(process.argv.slice(2)); } catch (e) {
    report(e, e instanceof BadInput);
    console.error(escaped((e as Error).message));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
