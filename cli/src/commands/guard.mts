// cedarloom guard: the guard's rules, what the guard answers for a call without running it, and the lock of an administrator.
import { LOGIN, repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { pluginScript } from '../plugin.mts';

const LIST = 'guard list [--repo <owner/repo> | --owner <login>] [--json]';
const TEST = 'guard test (<command> | - | --path <path> | --tool mcp__<server>__<tool> (<input JSON> | -)) [--json]';
const LOCK = 'guard lock';

export default command({
  help: { order: 357, text: `  guard list [--repo <owner/repo> | --owner <login>] [--json]
                                   the guard's rules: the id of each, what it matches, what the guard does with it and which setting decides that
  guard test (<command> | - | --path <path> | --tool mcp__<server>__<tool> (<input JSON> | -)) [--json]
                                   what the guard answers for a shell command (- reads it from stdin), for a write of a file or for a call of an MCP tool, and by which rule; it runs nothing of it
  guard lock                       the files and steps with which an administrator locks the guard, so that no user setting switches it off; it only prints` },
  parse([verb, ...rest]) {
    if (verb === 'list') {
      const s = scan(rest, { repo: { value: 'plain' }, owner: { value: 'plain' }, json: {} }, LIST);
      if (s.has('repo') && s.has('owner')) throw new Usage(LIST);
      if (s.has('repo')) repoArg(s.one('repo'));
      if (s.has('owner') && !LOGIN.test(s.one('owner') ?? '')) throw new Usage(LIST);
      return { name: 'guard list', args: ['list', ...s.forwarded()] };
    }
    if (verb === 'lock') { scan(rest, {}, LOCK); return { name: 'guard lock', args: ['print'] }; }
    if (verb !== 'test') throw new Usage(`${LIST}, ${TEST}, or ${LOCK}`);
    const s = scan(rest, { path: { value: 'text' }, tool: { value: 'plain' }, json: {} }, TEST, { max: 1, dash: true });
    if ((s.positionals.length === 1) === s.has('path') || (s.has('tool') && (s.has('path') || !s.one('tool')?.startsWith('mcp__')))) throw new Usage(TEST);
    return { name: 'guard test', args: ['test', ...s.forwarded([], true), ...(s.positionals.length ? ['--', ...s.positionals] : [])] };
  },
  run: (c) => forward(pluginScript(`packages/guard/src/${c.name === 'guard lock' ? 'lock' : 'rules'}.mts`), c.args, ['SIGTERM']),
});
