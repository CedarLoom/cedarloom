// Where a session's folder lies in its repository, apart from items.mts, whose yaml package the CLI's bundle may not hold.
import { realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

// The real path of a folder, the path itself where it is none.
export const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };
// cwd and its parents up to the root of its repository by their real paths, the root first; only cwd outside a repository.
export function chain(cwd: string): string[] {
  const dirs = [real(cwd)];
  while (!statSync(join(dirs[0]!, '.git'), { throwIfNoEntry: false })) {
    const parent = dirname(dirs[0]!);
    if (parent === dirs[0]) return [real(cwd)];
    dirs.unshift(parent);
  }
  return dirs;
}
