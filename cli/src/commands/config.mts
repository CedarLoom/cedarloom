// cedarloom config: shows, compares and sets the config.
import { exactly, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { compare, NoLoader } from '../compare.mts';
import { keyPath, SET_SCOPES, type SetKey, type SetScope, valueOf } from '../config-edit.mts';
import { write } from '../config-write.mts';
import { forward } from '../forward.mts';
import { loaderPath } from '../plugin.mts';

// config set's arguments: [--scope <scope>] <key> <value>.
function configSet(args: string[]): SetKey {
  const scoped = args[0] === '--scope';
  const scope = scoped ? args[1] : 'user';
  const [key, value, ...extra] = args.slice(scoped ? 2 : 0);
  if (!SET_SCOPES.includes(scope as SetScope)) throw new Usage(`config set: --scope must be one of ${SET_SCOPES.join(', ')}`);
  if (value === undefined || extra.length) throw new Usage('config set: wrong number of arguments');
  if (!key || key.split('.').some((k) => !k || k === '__proto__')) throw new Usage(`not a key: ${key || '(none)'}`);
  return { name: 'config set', scope: scope as SetScope, key: keyPath(key), value: valueOf(value) };
}

type Config = SetKey | { name: 'config show'; json: boolean; local: boolean } | { name: 'config compare' } | { name: 'config schema' };
export default command({
  help: { order: 250, text: `  config show [--json] [--local]   the config here, with the layer that set each model role, feature and setting and the instruction layers the rules hook adds;
                                   --local starts no other agent's program for its model list
  config compare                   each agent's config against CedarLoom's suggestions, as JSON
  config schema --json             the JSON Schema of every config key, with the scopes config set writes it in and its security or merging effect
  config set [--scope user|owner|local|project|host] <key> <value>
                                   set a config key: a dotted path, a JSON value or text; null removes it. user (the default): the
                                   user config; project: the cedarloom.json of the repository whose top folder is here; local: the
                                   user config's repos entry of the repository whose origin is here;
                                   host: this machine's limits, the watcher's host.json` },
  parse(args): Config {
    const [verb, json] = args;
    if (verb === 'set') return configSet(args.slice(1));
    if (verb === 'show') {
      const given = scan(args.slice(1), { json: {}, local: {} }, 'config show [--json] [--local]');
      return { name: 'config show', json: given.has('json'), local: given.has('local') };
    }
    if (verb === 'compare') {
      exactly(args, 1, 'config');
      return { name: 'config compare' };
    }
    if (verb === 'schema') {
      if (args.length !== 2 || json !== '--json') throw new Usage('config schema --json');
      return { name: 'config schema' };
    }
    throw new Usage('config show [--json] [--local] | compare | schema --json | set [--scope user|owner|local|project|host] <key> <value>');
  },
  async run(c) {
    if (c.name === 'config set') write(c);
    else if (c.name === 'config compare') {
      const { rows } = await compare().catch((e: unknown) => { if (e instanceof NoLoader) return e; throw e; });
      console.log(JSON.stringify({ rows }, null, 2));
    }
    else await forward(loaderPath(), c.name === 'config show' ? [process.cwd(), ...(c.local ? [] : ['--models']), ...(c.json ? ['--json'] : [])] : ['--schema']);
  },
  action: (c) => (c.name === 'config set' ? { command: c.name, target: `${c.scope} ${c.key.join('.')}` } : undefined),
});
