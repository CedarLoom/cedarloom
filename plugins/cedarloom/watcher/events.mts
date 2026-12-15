// The watcher's change probe (docs/watcher/index.md#change-probe): between two polls, one GraphQL query per repository reads the state of
// the pull requests the watcher handles, in the watcher's own process. A change ends the watcher's sleep early so its normal poll runs
// sooner; the probe's answer is never acted on, and the poll stays the source of truth.

// The least time between two probes, and a repository's first wait after a failed read, which doubles with each failure in a row up
// to MAX_WAIT.
const PROBE = 60_000;
const MAX_WAIT = 60 * 60_000;

// What a probe compares: head, state, draft, merge conflict, reviews, the last update and the count of check runs and statuses in
// each state, so a check that completes changes it while the rollup stays pending.
const FIELDS = 'headRefOid state isDraft mergeable updatedAt reviews { totalCount } commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) { checkRunCountsByState { state count } statusContextCountsByState { state count } } } } } }';

// One query for the pull requests numbers of one repository.
const query = (numbers: number[]) => `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((n) => `p${n}: pullRequest(number: ${n}) { ${FIELDS} }`).join(' ')} } }`;

// A pull request by its repository and number.
export type Pull = { repo: string; number: number };
// The pull request numbers by repository (lower case), each number once.
export function byRepo(pulls: Pull[]) {
  const repos = new Map<string, number[]>();
  for (const { repo: name, number } of pulls) {
    const repo = name.toLowerCase();
    const numbers = repos.get(repo) ?? [];
    if (!numbers.includes(number)) numbers.push(number);
    repos.set(repo, numbers);
  }
  return repos;
}

// The probe of one watcher. read(repo, query) answers the query for owner/name; log: one line when a repository's reads start to
// fail; paused: whether GitHub calls are held (a rate limit, a short budget), which reads nothing and counts as no failure.
export function prober(read: (repo: string, query: string) => string, log: (line: string) => void, paused: () => boolean, now = Date.now) {
  let watched = new Map<string, number[]>();
  let seen = new Map<string, string>();
  // The repositories whose last read failed: the wait after the next failure, and when the next read may run.
  const failing = new Map<string, { wait: number; next: number }>();
  // Whether a watched pull request changed since the last read of its repository. A repository whose read failed is skipped until its
  // wait ends, and the others are still read.
  const changed = () => {
    let moved = false;
    for (const [repo, numbers] of watched) {
      const failed = failing.get(repo);
      if (paused()) break;
      if (failed && now() < failed.next) continue;
      try {
        const state = read(repo, query(numbers));
        if (seen.has(repo) && seen.get(repo) !== state) moved = true;
        seen.set(repo, state);
        failing.delete(repo);
      } catch (e) {
        if (paused()) break;
        const wait = failed?.wait ?? PROBE;
        if (!failed) log(`${repo}: change probe failed (${e instanceof Error ? e.message.trim().split('\n')[0] : String(e)}); polled only, read again after a wait that doubles from a minute up to an hour`);
        failing.set(repo, { wait: Math.min(wait * 2, MAX_WAIT), next: now() + wait });
      }
    }
    return moved;
  };
  return {
    // After each poll: the pull requests it handled, those of unread repositories (lower case, whose poll failed) kept from before,
    // then a read that sets what the next probes compare with.
    watch(handled: Pull[], unread: string[]) {
      const next = byRepo(handled);
      for (const repo of unread) if (watched.has(repo)) next.set(repo, watched.get(repo) as number[]);
      watched = next;
      for (const repo of failing.keys()) if (!watched.has(repo)) failing.delete(repo);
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
