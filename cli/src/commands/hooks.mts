// cedarloom hooks: the services and scripts whose alerts the watcher files as tickets.
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { FIELD, HEADER, HOOK_NAME } from '@cedarloom/config/config';
import { repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { write } from '../config-write.mts';
import { forward } from '../forward.mts';
import { pluginScript, userFile } from '../plugin.mts';
import { readJson } from '../values.mts';
import { isObject } from '@cedarloom/shared/is-object';

const USAGE = 'hooks list [--json], hooks add <name> --repo <owner/repo> (--standard | --hmac-header <header> | --token-header <header>) --secret-file <path> --title <field> [--link <field>] [--alert <field>], hooks remove <name> or hooks test <name> [<payload file>|-] [--json]';
type Hooks =
  | { name: 'hooks'; args: string[] }
  | { name: 'hooks add'; sender: string; source: object; file: string }
  | { name: 'hooks remove'; sender: string };

function hooksArgs([sub = '', ...rest]: string[]): Hooks {
  const adds = sub === 'add';
  const s = scan(rest, adds ? { repo: { value: 'plain' }, standard: {}, 'hmac-header': { value: 'plain' }, 'token-header': { value: 'plain' }, 'secret-file': { value: 'plain' }, title: { value: 'plain' }, link: { value: 'plain' }, alert: { value: 'plain' } } : sub === 'list' || sub === 'test' ? { json: {} } : {}, USAGE, { max: sub === 'test' ? 2 : 1, dash: sub === 'test' });
  const [sender] = s.positionals, json = s.has('json') ? ['--json'] : [];
  if (sub === 'list' && sender === undefined) return { name: 'hooks', args: ['list', ...json] };
  if (sender === undefined || !HOOK_NAME.test(sender)) throw new Usage(USAGE);
  if (sub === 'test') return { name: 'hooks', args: ['test', ...s.positionals, ...json] };
  if (sub === 'remove') return { name: 'hooks remove', sender };
  if (!adds) throw new Usage(USAGE);
  // Neither names the value given, which may be the secret, put there by mistake.
  const header = (flag: string) => {
    const value = s.one(flag);
    if (value !== undefined && !HEADER.test(value)) throw new Usage(`--${flag} takes the name of a header; ${USAGE}`);
    return value;
  };
  const field = (flag: string) => {
    const value = s.one(flag);
    if (value !== undefined && !FIELD.test(value)) throw new Usage(`--${flag} takes the place of a field in the JSON body, its keys joined by dots, as data.event.title; ${USAGE}`);
    return value;
  };
  const hmac = header('hmac-header'), token = header('token-header'), file = s.one('secret-file'), title = field('title'), link = field('link'), alert = field('alert');
  const checks = [...(s.has('standard') ? [{ standard: true }] : []), ...(hmac === undefined ? [] : [{ hmac }]), ...(token === undefined ? [] : [{ token }])];
  if (checks.length !== 1 || file === undefined || title === undefined) throw new Usage(USAGE);
  return { name: 'hooks add', sender, file, source: { repo: repoArg(s.one('repo')), ...checks[0], secret: { file }, title, ...(link === undefined ? {} : { link }), ...(alert === undefined ? {} : { alert }) } };
}

const hasSender = (sender: string) => {
  const user = readJson(userFile()), hooks = isObject(user) ? user['hooks'] : undefined, sources = isObject(hooks) ? hooks['sources'] : undefined;
  return isObject(sources) && Object.hasOwn(sources, sender);
};
export default command({
  help: { order: 545, text: `  hooks list [--json]              list the senders whose alerts become tickets, with their address on this machine (experimental)
  hooks add <name> --repo <owner/repo> (--standard | --hmac-header <header> | --token-header <header>) --secret-file <path> --title <field> [--link <field>] [--alert <field>]
                                   take a sender's alerts: how it proves itself, the file with the shared secret, and where the title, the link
                                   and what tells one alert from another stand in its JSON, as data.event.title
  hooks remove <name>              take no more alerts of a sender
  hooks test <name> [<payload file>|-] [--json]
                                   check a sender's secret, fields and address, without filing a ticket` },
  parse: hooksArgs,
  run(c) {
    if (c.name === 'hooks') return forward(pluginScript('packages/watcher/src/hooks-cli.mts'), c.args);
    if (c.name === 'hooks remove') {
      write({ name: 'config set', scope: 'user', key: ['hooks', 'sources', c.sender], value: null, present: true });
      return console.log(`${c.sender}: removed`);
    }
    if (hasSender(c.sender)) throw new Error(`${c.sender} is set up already: remove it first with cedarloom hooks remove ${c.sender}`);
    // Its value may be the secret itself, put there by mistake.
    if (!isAbsolute(c.file) || !statSync(c.file, { throwIfNoEntry: false })?.isFile()) throw new Error('--secret-file takes the absolute path of a file that holds the secret, not the secret');
    write({ name: 'config set', scope: 'user', key: ['hooks', 'sources', c.sender], value: c.source });
    console.log(`${c.sender}: added; cedarloom hooks list shows its address, cedarloom hooks test ${c.sender} checks it`);
  },
  action: (c) => (c.name === 'hooks' ? undefined : { command: c.name, target: c.sender }),
});
