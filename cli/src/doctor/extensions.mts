// The extensions that ship with CedarLoom, and those the project here asks for that are missing, not approved, off or at another commit.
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
    if (!own) return [];
    let requested: Resolved['extensions'];
    if (existsSync(join(cwd, 'cedarloom.json'))) {
      const loaded = await started(process.execPath, [loaderPath(), cwd, '--models', '--json'], { timeout: 60_000, killSignal: 'SIGKILL' });
      // A config the loader refuses is the config check's to report.
      try { requested = (JSON.parse(loaded.stdout) as Resolved).extensions; } catch { /* asks for none */ }
    }
    return extensionFindings(own.folder, requested ?? []);
  },
} satisfies CheckModule;
