// When each host takes calls again after it limited them. CedarLoom's processes on this machine share the pauses in host-pauses.json of
// the watcher's state folder, so one that starts knows a limit another met.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { withLock } from '@cedarloom/shared/lock';
import { stateFolder } from '@cedarloom/shared/state';

// until: when calls go out again (epoch ms); wait: how long a pause of a host that names no time lasts, which its next limit in a row doubles;
// why: what holds the calls where no rate limit does.
export type Pause = { until: number; wait?: number; why?: string };
// The pauses by host, as its URL names it (github.com, git.example.com:3000). delete: a call got through.
export type Pauses = { get: (host: string) => Pause | undefined; set: (host: string, pause: Pause) => unknown; delete: (host: string) => unknown };

// What holds calls whose pause names nothing else.
export const AFTER_LIMIT = 'after a rate limit';
// The longest pause taken from the file, so neither a clock set back nor a damaged file holds a host for good.
const LONGEST = 24 * 60 * 60_000;
const fileOf = () => join(stateFolder(), 'watcher', 'host-pauses.json');
const valid = (p: Partial<Pause> | null | undefined): p is Pause => typeof p?.until === 'number' && p.until <= Date.now() + LONGEST && (p.wait === undefined || typeof p.wait === 'number');
// A file that is missing or cannot be read holds nobody: the host says it again.
function shared(): Record<string, Pause> {
  try {
    const kept = JSON.parse(readFileSync(fileOf(), 'utf8')) as Record<string, Partial<Pause> | null> | null;
    return Object.fromEntries(Object.entries(kept ?? {}).filter((entry): entry is [string, Pause] => valid(entry[1])));
  } catch { return {}; }
}
function edit(change: (all: Record<string, Pause>) => void) {
  const file = fileOf();
  mkdirSync(dirname(file), { recursive: true });
  withLock(`${file}.lock`, () => {
    const all = shared();
    change(all);
    writeFileAtomic(file, `${JSON.stringify(all, null, 2)}\n`);
  }, 1000);
}
// The pauses of this process alone: a budget it keeps for others, and a limit the file did not take, as in a sandbox.
const own = new Map<string, Pause>();
export const hostPauses: Pauses = {
  get: (host) => {
    const mine = own.get(host), theirs = shared()[host];
    return mine && theirs ? (mine.until > theirs.until ? mine : theirs) : mine ?? theirs;
  },
  set: (host, { until, ...how }) => {
    const pause = { ...how, until: Math.min(until, Date.now() + LONGEST) };
    if (pause.why !== undefined) { own.set(host, pause); return; }
    try { edit((all) => { if (!((all[host]?.until ?? 0) > pause.until)) all[host] = pause; }); } catch { own.set(host, pause); }
  },
  delete: (host) => {
    own.delete(host);
    // Under the lock another process may have met the next limit.
    if (shared()[host]) try { edit((all) => { if ((all[host]?.until ?? 0) <= Date.now()) delete all[host]; }); } catch { /* it has passed all the same */ }
  },
};
