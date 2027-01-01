// cedarloom config: shows, compares and sets the config, and passes one part of it on.
import { readFileSync } from 'node:fs';
import { readJson } from '@cedarloom/config/files';
import { inSession } from '@cedarloom/hosts/agents';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { exactly, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { compare, NoLoader } from '../compare.mts';
import { keyPath, SET_SCOPES, type SetKey, type SetScope, valueOf } from '../config-edit.mts';
import { exported, imported, partPath, PARTS } from '../config-share.mts';
import { migrateConfig, migrationPreview, write } from '../config-write.mts';
import { forward } from '../forward.mts';
import { asked } from '../host-offers.mts';
import { loaderPath, userFile } from '../plugin.mts';
import { userDoc } from '../user-config.mts';
import { isObject } from '@cedarloom/shared/is-object';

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

// config export: the part on stdout, so it can go to a file, and what it lacks on stderr.
function exportPart(path: string[]) {
  const { value, left } = exported(userDoc(), path), part = path.join('.');
  if (left.length) console.error(escaped(`left out, as each may name a repository, an account, a path or a secret, or runs a command: ${left.join(', ')}`));
  if (value === undefined) throw new Error(`${part}: ${left.length ? 'nothing of it is left to share' : `not set in ${userFile()}`}`);
  console.log(JSON.stringify(path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), value), null, 2));
}
// config import: shows what file changes in the user config and writes it after a yes in the user's own terminal. No flag gives that yes.
async function importParts(file: string) {
  if (inSession(process.env)) throw new Error('only the user imports a part of a config, in a terminal of their own: give them the command');
  const given = readJson(file);
  if (!isObject(given)) throw new Error(`${file}: ${given === undefined ? 'no such file' : 'must be a JSON object'}`);
  let planned: Buffer | null = null;
  try { planned = readFileSync(userFile()); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  let doc: unknown = {};
  try { if (planned) doc = JSON.parse(planned.toString('utf8')); } catch { doc = undefined; }
  if (!isObject(doc)) throw new Error(`${userFile()}: not a JSON object, fix it first`);
  const { edits, lines, refused } = imported(given, doc);
  if (refused.length) throw new Error(`nothing imported: ${file}:\n${refused.join('\n')}`);
  if (!edits.length) return console.log(`nothing to import: ${userFile()} holds all of ${file}`);
  console.log(lines.join('\n'));
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('nothing written: no terminal to ask; run it in a terminal');
  if (!(await asked(`Write this to ${userFile()}? [y/N] `))) throw new Error('nothing written');
  return write(edits, planned);
}

type Config = SetKey | { name: 'config export'; part: string[] } | { name: 'config import'; file: string } | { name: 'config show'; json: boolean; local: boolean } | { name: 'config compare' } | { name: 'config schema' } | { name: 'config migrate'; scope: 'user' | 'project'; dryRun: boolean };
export default command({
  help: { order: 250, text: `  config show [--json] [--local]   the config here, with the layer that set each model role, feature and setting and the instruction layers the rules hook adds;
                                   --local starts no other agent's program for its model list
  config compare                   each agent's config against CedarLoom's suggestions, as JSON
  config schema --json             the JSON Schema of every config key, with the scopes config set writes it in and its security or merging effect
  config set [--scope user|owner|local|project|host] <key> <value>
                                   set a config key: a dotted path, a JSON value or text; null removes it. user (the default): the
                                   user config; project: the cedarloom.json of the repository whose top folder is here; local: the
                                   user config's repos entry of the repository whose origin is here;
                                   host: this machine's limits, the watcher's host.json
  config migrate [--scope project] [--dry-run --json]
                                   rewrite the user config and host.json here, or the cedarloom.json here, where an earlier version wrote
                                   them in a form this one refuses: the same settings hold after it, and a backup stays beside each;
                                   --dry-run --json prints what it would change and writes nothing
  config export <part>             one part of the user config as a piece of cedarloom.json, without repository, account, path and secret:
                                   flow.triggers.<name>, guard.rules.<id>, autonomy.levels.<name>, models.<role> or labels.<role>
  config import <file>             show what such a file changes in the user config, ask, then write it: a trigger arrives switched off,
                                   and nothing that loosens the guard or runs a command is taken` },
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
    if (verb === 'migrate') {
      const usage = 'config migrate [--scope project] [--dry-run --json]';
      const given = scan(args.slice(1), { scope: { value: 'plain' }, 'dry-run': {}, json: {} }, usage);
      if ((given.has('scope') && given.one('scope') !== 'project') || given.has('dry-run') !== given.has('json')) throw new Usage(usage);
      return { name: 'config migrate', scope: given.has('scope') ? 'project' : 'user', dryRun: given.has('dry-run') };
    }
    if (verb === 'export') {
      exactly(args, 2, 'config export');
      const part = partPath(args[1]!);
      if (!part) throw new Usage(`config export: no part to share: ${args[1] || '(none)'}; it takes ${PARTS}`);
      return { name: 'config export', part };
    }
    if (verb === 'import') {
      const [file] = scan(args.slice(1), {}, 'config import <file>', { max: 1 }).positionals;
      if (file === undefined) throw new Usage('config import <file>');
      return { name: 'config import', file };
    }
    throw new Usage('config show [--json] [--local] | compare | schema --json | set [--scope user|owner|local|project|host] <key> <value> | migrate [--scope project] [--dry-run --json] | export <part> | import <file>');
  },
  async run(c) {
    if (c.name === 'config set') write(c);
    else if (c.name === 'config migrate') {
      if (c.dryRun) console.log(printableJson(migrationPreview(c.scope), 2));
      else migrateConfig(c.scope);
    }
    else if (c.name === 'config export') exportPart(c.part);
    else if (c.name === 'config import') await importParts(c.file);
    else if (c.name === 'config compare') {
      const { rows } = await compare().catch((e: unknown) => { if (e instanceof NoLoader) return e; throw e; });
      console.log(JSON.stringify({ rows }, null, 2));
    }
    else await forward(loaderPath(), c.name === 'config show' ? [process.cwd(), ...(c.local ? [] : ['--models']), ...(c.json ? ['--json'] : [])] : ['--schema']);
  },
  action: (c) => (c.name === 'config set' ? { command: c.name, target: `${c.scope} ${c.key.join('.')}` } : c.name === 'config import' ? { command: c.name, target: 'user config' } : c.name === 'config migrate' && !c.dryRun ? { command: c.name, target: `${c.scope} config` } : undefined),
});
