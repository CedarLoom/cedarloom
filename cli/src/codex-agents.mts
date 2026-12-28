// The review agents of the plugin in Codex: Codex loads agents from its own folder, never from a plugin, so setup and update copy them there.
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import { plainFile } from '@cedarloom/config/files';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { codexHome } from './plugin.mts';

export const codexAgentsFolder = () => join(codexHome(), 'agents');
const shippedIn = (plugin: string) => join(plugin, 'codex', 'agents');
const namesIn = (folder: string) => readdirSync(folder).filter((name) => /^cedarloom-.*\.toml$/.test(name)).toSorted();

// Whether the file is as the plugin ships it: a link in its place is not, whatever it names.
function same(file: string, shipped: string): boolean {
  try { return plainFile(file) === readFileSync(shipped, 'utf8'); } catch { return false; }
}
// The cedarloom-*.toml files that differ from those of the plugin in folder plugin, the ones the plugin no longer has last. Throws where
// either folder cannot be read, but for an agents folder that does not exist yet.
export function codexAgentDrift(plugin: string): { name: string; state: 'missing' | 'changed' | 'no longer in the plugin' }[] {
  const shipped = namesIn(shippedIn(plugin));
  let present: string[] = [];
  try { present = namesIn(codexAgentsFolder()); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return [
    ...shipped.filter((name) => !same(join(codexAgentsFolder(), name), join(shippedIn(plugin), name))).map((name) => ({ name, state: present.includes(name) ? 'changed' as const : 'missing' as const })),
    ...present.filter((name) => !shipped.includes(name)).map((name) => ({ name, state: 'no longer in the plugin' as const })),
  ];
}
export function codexAgentsCurrent(plugin: string): boolean {
  try { return codexAgentDrift(plugin).length === 0; } catch { return false; }
}
// The real path of the agents folder, which setup and update write to; throws where there is none or it lies outside Codex's own.
function ownFolder(): string {
  const folder = realpathSync(codexAgentsFolder());
  if (!folder.startsWith(realpathSync(codexHome()) + sep)) throw new Error(`it is a link out of ${codexHome()}, which is not followed`);
  return folder;
}
// The review agents setup and update put there.
export function codexAgentFiles(): string[] {
  try { const folder = ownFolder(); return namesIn(folder).map((name) => join(folder, name)); } catch { return []; }
}
// Brings the agents folder to the plugin's files. Other files stay, and a link at a file's name is replaced, not followed.
export function installCodexAgents(plugin: string) {
  const drift = codexAgentDrift(plugin);
  if (!drift.length) return;
  mkdirSync(codexAgentsFolder(), { recursive: true });
  const folder = ownFolder();
  for (const { name, state } of drift) {
    if (state === 'no longer in the plugin') rmSync(join(folder, name));
    else writeFileAtomic(join(folder, name), readFileSync(join(shippedIn(plugin), name)), { mode: 0o644 });
  }
}
