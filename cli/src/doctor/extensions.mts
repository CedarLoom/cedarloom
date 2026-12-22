// The extensions the project here asks for that are missing or not approved.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type CheckModule } from '../doctor.mts';
import { extensionFindings } from '../extensions.mts';
import { loaderPath, type Resolved } from '../plugin.mts';
import { started } from '../process.mts';

export default {
  order: 190,
  async run({ own }) {
    const cwd = process.cwd();
    if (!own || !existsSync(join(cwd, 'cedarloom.json'))) return [];
    const loaded = await started(process.execPath, [loaderPath(), cwd, '--models', '--json'], { timeout: 60_000, killSignal: 'SIGKILL' });
    if (loaded.status !== 0) return [];
    let requested: string[] | undefined;
    try { requested = (JSON.parse(loaded.stdout) as Resolved).extensions; } catch { return []; }
    return requested?.length ? extensionFindings(own.folder, requested) : [];
  },
} satisfies CheckModule;
