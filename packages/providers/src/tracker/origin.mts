// The repository of the current folder, for a forge whose API needs its name.
import { gitProgram, hookFreeGit } from '@cedarloom/shared/git';
import type { RepositoryLinks } from '@cedarloom/contracts/tracker';

// The repository the origin of the current checkout names on the host links reads its URLs of.
export function originFromCwd(links: RepositoryLinks): string {
  const git = gitProgram();
  if (!git) throw new Error('git is not on PATH to resolve the current repository');
  const url = hookFreeGit(process.cwd(), git, 10_000)('remote', 'get-url', 'origin').trim();
  const repo = links.parseRepository(url);
  if (!repo) throw new Error('origin URL names no repository on the configured host');
  return repo;
}
