// cedarloom inventory: what was active in a session, a watcher's job or a bench run, and how two inventories differ.
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { outputOf } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const SHOW = 'inventory [<hash> | --session <id> | --job <id> | --bench <started>] [--hash-projects] [--json]';
const DIFF = 'inventory diff <hash> <hash> [--json]';

export default command({
  help: { order: 355, text: `  inventory [<hash> | --session <id> | --job <id> | --bench <started>] [--hash-projects] [--json]
                                   the plugins, skills, agents, hooks and MCP servers that were active, by name and version: the newest session's, or the named one's
  inventory diff <hash> <hash> [--json]
                                   what the second inventory adds, lacks and holds in another version` },
  parse([verb, ...rest]) {
    if (verb === 'diff') {
      const s = scan(rest, { json: {} }, DIFF, { max: 2 });
      if (s.positionals.length !== 2) throw new Usage(DIFF);
      return { name: 'inventory diff', args: ['diff', ...s.positionals, ...s.forwarded()] };
    }
    const id = { value: 'plain' } as const;
    const s = scan(verb === undefined ? [] : [verb, ...rest], { session: id, job: id, bench: id, 'hash-projects': {}, json: {} }, SHOW, { max: 1 });
    if (s.positionals.length + ['session', 'job', 'bench'].filter((name) => s.has(name)).length > 1) throw new Usage(SHOW);
    return { name: 'inventory', args: ['show', ...s.positionals, ...s.forwarded()] };
  },
  run(c) { process.stdout.write(outputOf(pluginScript('packages/monitor/src/inventory.mts'), c.args, 'the inventory could not be read')); },
});
