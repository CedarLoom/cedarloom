// The usage report of `cedarloom usage`: each agent's last usage reading that the watcher kept in usage-samples.json in its state
// folder, with the user config's usage lines, as one JSON document (account-usage.mts usageReport), with --since also the readings it
// kept since then (usage.jsonl, 24 hours) as past. It reads these files only, so it calls no usage reader and no network. Without a
// samples file it prints no agents; a corrupt one exits 1.
// Usage: node usage-report.mts [--since <n>m|h|d | <date>]
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveConfig } from '@cedarloom/config/config';
import { stateFolder } from '@cedarloom/shared/state';
import { parseUsageSamples, type PastUsage, usageReport } from '@cedarloom/config/account-usage';
import { pastReadings } from './day-readings.mts';
import { since as sinceOf } from './tasks.mts';

const FOLDER = join(stateFolder(), 'watcher'), FILE = join(FOLDER, 'usage-samples.json');

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    const { since } = parseArgs({ options: { since: { type: 'string' } } }).values;
    let text: string | null = null;
    try { text = readFileSync(FILE, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    const samples = text === null ? null : parseUsageSamples(text);
    if (text !== null && !samples) throw new Error(`${FILE} is corrupt; the watcher's next usage reading writes it again`);
    // The usage lines are the user config's alone, so no project or local layer is read.
    const report = usageReport(samples, resolveConfig({ project: null, skipProject: true }).usage.lines);
    console.log(JSON.stringify({ ...report, ...(since === undefined ? {} : { past: pastReadings<PastUsage>(join(FOLDER, 'usage.jsonl'), sinceOf(since)) }) }, null, 2));
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
