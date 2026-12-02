import { join } from 'node:path';
import { AgentName, type Refusal } from '@cedarloom/core';
import { fileKey } from './apply.ts';
import { entryAt } from './project-files.ts';
import { type Block, blockOnWay } from './write-roots.ts';

/** The folder of the agent homes, relative to the account's home folder; fixed in code like the project write roots. */
const HOMES = '.orca/bots';

/** Whether a home-relative path is the file that holds Claude Code's login, which no plan shows, copies or writes. */
export const isCredentials = (relative: string): boolean => fileKey(relative) === '.credentials.json';

const shown = (path: string): string => `~/${path}`;

const blocked = ({ found, at }: Block, home: string): Refusal => {
  if (found === 'link') return { code: 'plan.symlink', params: { path: shown(at) } };
  if (found === 'file') return { code: 'bots.home-not-folder', params: { path: shown(at) } };
  return { code: 'plan.folder-denied', params: { path: shown(home), denied: shown(at) } };
};

/**
 * The agent home `.orca/bots/<name>`, relative to `account`, the account's home folder. Refused for a name AgentName
 * does not allow, a link, file or denied folder on the way from `account` to the home, the home itself included, and a
 * missing `.orca/bots` or home, so nothing is written where the root does not exist.
 */
export const agentHome = (account: string, name: string): string | Refusal => {
  if (!AgentName.safeParse(name).success) return { code: 'bots.name-invalid', params: { name } };
  const home = `${HOMES}/${name}`;
  const block = blockOnWay(account, home);
  if (block !== undefined) return blocked(block, home);
  if (entryAt(join(account, HOMES)) === undefined) return { code: 'bots.root-missing', params: { path: shown(HOMES) } };
  const entry = entryAt(join(account, home));
  if (entry === undefined) return { code: 'bots.home-missing', params: { path: shown(home) } };
  return entry.isDirectory() ? home : { code: 'bots.home-not-folder', params: { path: shown(home) } };
};
