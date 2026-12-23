// The session profile folders an extension's accounts provider names in its reading (docs/providers/accounts.md#session-profile-folders),
// kept in the state folder for the usage scan and the cleanup, which run no extension code (claudeProjects and claudeProfiles of
// packages/shared/src/state.mts).
import { mkdirSync, readFileSync } from 'node:fs';
import type { AccountReading } from '@cedarloom/contracts/accounts';
import type { AgentUsage } from '@cedarloom/hosts/agent/contract';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { accountProfiles, accountProfilesFile, profilesRefusal, stateFolder } from '@cedarloom/shared/state';

// Keeps the folders of a good reading in place of its agent's before, which become past ones while they exist, as sessions in them can run
// on. A failed reading keeps those its provider named last, and makes another provider's past ones, under that provider's name: its own
// has named none yet. Returns the reading with each folder the scan skips and why, which the scan checks again at each read, or why the
// list was not kept. Never throws.
export function settleProfiles(provider: string, { profiles = [], ...usage }: AccountReading): AgentUsage {
  const { agent, state } = usage;
  const skipped = profiles.flatMap((folder) => { const why = profilesRefusal(folder); return why === null ? [] : [`${folder} (${why})`]; });
  try {
    const { [agent]: before, ...others } = accountProfiles();
    const failed = state === 'unknown';
    const past = [...new Set([...before?.folders ?? [], ...before?.past ?? []])].filter((folder) => !profiles.includes(folder) && profilesRefusal(folder) !== 'does not exist');
    const now = failed && before?.provider === provider ? before : { provider: failed ? before?.provider ?? '' : provider, folders: failed ? [] : profiles, ...(past.length ? { past } : {}) };
    // Nothing to keep of a built-in provider, which has no profiles, or of a first reading that failed.
    const next = JSON.stringify(now.provider.includes('/') || now.past ? { ...others, [agent]: now } : others);
    let kept = '{}';
    try { kept = readFileSync(accountProfilesFile(), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    if (next !== kept) {
      mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
      writeFileAtomic(accountProfilesFile(), next);
    }
  } catch (e) { skipped.push(`the list was not kept: ${(e as Error).message}`); }
  return skipped.length ? { ...usage, skipped } : usage;
}
