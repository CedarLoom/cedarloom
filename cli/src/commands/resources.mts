// cedarloom resources: what CedarLoom uses on this machine.
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { watcher } from '../plugin.mts';
import { resourceMachineLine, type Resources, sandboxNote, size, totalLine, type Use } from '../resource-lines.mts';
import { table } from '../table.mts';

function resources(json: boolean, since: string | undefined) {
  const r = watcher<Resources>('resources', ...(since === undefined ? [] : ['--since', since]));
  if (json) return console.log(JSON.stringify(r, null, 2));
  console.log(totalLine(r));
  console.log(resourceMachineLine(r));
  const row = (name: string, u: Use, note: string) => [name, String(u.processes), size(u.rssBytes), `${u.cpuPercent.toFixed(1)}%`, note];
  console.log(table(['COMPONENT', 'PROCESSES', 'MEMORY', 'CPU', 'NOTE'], r.components.flatMap((c) => [
    row(c.id, c, c.id === 'sandbox' ? sandboxNote(c) : ''),
    ...c.children.map((k) => row(`  ${k.job === undefined ? k.id ?? '' : `${k.repo ?? ''}${k.number == null ? '' : `#${k.number}`}`}`, k, [k.agent, k.model].filter(Boolean).join(' '))),
  ]), 4));
}

// resources [--json [--since <t>]]: --since adds the watcher's readings since then to the JSON.
function resourcesArgs(argv: string[]): ResourcesRead {
  const usage = 'resources [--json [--since <t>]]', s = scan(argv, { json: {}, since: { value: 'plain' } }, usage), since = s.one('since');
  if (since !== undefined && !s.has('json')) throw new Usage(usage);
  return { name: 'resources', json: s.has('json'), ...(since === undefined ? {} : { since }) };
}

type ResourcesRead = { name: 'resources'; json: boolean; since?: string };
export default command({
  help: { order: 60, text: `  resources [--json [--since <t>]] what CedarLoom uses on this machine: its total, the machine's memory and load, then each component
                                   (workers with one row per job, watcher, app server, sandbox runtime, other CedarLoom processes);
                                   --since adds the watcher's readings since then as past (m, h, d or a date; 24 hours kept)` },
  parse: resourcesArgs,
  run(c) { resources(c.json, c.since); },
});
