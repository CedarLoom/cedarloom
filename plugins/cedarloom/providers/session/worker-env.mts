// The environment and the git the session providers and the dev container script run a worker's programs with.
import { hookFreeGit } from '../../core/git.mts';

// The caller's GIT_* variables would point the worker at another repository; inside a git hook its -c settings go too.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
export const workerEnv = (): NodeJS.ProcessEnv => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k))));
};

// A worker shares the repository's git config: no hook, fsmonitor, replace ref or lazy fetch it configured runs here.
export const git = (dir: string, ...args: string[]) => hookFreeGit(dir)(...args).trim();
