// The repository of a folder, by its git origin.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { originRepository } from '@cedarloom/contracts/names';
import { gitProgram, hookFreeGit } from '@cedarloom/shared/git';
import { Refused, shown } from './values.mts';

// Variables that point git at another repository than the project's, and the -c settings of the command whose git hook runs this.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;

// git's environment without the caller's repository variables, and inside a git hook without its -c settings; no prompt.
export function gitEnv() {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))), GIT_TERMINAL_PROMPT: '0' };
}
export const runGit = (git: string, folder: string, args: string[]) => execFileSync(git, ['-C', folder, ...args], { env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true }).trim();

// The repository the project's origin names, as any registered repository provider parses it, or undefined without
// git, a repository or an origin. The origin picks the user config's repos entry, and with it the providers, so it cannot wait for them.
export function originRepo(project: string): string | undefined {
  const git = gitProgram();
  if (!git) return undefined;
  try {
    return originRepository(runGit(git, project, ['remote', 'get-url', 'origin']));
  } catch (error) {
    // Exit 2: no remote named origin; 128: no git repository there.
    const status = (error as { status?: number }).status;
    if (status === 2 || status === 128) return undefined;
    throw new Refused(`${project}: git could not read origin's URL: ${shown((error as Error).message.split('\n')[0] ?? '')}`);
  }
}
// originRepo(project), read at the first call alone, so one load runs git once however often it asks.
export function originOnce(project: string): () => string | undefined {
  let read: { repo: string | undefined } | undefined;
  return () => (read ??= { repo: originRepo(project) }).repo;
}

// A repository name the usage scan stores: two words of letters, digits and . _ - joined by a slash.
export const USAGE_REPO = /^(?!\.\.?\/)[\w.-]{1,100}\/(?!\.\.?$)[\w.-]{1,100}$/;
// The repository a folder belongs to, for the usage scan: owner/repo from the last two parts of the path of its origin's URL on any
// host, else (no origin, or one that is a local path or a file: URL) local/<the folder name of its main work tree>, so its worktrees
// count as one; in lower case, as GitHub ignores the case of a name; null when the URL's path has fewer than two parts or the name
// other characters, undefined when the folder is no git work tree (or git is missing or fails there). A sandboxed worker writes its
// folder's git config, so git runs there without hooks or a config that runs a command (hookFreeGit).
export function usageRepo(folder: string): string | null | undefined {
  const bin = gitProgram();
  if (!bin || !existsSync(folder)) return undefined;
  const git = hookFreeGit(folder, bin, 10_000);
  let name = '';
  try {
    const url = git('remote', 'get-url', 'origin').trim();
    // The path after the host of a URL with a scheme other than file:, or after the colon of the scp form [user@]host:path.
    const path = /^(?!file:)[a-z][a-z0-9+.-]*:\/\/[^/?#\\]*\/(.*)$/i.exec(url)?.[1] ?? (/^[a-z][a-z0-9+.-]*:\/\/|^file:|^[a-z]:[\\/]/i.test(url) ? undefined : /^(?:[^@/:\s]+@)?[^@/:\s]+:(.*)$/.exec(url)?.[1]);
    if (path !== undefined) {
      const parts = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/');
      if (parts.length < 2) return null;
      name = parts.slice(-2).join('/');
    }
  } catch (error) {
    if ((error as { status?: number }).status !== 2) return undefined;
  }
  if (!name) {
    try {
      const common = git('rev-parse', '--path-format=absolute', '--git-common-dir').trim();
      name = `local/${basename(common) === '.git' ? basename(dirname(common)) : basename(common).replace(/\.git$/, '')}`;
    } catch {
      return undefined;
    }
  }
  return USAGE_REPO.test(name) ? name.toLowerCase() : null;
}
