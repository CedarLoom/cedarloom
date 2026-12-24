// The extensions that ship with CedarLoom (packages/contracts/src/built-in.mts): their records, which need no approval, the switch that only
// the user config sets (features.<id>), and the check before each run that the folder holds the files the build shipped.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BuiltIn, BUILT_IN_EXTENSIONS, builtInFolder, digestOf, type FolderDigest, isBuiltIn, MANIFEST_FILE } from '@cedarloom/contracts/built-in';
import { Refused, resolveConfig } from '@cedarloom/config/config';

const DIGESTS = fileURLToPath(new URL('./built-in.json', import.meta.url));
const SOURCE = 'https://github.com/CedarLoom/cedarloom';

export const switchHint = (id: BuiltIn, on: boolean) => `cedarloom config set features.${id} ${on}`;
/** Why no store command takes a built-in extension's id. */
export const shipped = (id: BuiltIn) => `${id} ships with CedarLoom and needs no install or approval; turn it on with ${switchHint(id, true)}`;

// The user config's switches alone, as no other layer sets them; a refused user config turns none on.
function switches(env: NodeJS.ProcessEnv): Record<BuiltIn, boolean> | null {
  try { return resolveConfig({ project: null, skipProject: true, env }).features; } catch (e) {
    if (e instanceof Refused) return null;
    throw e;
  }
}
const json = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
const digests = () => json(DIGESTS) as Record<BuiltIn, FolderDigest>;
const damaged = (id: BuiltIn) => new Error(`${id} does not hold the files CedarLoom shipped, so nothing of it runs; install the CedarLoom plugin again`);

/** Why a built-in extension that is off does not run. */
export const offReason = (id: BuiltIn, env: NodeJS.ProcessEnv) =>
  switches(env) === null ? `${id} counts as off while the user config is refused; cedarloom config show names what is wrong` : `${id} is off; turn it on with ${switchHint(id, true)}`;

export type BuiltInRecord = { source: string; commit: string; approved: boolean; approvedCommit?: string; manifest: Record<string, unknown> };

/** The records of the extensions that ship with CedarLoom, as the store keeps the others': approved while switched on, at the digest of their files.
 * One whose digest or manifest cannot be read is an error while it is on, and left out while it is off. */
function builtInRecords(env: NodeJS.ProcessEnv): Partial<Record<BuiltIn, BuiltInRecord>> {
  const on = switches(env);
  return Object.fromEntries(BUILT_IN_EXTENSIONS.flatMap((id): [BuiltIn, BuiltInRecord][] => {
    const approved = on?.[id] === true;
    try {
      const { commit } = digests()[id], manifest = json(join(builtInFolder(id), MANIFEST_FILE)) as Record<string, unknown>;
      return [[id, { source: SOURCE, commit, approved, ...(approved ? { approvedCommit: commit } : {}), manifest }]];
    } catch {
      if (approved) throw damaged(id);
      return [];
    }
  }));
}

/** The stored records with those of the extensions that ship with CedarLoom, whose ids no stored one takes. */
export const withBuiltIns = <T,>(stored: Record<string, T>, env: NodeJS.ProcessEnv): Record<string, T | BuiltInRecord> =>
  Object.fromEntries([...Object.entries(stored).filter(([id]) => !isBuiltIn(id)), ...Object.entries(builtInRecords(env))]);

/** The folder of a built-in extension that may run: switched on, with every file as the build shipped it. */
export function verifyBuiltIn(id: BuiltIn, env: NodeJS.ProcessEnv): { realFolder: string; commit: string; manifest: Record<string, unknown> } {
  const record = builtInRecords(env)[id];
  if (!record?.approved) throw new Error(offReason(id, env));
  const realFolder = builtInFolder(id);
  if (digestOf(realFolder).files !== digests()[id].files) throw damaged(id);
  return { realFolder, commit: record.commit, manifest: record.manifest };
}
