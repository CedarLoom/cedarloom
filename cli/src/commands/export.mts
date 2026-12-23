// cedarloom export: an anonymous report of how CedarLoom ran on this machine, as a file the user may send on themselves.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { pluginScript } from '../plugin.mts';
import { run } from '../process.mts';

const USAGE = 'export [--since <t>] [--out <file> | --json]';

function parse(argv: string[]): Export {
  const s = scan(argv, { json: {}, since: { value: 'plain' }, out: { value: 'text' } }, USAGE), out = s.one('out');
  if (out !== undefined && s.has('json')) throw new Usage(USAGE);
  return { name: 'export', since: s.one('since') ?? '30d', json: s.has('json'), ...(out === undefined ? {} : { out }) };
}

type Export = { name: 'export'; since: string; json: boolean; out?: string };
export default command({
  help: { order: 357, text: `  export [--since <t>] [--out <file> | --json]
                                   write an anonymous report of how CedarLoom ran on this machine (--since: 30d) to a file, and send
                                   nothing: no name, path or text of yours is in it; --json prints it instead` },
  parse,
  run(c) {
    // Node's permission model: the script may read files, but start no program and write nothing, and from Node.js 25 on open no connection.
    const out = run(process.execPath, ['--permission', '--allow-fs-read=*', pluginScript('packages/monitor/src/export.mts'), `--since=${c.since}`], { maxBuffer: 2 ** 30 });
    if (out.status !== 0) throw new Error(out.stderr || 'the export failed');
    if (c.json) return void process.stdout.write(out.stdout);
    const file = resolve(c.out ?? `cedarloom-report-${new Date().toISOString().slice(0, 10)}.json`);
    try { writeFileSync(file, out.stdout, { flag: 'wx' }); } catch (e) {
      throw (e as NodeJS.ErrnoException).code === 'EEXIST' ? new Error(`${file} exists: name another file with --out`) : e;
    }
    console.log(`anonymous report: ${file}\nIt is plain text: read it in any editor before you share it. CedarLoom sent it nowhere.`);
  },
});
