// The watcher's change probe (docs/watcher.md#change-probe): between two polls, one GraphQL query per repository reads the state of
// the pull requests the watcher handles, in the watcher's own process. A change ends the watcher's sleep early so its normal poll runs
// sooner; the probe's answer is never acted on, and the poll stays the source of truth.

// The least time between two probes, and the first wait after a failed one, which doubles with each failure in a row up to MAX_WAIT.
export const PROBE = 60_000;
const MAX_WAIT = 60 * 60_000;

// What a probe compares: head, state, draft, merge conflict, reviews, the last update and the count of check runs and statuses in
// each state, so a check that completes changes it while the rollup stays pending.
const FIELDS = 'headRefOid state isDraft mergeable updatedAt reviews { totalCount } commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) { checkRunCountsByState { state count } statusContextCountsByState { state count } } } } } }';

// One query for the pull requests numbers of one repository.
export const query = (numbers: number[]) => `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((n) => `p${n}: pullRequest(number: ${n}) { ${FIELDS} }`).join(' ')} } }`;

// The pull request URLs by repository (owner/name, lower case), each number once.
export function byRepo(urls: string[]) {
  const repos = new Map<string, number[]>();
  for (const url of urls) {
    const [owner, name, , n] = new URL(url).pathname.split('/').slice(1);
    const repo = `${owner}/${name}`.toLowerCase();
    const numbers = repos.get(repo) ?? [];
    if (!numbers.includes(Number(n))) numbers.push(Number(n));
    repos.set(repo, numbers);
  }
  return repos;
}

// The probe of one watcher. read(repo, query) answers the query for owner/name; log: one line per run of failed probes.
export function prober(read: (repo: string, query: string) => string, log: (line: string) => void, now = Date.now) {
  let watched = new Map<string, number[]>();
  let seen = new Map<string, string>();
  let wait = PROBE, next = 0;
  // Whether a watched pull request changed since the last read of its repository; none is read while a failure backs off.
  const changed = () => {
    if (now() < next) return false;
    let moved = false;
    try {
      for (const [repo, numbers] of watched) {
        const state = read(repo, query(numbers));
        if (seen.has(repo) && seen.get(repo) !== state) moved = true;
        seen.set(repo, state);
      }
      wait = PROBE;
      next = 0;
    } catch (e) {
      if (wait === PROBE) log(`change probe failed (${e instanceof Error ? e.message.trim().split('\n')[0] : String(e)}); polled only, next probe in ${wait / 60_000} minutes at the earliest`);
      next = now() + wait;
      wait = Math.min(wait * 2, MAX_WAIT);
    }
    return moved;
  };
  return {
    // After each poll: the pull requests it handled, those of unread repositories (owner/name, lower case, whose poll failed) kept from
    // before, then a read that sets what the next probes compare with.
    watch(handled: string[], unread: string[]) {
      const next = byRepo(handled);
      for (const repo of unread) if (watched.has(repo)) next.set(repo, watched.get(repo) as number[]);
      watched = next;
      seen = new Map();
      changed();
    },
    changed,
  };
}

// A hint (`cedarloom poll`) ends the current sleep once floor has passed; hints before or during a cycle make one early cycle, not one
// per hint. changed() runs once floor has passed and then every PROBE until the sleep ends: true ends it.
export function waker() {
  let hinted = false;
  let wake: (() => void) | undefined;
  const pause = (ms: number) => new Promise<void>((done) => { const timer = setTimeout(done, ms); wake = () => { clearTimeout(timer); done(); }; });
  return {
    hint: () => { hinted = true; wake?.(); },
    async sleep(ms: number, floor = 0, changed = () => false) {
      const end = Date.now() + ms;
      if (floor) await new Promise((done) => setTimeout(done, floor));
      while (!hinted && Date.now() < end && !changed()) await pause(Math.min(PROBE, end - Date.now()));
      wake = undefined;
      hinted = false;
    },
  };
}
