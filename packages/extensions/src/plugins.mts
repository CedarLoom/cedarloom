// Discovers verified agent plugin folders declared by approved extensions in the user-scope extension store
// ($XDG_STATE_HOME/cedarloom/extensions/) and by the extensions that ship with CedarLoom. Unapproved extensions are skipped; tampered approved extensions,
// symlink escapes, git redirects, or corrupt store metadata fail closed.
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { program } from '@cedarloom/shared/git';
import { stateFolder } from '@cedarloom/shared/state';
import { escaped } from '@cedarloom/shared/child';
import { FULL_SHA, inFolder, manifestErrors } from '@cedarloom/contracts/manifest';
import { ID, parseUrl } from '@cedarloom/contracts/names';
import { isObject } from '@cedarloom/contracts/schema';
import { isBuiltIn } from '@cedarloom/contracts/built-in';
import { verifyBuiltIn } from './built-in.mts';
import { gitStderr, recordsIn, type VerifiedExtension, verifyApprovedFolder, verifyStoreDir } from './verify.mts';

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

/** A path as a file system that ignores letter case, Unicode form and characters that show as nothing, such as a Mac's, compares it. */
export const foldedPath = (path: string): string => path.replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFC').toLowerCase().toUpperCase().toLowerCase().normalize('NFC');

// The real path of relPath, a folder of a verified extension with nothing but the regular files of its commit below it. what names it in an error.
export function verifyPluginDir(
  id: string,
  { realFolder, commit: approvedCommit, localGit }: VerifiedExtension,
  relPath: string,
  what = 'agentPlugin',
): string {
  if (!inFolder(relPath)) throw new Error(`${id}: invalid ${what} path ${escaped(relPath)}`);
  const parts = relPath.split('/');
  let cur = realFolder;
  for (const part of parts) {
    cur = join(cur, part);
    let st;
    try {
      st = lstatSync(cur);
    } catch {
      throw new Error(`${id}: ${what} path ${escaped(relPath)} does not exist`);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`${id}: ${what} path ${escaped(relPath)} must be a real directory with no symbolic links`);
    }
  }
  const realPlugin = realpathSync(resolve(realFolder, relPath));
  if (!realPlugin.startsWith(`${realFolder}${sep}`)) {
    throw new Error(`${id}: ${what} path ${escaped(relPath)} resolves outside the extension folder`);
  }

  if (!localGit) return realPlugin;
  let treeOut: string;
  try {
    treeOut = localGit('ls-tree', '-r', '-z', approvedCommit);
  } catch (e) {
    throw new Error(`${id}: cannot inspect ${what} ${escaped(relPath)} in approved commit: ${gitStderr(e)}`);
  }
  const prefix = `${relPath}/`, foldedPrefix = foldedPath(prefix);
  let regularCount = 0;
  for (const entry of treeOut.split('\0')) {
    if (!entry) continue;
    const path = entry.slice(entry.indexOf('\t') + 1), folded = `${foldedPath(path)}/`;
    if (!path.startsWith(prefix)) {
      // Another spelling of the folder, or of one above it, lands in it on a file system that ignores letter case.
      if (folded.startsWith(foldedPrefix) || foldedPrefix.startsWith(folded)) {
        throw new Error(`${id}: ${escaped(path)} is part of ${what} ${escaped(relPath)} on some file systems and not on others`);
      }
      continue;
    }
    if (!/^100(?:644|755) blob (?:[0-9a-f]{40}|[0-9a-f]{64})\t/.test(entry)) {
      throw new Error(`${id}: ${what} ${escaped(relPath)} contains a symbolic link, gitlink or non-regular entry in approved commit ${approvedCommit}`);
    }
    regularCount += 1;
  }
  if (regularCount === 0) {
    throw new Error(`${id}: ${what} ${escaped(relPath)} has no tracked files in approved commit ${approvedCommit}`);
  }
  return realPlugin;
}

// Returns verified real folder paths for every agentPlugin declared by an approved extension.
export function approvedAgentPlugins(env: NodeJS.ProcessEnv = process.env): string[] {
  const store = join(stateFolder(env), 'extensions');
  const realStore = verifyStoreDir(store);
  const records = recordsIn(env);
  const storeEntries = realStore ? readdirSync(store) : [];
  const out: string[] = [];
  const seen = new Set<string>();
  let git: string | undefined;

  for (const id of Object.keys(records).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!ID.test(id)) throw new Error(`extensions.json: invalid extension id ${escaped(id)}`);
    const record = records[id];
    if (!isObject(record)) throw new Error(`extensions.json: invalid record for ${id}`);

    const approved = own(record, 'approved');
    const commit = own(record, 'commit');
    const approvedCommit = own(record, 'approvedCommit');
    if (approved !== true || typeof commit !== 'string' || !FULL_SHA.test(commit) || typeof approvedCommit !== 'string' || !FULL_SHA.test(approvedCommit) || approvedCommit !== commit) {
      continue;
    }

    // An extension that adds no agent plugin is left out before its record is checked, so a record this version cannot read, such
    // as one a later version wrote, stops only the discovery of agent plugins it adds.
    const manifest = own(record, 'manifest');
    const rawPlugins = isObject(manifest) ? own(manifest, 'agentPlugins') : undefined;
    if (rawPlugins === undefined) continue;
    const source = own(record, 'source');
    if (typeof source !== 'string' || parseUrl(source) === null || !isObject(manifest) || manifestErrors(manifest).length > 0 || own(manifest, 'id') !== id) {
      throw new Error(`extensions.json: invalid approved record for ${id}`);
    }
    if (!Array.isArray(rawPlugins) || rawPlugins.length === 0) continue;

    if (!git) {
      git = program('git', env['PATH']);
      if (!git) throw new Error('git is in no absolute folder of PATH');
    }

    const verified = isBuiltIn(id) ? verifyBuiltIn(id, env) : verifyApprovedFolder(store, realStore ?? store, storeEntries, id, approvedCommit, manifest, git);
    for (const entry of rawPlugins) {
      if (!isObject(entry) || typeof own(entry, 'path') !== 'string') {
        throw new Error(`${id}: invalid agentPlugins entry`);
      }
      const dir = verifyPluginDir(id, verified, own(entry, 'path') as string);
      if (!seen.has(dir)) {
        seen.add(dir);
        out.push(dir);
      }
    }
  }

  return out;
}
