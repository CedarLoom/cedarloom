// The usage report of `cedarloom usage`: each agent's last usage reading that the watcher's host capacity check kept in
// usage-samples.json in its state folder, with the user config's usage lines, as one JSON document (account-usage.mts
// usageReport). It reads these two files only, so it calls no usage reader and no network. Without a samples file it prints no
// agents; a corrupt one exits 1.
// Usage: node usage-report.mts
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '../skills/workflow/config.mts';
import { parseUsageSamples, usageReport } from './account-usage.mts';

// The XDG spec ignores a relative XDG_STATE_HOME.
const XDG = process.env['XDG_STATE_HOME'];
const FILE = join(XDG && isAbsolute(XDG) ? XDG : join(homedir(), '.local', 'state'), 'cedarloom', 'watcher', 'usage-samples.json');

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    if (process.argv.length > 2) throw new Error('usage: node usage-report.mts');
    let text: string | null = null;
    try { text = readFileSync(FILE, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    const samples = text === null ? null : parseUsageSamples(text);
    if (text !== null && !samples) throw new Error(`${FILE} is corrupt; the watcher's next host capacity check writes it again`);
    // The usage lines are the user config's alone, so no project or local layer is read.
    console.log(JSON.stringify(usageReport(samples, resolveConfig({ project: null, skipProject: true }).usage.lines), null, 2));
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
