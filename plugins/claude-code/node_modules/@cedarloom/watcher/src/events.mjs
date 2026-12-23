const PROBE = 6e4;
const MAX_WAIT = 60 * 6e4;
function byRepo(pulls) {
  const repos = /* @__PURE__ */ new Map();
  for (const { repo: name, number } of pulls) {
    const repo = name.toLowerCase();
    const numbers = repos.get(repo) ?? [];
    if (!numbers.includes(number)) numbers.push(number);
    repos.set(repo, numbers);
  }
  return repos;
}
function prober(read, log, paused, now = Date.now) {
  let watched = /* @__PURE__ */ new Map();
  let seen = /* @__PURE__ */ new Map();
  const failing = /* @__PURE__ */ new Map();
  const changed = () => {
    let moved = false;
    for (const [repo, numbers] of watched) {
      const failed = failing.get(repo);
      if (paused()) break;
      if (failed && now() < failed.next) continue;
      try {
        const state = read(repo, numbers);
        if (seen.has(repo) && seen.get(repo) !== state) moved = true;
        seen.set(repo, state);
        failing.delete(repo);
      } catch (e) {
        if (paused()) break;
        const wait = failed?.wait ?? PROBE;
        if (!failed) log(`${repo}: change probe failed (${e instanceof Error ? e.message.trim().split("\n")[0] : String(e)}); polled only, read again after a wait that doubles from a minute up to an hour`);
        failing.set(repo, { wait: Math.min(wait * 2, MAX_WAIT), next: now() + wait });
      }
    }
    return moved;
  };
  return {
    // After each poll: the pull requests it handled, those of unread repositories (lower case, whose poll failed) kept from before,
    // then a read that sets what the next probes compare with.
    watch(handled, unread) {
      const next = byRepo(handled);
      for (const repo of unread) if (watched.has(repo)) next.set(repo, watched.get(repo));
      watched = next;
      for (const repo of failing.keys()) if (!watched.has(repo)) failing.delete(repo);
      seen = /* @__PURE__ */ new Map();
      changed();
    },
    changed
  };
}
function waker() {
  let hinted = false;
  let wake;
  const pause = (ms) => new Promise((done) => {
    const timer = setTimeout(done, ms);
    wake = () => {
      clearTimeout(timer);
      done();
    };
  });
  return {
    hint: () => {
      hinted = true;
      wake?.();
    },
    async sleep(ms, floor = 0, changed = () => false) {
      const end = Date.now() + ms;
      if (floor) await new Promise((done) => setTimeout(done, floor));
      while (!hinted && Date.now() < end && !changed()) await pause(Math.min(PROBE, end - Date.now()));
      wake = void 0;
      hinted = false;
    }
  };
}
export {
  byRepo,
  prober,
  waker
};
