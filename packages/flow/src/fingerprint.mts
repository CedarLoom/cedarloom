// The config fingerprint of a run: one hash of what its flow ran under, so kaizen and the bench can tell a config change from noise.
// It covers the resolved flow with its gates, the model map and the plugin's skill files, as the user and local config of repo give them
// (never the project's, which the watcher does not trust).
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '@cedarloom/config/config';

const SKILLS = fileURLToPath(new URL('../skills', import.meta.url));

// The hash of each file under folder by its path, in path order.
function filesOf(folder: string, prefix = ''): string[] {
  return readdirSync(folder, { withFileTypes: true }).toSorted((a, b) => (a.name < b.name ? -1 : 1)).flatMap((d) => {
    if (d.name === 'node_modules') return [];
    return d.isDirectory() ? filesOf(join(folder, d.name), `${prefix}${d.name}/`) : [`${prefix}${d.name}\0${createHash('sha256').update(readFileSync(join(folder, d.name))).digest('hex')}`];
  });
}

// The skill files do not change while a watcher runs (a plugin update restarts it), so they are hashed once.
let skills: string | undefined;
const skillHash = () => (skills ??= createHash('sha256').update(filesOf(SKILLS).join('\n')).digest('hex'));

// The run.ended field of a run of repo: its fingerprint, none where the config or the skill files cannot be read, which never keeps a run
// from ending.
export function fingerprintOf(repo: string | null, env: Record<string, string | undefined> = process.env): { configFingerprint?: string } {
  try {
    const { flow, models } = resolveConfig({ project: null, ...(repo === null ? {} : { repo }), env });
    return { configFingerprint: createHash('sha256').update(JSON.stringify([flow, models, skillHash()])).digest('hex').slice(0, 16) };
  } catch { return {}; }
}
