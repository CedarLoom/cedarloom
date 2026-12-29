// The watcher's change probe (docs/watcher/index.md#change-probe): between two polls, one read per repository takes a digest of the
// state of the pull requests the watcher handles (the repository provider's pullRequestDigest), in the watcher's own process. A change ends the watcher's sleep early so its normal poll runs
// sooner; the probe's answer is never acted on, and the poll stays the source of truth.

// The least time between two probes, and a repository's first wait after a failed read, which doubles with each failure in a row up
// to MAX_WAIT.
const PROBE = 60_000;
const MAX_WAIT = 60 * 60_000;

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

// The probe of one watcher. read(repo, numbers) gives the digest of pull requests numbers of repo; log: one line when a repository's reads start to
// fail; paused: whether the calls to a repository's host are held (a rate limit, a short budget), which reads nothing and counts as no failure.
export function prober(read: (repo: string, numbers: number[]) => string | Promise<string>, log: (line: string) => void, paused: (repo: string) => boolean, now = Date.now) {
  let watched = new Map<string, number[]>();
  let seen = new Map<string, string>();
  // The repositories whose last read failed: the wait after the next failure, and when the next read may run.
  const failing = new Map<string, { wait: number; next: number }>();
  // Whether repo changed since its last read. One whose read failed is skipped until its wait ends.
  const moved = async (repo: string, numbers: number[]): Promise<boolean> => {
    const failed = failing.get(repo), known = seen;
    if (paused(repo) || (failed && now() < failed.next)) return false;
    try {
      const state = await read(repo, numbers), before = known.get(repo);
      known.set(repo, state);
      failing.delete(repo);
      return before !== undefined && before !== state;
    } catch (e) {
      if (paused(repo)) return false;
      const wait = failed?.wait ?? PROBE;
      if (!failed) log(`${repo}: change probe failed (${e instanceof Error ? e.message.trim().split('\n')[0] : String(e)}); polled only, read again after a wait that doubles from a minute up to an hour`);
      failing.set(repo, { wait: Math.min(wait * 2, MAX_WAIT), next: now() + wait });
      return false;
    }
  };
  // Whether a watched pull request changed since the last read of its repository; the repositories are read beside each other.
  const changed = async () => (await Promise.all([...watched].map(([repo, numbers]) => moved(repo, numbers)))).includes(true);
  return {
    // After each poll: the pull requests it handled, those of unread repositories (lower case, whose poll failed) kept from before,
    // then a read that sets what the next probes compare with.
    async watch(handled: Pull[], unread: string[]) {
      const next = byRepo(handled);
      for (const repo of unread) if (watched.has(repo)) next.set(repo, watched.get(repo) as number[]);
      watched = next;
      for (const repo of failing.keys()) if (!watched.has(repo)) failing.delete(repo);
      seen = new Map();
      await changed();
    },
    changed,
  };
}

// A hint (`cedarloom poll`) ends the current sleep once floor has passed; hints before or during a cycle make one early cycle, not one
// per hint. changed() runs beside the sleep once floor has passed and then every PROBE until it ends: true ends it. step() has work run at
// once, within the floor too, and the sleep goes on after it; one given during a cycle or work runs next, or goes into the cycle that is due. Returns how long the computer
// slept meanwhile (ms): what the wall clock moved past the length of each pause, as the monotonic clock may go on in a computer's sleep
// (macOS) or stop (Linux). Only the pauses count, never a poll or work, which block the timers while awake.
// shortcut: a clock set forward by hand during a pause counts as sleep; compare with the system's own sleep record once that matters.
export function waker() {
  let hinted = false, stepped = false, sleeps = 0;
  let wake: (() => void) | undefined;
  const pause = async (ms: number) => {
    const from = Date.now();
    await new Promise<void>((done) => { const timer = setTimeout(done, ms); wake = () => { clearTimeout(timer); done(); }; });
    wake = undefined;
    return Math.max(0, Date.now() - from - ms);
  };
  const hint = () => { hinted = true; wake?.(); };
  return {
    hint,
    step: () => { stepped = true; wake?.(); },
    async sleep(ms: number, floor = 0, changed: () => boolean | Promise<boolean> = () => false, work: () => Promise<void> = async () => {}) {
      // The monotonic clock: a wall clock set back would make the wait longer.
      const began = performance.now(), mine = ++sleeps;
      let slept = 0, probe = began + floor;
      for (;;) {
        const now = performance.now(), held = began + floor - now;
        if (held <= 0 && (hinted || now >= began + ms)) break;
        if (stepped) {
          stepped = false;
          await work();
          continue;
        }
        if (now >= probe) {
          probe = now + PROBE;
          // One that ends after this sleep says nothing of the next.
          void Promise.resolve(changed()).then((moved) => { if (moved && mine === sleeps) hint(); });
        }
        slept += await pause(Math.ceil(held > 0 ? held : Math.min(probe, began + ms) - now));
      }
      sleeps++;
      hinted = false;
      return slept;
    },
  };
}
