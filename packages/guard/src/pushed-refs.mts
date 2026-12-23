// The release check of git's pre-push hook (packages/config/src/push-hook.mts): judges the tags git names for a push, as actions.release
// passes them, and writes a refused push to the action log. git gives the refs and the address it pushes to, so nothing here reads a command.
import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, sep } from 'node:path';
import { hookConfig } from '@cedarloom/config/hook-config';
import { NEXT, RELEASE } from '@cedarloom/config/guard-names';
import { sh } from '@cedarloom/shared/child';
import { gitProgram } from '@cedarloom/shared/git';
import { logActions } from './action-log.mts';
import { plainTag } from './github.mts';

// The folder on this machine an address names as git reads it, or null: a path, or a file URL without a host. A path that starts with ~
// is the receiving side's to expand.
function folderOf(address: string): string | null {
  if (address.startsWith('file:///')) return decodeURIComponent(address.slice('file://'.length));
  return /^[^/]*:|^~/.test(address) ? null : address;
}
// Whether address, as a push in folder names it, is a repository inside one of the folders, with every link followed, its git directory's too.
function isTemporary(address: string, folder: string, folders: string[]): boolean {
  try {
    const path = folderOf(address);
    if (path === null) return false;
    // As the system reads it: a link before a .. is followed first.
    const place = realpathSync.native(isAbsolute(path) ? path : `${folder}/${path}`);
    const inside = (p: string) => folders.some((f) => p.startsWith(`${f}${sep}`));
    return inside(place) && inside(realpathSync.native(sh(place, gitProgram() ?? '', ['rev-parse', '--path-format=absolute', '--git-common-dir'], 5000, { GIT_CEILING_DIRECTORIES: dirname(place) }).trimEnd()));
  } catch {
    return false;
  }
}

// The tags the lines git gives a pre-push hook name on the remote: local ref, its object, remote ref, its object. The local ref stands as
// typed and may hold blanks, so a line is read from its end.
function tagsOf(lines: string): string[] {
  return lines.split('\n').filter(Boolean).flatMap((line) => {
    const ref = line.split(' ').at(-2);
    if (!ref?.startsWith('refs/')) throw new Error('a line of git it cannot read');
    return /^refs\/tags\//i.test(ref) ? [ref] : [];
  });
}

/** The refusal for a push of the refs in lines, as git gives them to a pre-push hook, to address, or null where it passes. project: the
 * session's folder, whose config decides with that of folder, where the push runs; temporary: the folders whose repositories are no real remote. */
export async function refusedPush(lines: string, address: string, { project, temporary }: { project: string; temporary: string[] }, folder: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const refs = tagsOf(lines);
  if (!refs.length || isTemporary(address, folder, temporary)) return null;
  const configs: Awaited<ReturnType<typeof hookConfig>>[] = [];
  for (const place of new Set([project, folder])) configs.push(await hookConfig('guard', place, env, true));
  const passes = (tag: string | undefined) => configs.every((c) => !('warning' in c) && (!c.settings.features.guard || c.settings.passes('release', tag)));
  const refused = refs.find((ref) => !passes(plainTag(ref.replace(/^refs\/tags\//i, ''))));
  if (refused === undefined) return null;
  const notice = configs.map((c) => ('notice' in c ? ` ${c.notice}` : '')).find(Boolean) ?? '';
  // The guard logs the command of a push that passes.
  logActions([{ kind: 'git push', action: 'release', refused: true, command: `git push ${refs.join(' ')}` }], env);
  return `CedarLoom guard refused ${RELEASE}: the push holds \`${refused}\`. ${NEXT[RELEASE]}${notice}`;
}
