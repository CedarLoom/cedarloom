// The session profile folders an extension's accounts provider names in its reading (docs/providers/accounts.md#session-profile-folders),
// kept in the state folder for the usage scan, which runs no extension code (claudeProjects of packages/shared/src/state.mts).
import { mkdirSync } from 'node:fs';
import type { AccountReading } from '@cedarloom/contracts/accounts';
import type { AgentUsage } from '@cedarloom/hosts/agent/contract';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { accountProfiles, accountProfilesFile, profilesRefusal, stateFolder } from '@cedarloom/shared/state';

// Keeps the folders of a good reading in place of its agent's before; a failed one keeps those its provider named last, and drops
// another provider's. Returns the reading with each folder the scan skips and why, which the scan checks again at each read, or why the
// list was not kept. Never throws.
export function settleProfiles(provider: string, { profiles = [], ...usage }: AccountReading): AgentUsage {
  const { agent, state } = usage;
  const skipped = profiles.flatMap((folder) => { const why = profilesRefusal(folder); return why === null ? [] : [`${folder} (${why})`]; });
  try {
    const kept = accountProfiles();
    const { [agent]: before, ...others } = kept;
    const failed = state === 'unknown' && before?.provider === provider;
    const next = failed ? kept : { ...others, ...(profiles.length ? { [agent]: { provider, folders: profiles } } : {}) };
    if (JSON.stringify(next) !== JSON.stringify(kept)) {
      mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
      writeFileAtomic(accountProfilesFile(), JSON.stringify(next));
    }
  } catch (e) { skipped.push(`the list was not kept: ${(e as Error).message}`); }
  return skipped.length ? { ...usage, skipped } : usage;
}
