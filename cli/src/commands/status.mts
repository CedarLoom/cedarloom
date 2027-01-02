// cedarloom status: whether the watcher runs, its counts and what it uses.
import { scan, Usage } from '../arguments.mts';
import { attentionMarks } from '../attention-marks.mts';
import { command } from '../command.mts';
import { settingChecks } from '../doctor/guard.mts';
import { isLeftovers, keptLines, leftoverLine } from '../leftovers.mts';
import { installOf, PLUGIN, PLUGIN_AGENTS, pluginAgent, resolved, VERSION, watcher } from '../plugin.mts';
import { type Limits, type MemoryUse, resourceMachineLine, type Resources, roomLine, sandboxNote, size, totalLine, weekLines } from '../resource-lines.mts';
import { planPlaces } from '../plan-places.mts';
import { namedRepos, problemLine, problems } from '../repositories.mts';
import { startOrder, startOrderWritten } from '../starts.mts';
import { type Counts, liveCounts, storedCounts, storedLine, type Watched } from '../status-counts.mts';
import { type Doc, gib, printable, same, warn } from '../values.mts';
import { endedByUpdate } from '../watcher-state.mts';
import { isObject } from '@cedarloom/shared/is-object';

const shown = (value: unknown) => (value === null || value === undefined ? 'never' : String(value));

// macOS kern.memorystatus_vm_pressure_level labels, as capacity.mts names them.
const PRESSURE: Record<number, string> = { 1: 'normal', 2: 'warn', 4: 'critical' };
// One status line for the machine-wide readings from watcher status; null when absent or unreadable.
function machineLine(m: unknown): string | null {
  if (!isObject(m)) return null;
  const { free, available, compressor, total, pressure, load, cores, diskFree, cpu } = m;
  if (typeof free !== 'number' || typeof total !== 'number' || typeof load !== 'number' || typeof cores !== 'number') return null;
  const parts = [
    `free ${gib(free)} of ${gib(total)}`,
    ...(typeof available === 'number' && available !== free ? [`available ${gib(available)}`] : []),
    ...(typeof compressor === 'number' ? [`compressor ${gib(compressor)}`] : []),
    ...(typeof cpu === 'number' ? [`cpu ${Math.round(cpu * 100)}% busy`] : []),
    `load ${load.toFixed(1)} of ${cores} cores`,
    ...(typeof pressure === 'number' && pressure in PRESSURE ? [`pressure ${PRESSURE[pressure]}`] : []),
    ...(typeof diskFree === 'number' ? [`disk ${gib(diskFree)} free`] : []),
  ];
  return `machine: ${parts.join(', ')}`;
}

// The counts of the owner's attention marks by state; null with a warning when they cannot be read.
function attentionCounts(): { seen: number; resolved: number } | null {
  try {
    const marks = attentionMarks();
    return { seen: marks.filter((m) => m.state === 'seen').length, resolved: marks.filter((m) => m.state === 'resolved').length };
  } catch (e) { warn(`attention: ${(e as Error).message}`); return null; }
}

// null with a warning when the config cannot be read.
async function asking() {
  try { return await planPlaces(); } catch (e) { warn(`approve plans: ${(e as Error).message}`); return null; }
}

