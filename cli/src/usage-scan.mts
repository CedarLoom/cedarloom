// The plugin's usage scan of the last 30 days, kept for a day.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { type Install, MARKETPLACE, PLUGIN, scriptIn, stateFolder } from './plugin.mts';
import { started } from './process.mts';
import { type Doc, isObject } from './values.mts';

export const UNUSED_DAYS = 30;

// The usage rows of the plugin's usage scan over the last 30 days, else why it did not run. Its rows are kept in usage-scan.json in the
// watcher's state folder with the UTC day and the plugin version, and reused that day by that version.
export async function usageScan(plugin: Install | undefined): Promise<Doc[] | string> {
  if (!plugin) return `${PLUGIN}@${MARKETPLACE} is not installed in the plugin agent, and its usage scan with it`;
  const file = join(stateFolder(), 'usage-scan.json');
  const day = new Date().toISOString().slice(0, 10);
  let kept: unknown;
  try { kept = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet, or scanned again below */ }
  if (isObject(kept) && kept['day'] === day && kept['version'] === plugin.version && Array.isArray(kept['usage'])) return kept['usage'].filter(isObject);
  const scan = await started(process.execPath, [scriptIn(plugin.folder, 'packages/monitor/src/scan.mts'), '--since', `${UNUSED_DAYS}d`, '--json'], { timeout: 120_000, killSignal: 'SIGKILL' });
  let rows: unknown;
  try { rows = JSON.parse(scan.stdout)?.usage; } catch { /* reported below */ }
  if (scan.status !== 0 || !Array.isArray(rows)) return scan.stderr.split('\n')[0] || `the usage scan exited with status ${scan.status}`;
  const usage = rows.filter(isObject);
  // A failed write costs the next doctor a scan, not this one its checks.
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, JSON.stringify({ day, version: plugin.version, usage }));
  } catch (e) { console.error(`warning: ${file}: not written: ${(e as Error).message}`); }
  return usage;
}
