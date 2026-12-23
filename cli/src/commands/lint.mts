// cedarloom lint: checks a repository's agent instruction files.
import { resolve } from 'node:path';
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { Ended } from '../failure.mts';
import { pluginScript } from '../plugin.mts';
import { run } from '../process.mts';

export default command({
  help: { order: 280, text: `  lint [<path>] [--json]           check the agent instruction files of a repository (the current folder): skill, agent and command
                                   front matter, dead links, imports and paths, CLAUDE.md beside AGENTS.md, long files; exit 1 on an error` },
  parse(args) {
    const flags = scan(args, { json: {} }, 'lint [<path>] [--json]', { max: 1 }), [path] = flags.positionals;
    return { name: 'lint', path: path === undefined ? process.cwd() : resolve(path), json: flags.has('json') };
  },
  // The skills linter prints its findings and exits 0, 1 on an error or 2 on a usage error; its status is this command's.
  run(c) {
    const out = run(process.execPath, [pluginScript('packages/shared/src/skill-run.mts'), 'audit', 'lint.mts', c.path, ...(c.json ? ['--json'] : [])], { maxBuffer: 2 ** 30 });
    process.stdout.write(out.stdout);
    if (out.status !== 0 && !out.stdout) throw new Ended(out.status, undefined, out.stderr);
    if (out.stderr) console.error(out.stderr);
    process.exitCode = out.status;
  },
});