type Full = { resources: Resources | null; memory: MemoryUse | null; runningWorkers: number | null };
// local: no program lists processes or containers and no step is read, so what needs them is null.
async function status({ json, refresh, local }: { json: boolean; refresh: boolean; local: boolean }) {
  // One process for all of it; a part it could not read is null, with its warning printed.
  const { resources: r = null, memory = null, runningWorkers = null, ...s } = watcher<Doc & Partial<Full>>('status', ...(local ? [] : ['--full']));
  const watched: Watched = { ...s, runningWorkers };
  if (json) {
    let counts: Counts | null = null;
    try { counts = (refresh ? null : storedCounts(watched)) ?? (local ? null : await liveCounts(false, watched)); } catch (e) { warn(`counts: ${(e as Error).message}`); }
    let waiting: number | null = null;
    try { waiting = startOrderWritten() ? startOrder().filter((row) => row.held !== null).length : null; } catch (e) { warn(`waiting: ${(e as Error).message}`); }
    const agent = pluginAgent();
    return console.log(JSON.stringify({ counts, waiting, ...s, attention: attentionCounts(), approvePlans: await asking(), resources: r, memory, version: VERSION, plugin: { agent, version: installOf(agent)?.version ?? null } }, null, 2));
  }
  let counts: Counts | null = null;
  try {
    if (!refresh && storedLine(watched)) counts = storedCounts(watched);
    else if (!local) counts = await liveCounts(true, watched);
  } catch (e) { warn(`count line: ${(e as Error).message}`); }
  // As found now, else as counted; one the config names no more is left out.
  const found = counts?.problems ?? [...problems.values()];
  let named: string[] = [];
  if (found.length) try { named = namedRepos(resolved()); } catch { /* the config's own warning says why */ }
  for (const { repo, problem } of found) if (named.some((r) => same(r, repo))) console.log(problemLine(repo, problem));
  console.log(s['running'] ? `watcher: running, process ${String(s['pid'])}` : 'watcher: not running');
  // The supervisor runs, the watcher under it does not.
  if (s['running'] === true && s['supervisor'] && s['started'] === null) console.log('the watcher under it ended and is started again soon; its log says why: cedarloom logs --level error');
  if (endedByUpdate(s)) console.log('an update ended the watcher and did not start it again: cedarloom start');
  // Absent before a first start; null after a SIGKILL or a power loss.
  if ('ended' in s) console.log(`last end: ${String(s['ended'] ?? 'not logged')}`);
  console.log(`last poll ended: ${shown(s['polled'])}`);
  if (typeof s['failed'] === 'string') console.log(`it failed: ${printable(s['failed'])}`);
  if (typeof s['began'] === 'string') console.log(`a round has been running since ${s['began']}`);
  const limits = (s['scopes'] as Limits | undefined) ?? [], room = roomLine(limits);
  if (room) console.log(room);
  for (const line of weekLines(limits)) console.log(line);
  const host = machineLine(s['machine']);
  if (host) console.log(host);
  if (memory?.warning) console.log(`memory warning: ${printable(memory.warning)}`);
  if (isLeftovers(s['leftovers'])) for (const text of [leftoverLine(s['leftovers']), ...keptLines(s['leftovers'])]) console.log(text);
  console.log(`log: ${String(s['log'])}`);
  const marks = attentionCounts();
  if (marks) console.log(`attention: ${marks.seen} seen, ${marks.resolved} resolved`);
  if (s['autonomy'] === 'full') console.log('autonomy: full');
  for (const { repo, from } of await asking() ?? []) console.log(`approve plans: from ${from} risk in ${repo}`);
  if (r) {
    console.log(`${totalLine(r)}; ${resourceMachineLine(r)}`);
    console.log(r.components.map((c) => `${c.id} ${size(c.rssBytes)}${c.id === 'workers' ? ` in ${c.children.length} jobs` : ''}${c.id === 'sandbox' && sandboxNote(c) ? ` (${sandboxNote(c)})` : ''}`).join(', '));
  }
  for (const { text } of await settingChecks(false)) console.log(text);
  const agent = pluginAgent();
  const own = installOf(agent);
  const refused = own ? await PLUGIN_AGENTS[agent].loadErrors?.() ?? [] : [];
  console.log(`cedarloom ${VERSION}; ${PLUGIN} ${own?.version ?? 'not installed'} in ${PLUGIN_AGENTS[agent].name}${refused.length ? `, failed to load: ${printable(refused.join('; '))}` : ''}`);
}

export default command({
  help: { order: 20, text: `  stop | status [--json] [--refresh | --local]
                                   stop or check the watcher (stop also stops its workers); status also counts running jobs, owner steps and your attention marks and names the next start,
                                   with a stopped watcher as last counted, unless --refresh counts again; --local leaves out what CedarLoom uses and counts nothing;
                                   --json adds when the watcher and its supervisor started and its runs of the last 7 days and the last one` },
  parse(args) {
    const usage = 'status [--json] [--refresh | --local]', given = scan(args, { json: {}, refresh: {}, local: {} }, usage);
    if (given.has('refresh') && given.has('local')) throw new Usage(usage);
    return { name: 'status', json: given.has('json'), refresh: given.has('refresh'), local: given.has('local') };
  },
  run: status,
});
