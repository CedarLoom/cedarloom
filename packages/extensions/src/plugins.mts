// Discovers verified agent plugin folders declared by approved extensions in the user-scope extension store
// ($XDG_STATE_HOME/cedarloom/extensions/). Unapproved extensions are skipped; tampered approved extensions,
// symlink escapes, git redirects, or corrupt store metadata fail closed.
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { program } from '@cedarloom/shared/git';
import { stateFolder } from '@cedarloom/shared/state';
import { escaped } from '@cedarloom/shared/child';
import { FULL_SHA, inFolder, manifestErrors } from '@cedarloom/contracts/manifest';
import { ID, parseUrl } from '@cedarloom/contracts/names';
import { isObject } from '@cedarloom/contracts/schema';
import { gitStderr, readRegularJsonFile, verifyApprovedFolder, verifyStoreDir } from './verify.mts';

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

function verifyPluginDir(
  id: string,
  realFolder: string,
  approvedCommit: string,
  localGit: (...args: string[]) => string,
  relPath: string,
): string {
  if (!inFolder(relPath)) throw new Error(`${id}: invalid agentPlugin path ${escaped(relPath)}`);
  const parts = relPath.split('/');
  let cur = realFolder;
  for (const part of parts) {
    cur = join(cur, part);
    let st;
    try {
      st = lstatSync(cur);
    } catch {
      throw new Error(`${id}: agentPlugin path ${escaped(relPath)} does not exist`);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`${id}: agentPlugin path ${escaped(relPath)} must be a real directory with no symbolic links`);
    }
  }
  const realPlugin = realpathSync(resolve(realFolder, relPath));
  if (!realPlugin.startsWith(`${realFolder}${sep}`)) {
    throw new Error(`${id}: agentPlugin path ${escaped(relPath)} resolves outside the extension folder`);
  }

  let treeOut: string;
  try {
    treeOut = localGit('ls-tree', '-r', '-z', approvedCommit, '--', relPath);
  } catch (e) {
    throw new Error(`${id}: cannot inspect agentPlugin ${escaped(relPath)} in approved commit: ${gitStderr(e)}`);
  }
  const prefix = `${relPath}/`;
  let regularCount = 0;
  for (const entry of treeOut.split('\0')) {
    if (!entry) continue;
    const match = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\t([\s\S]+)$/.exec(entry);
    if (!match || !match[3]!.startsWith(prefix)) {
      throw new Error(`${id}: agentPlugin ${escaped(relPath)} contains a symbolic link, gitlink or non-regular entry in approved commit ${approvedCommit}`);
    }
    regularCount += 1;
  }
  if (regularCount === 0) {
    throw new Error(`${id}: agentPlugin ${escaped(relPath)} has no tracked files in approved commit ${approvedCommit}`);
  }
  return realPlugin;
}

// Returns verified real folder paths for every agentPlugin declared by an approved extension in the user-scope store.
export function approvedAgentPlugins(env: NodeJS.ProcessEnv = process.env): string[] {
  const store = join(stateFolder(env), 'extensions');
  const realStore = verifyStoreDir(store);
  if (!realStore) return [];

  const parsedRecords = readRegularJsonFile(join(store, 'extensions.json'), 'extensions.json');
  if (parsedRecords === undefined) return [];
  if (!isObject(parsedRecords)) throw new Error('extensions.json: must be a JSON object');

  const storeEntries = readdirSync(store);
  const out: string[] = [];
  const seen = new Set<string>();
  let git: string | undefined;

  for (const id of Object.keys(parsedRecords).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!ID.test(id)) throw new Error(`extensions.json: invalid extension id ${escaped(id)}`);
    const record = parsedRecords[id];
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

    const verified = verifyApprovedFolder(store, realStore, storeEntries, id, approvedCommit, manifest, git);
    for (const entry of rawPlugins) {
      if (!isObject(entry) || typeof own(entry, 'path') !== 'string') {
        throw new Error(`${id}: invalid agentPlugins entry`);
      }
      const dir = verifyPluginDir(id, verified.realFolder, verified.commit, verified.localGit, own(entry, 'path') as string);
      if (!seen.has(dir)) {
        seen.add(dir);
        out.push(dir);
      }
    }
  }

  return out;
}
