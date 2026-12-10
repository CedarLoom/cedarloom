// The watcher's event hint (docs/watcher.md#event-hint): one `gh event listen` child per pull request the watcher handles, up to a cap.
// Any event ends the watcher's sleep early so its normal poll runs sooner; the event itself is never read, and the poll stays the
// source of truth. A listener that fails leaves its pull request to the poll: no version, preview or subscription check.
import { execFile, spawn, type ChildProcess } from 'node:child_process';

const TYPES = ['check_suite.status.changed', 'review.submitted', 'state.changed', 'head.changed', 'merge_conflict'].map((e) => `com.github.pull_request.${e}.v1`);
const EVENTS = TYPES.join(',');
// About 46 MB per listener, and far below GitHub's 100 concurrent requests per account. It bounds running listeners; the 100
// subscriptions a gh login shares stay free as the watcher deletes a pull request's subscription when it stops its listener.
const MAX_LISTENERS = 20;
// gh's exit status when --timeout ends a listener: it starts again on the next cycle.
const TIMED_OUT = 8;

// The listeners to stop (their pull request is no longer handled: merged, closed, skipped) and to start: each handled pull request
// without one, in the poll's order, while fewer than cap run. failed: pull requests whose listener failed, polled only.
export function plan(handled: string[], live: string[], failed: ReadonlySet<string>, cap = MAX_LISTENERS) {
  const stop = live.filter((url) => !handled.includes(url));
  const start = [...new Set(handled)].filter((url) => !live.includes(url) && !failed.has(url)).slice(0, Math.max(0, cap - live.length + stop.length));
  return { stop, start };
}

// A hint ends the current sleep once floor has passed; hints before or during a cycle make one early cycle, not one per event.
export function waker() {
  let hinted = false;
  let wake: (() => void) | undefined;
  return {
    hint: () => { hinted = true; wake?.(); },
    async sleep(ms: number, floor = 0) {
      if (floor) await new Promise((done) => setTimeout(done, floor));
      if (!hinted) await new Promise<void>((done) => { const timer = setTimeout(done, ms - floor); wake = () => { clearTimeout(timer); done(); }; });
      wake = undefined;
      hinted = false;
    },
  };
}

// The listeners of one watcher: update after each cycle, stop when it exits. gh: its file; log: one line per failed listener or subscription delete.
export function listeners(gh: string, env: NodeJS.ProcessEnv, hint: () => void, log: (line: string) => void) {
  const live = new Map<string, ChildProcess>();
  const failed = new Set<string>();
  const stop = (url: string) => { live.get(url)?.kill(); live.delete(url); };
  const run = (args: string[]) => new Promise<string>((done, fail) => {
    execFile(gh, args, { env, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL', windowsHide: true }, (e, out) => (e ? fail(e) : done(out)));
  });
  // Only the subscription of this pull request with exactly the watcher's event types: a listen with other types keeps its own, and
  // another watcher on this gh login listening on the pull request shares this one, so it may lose its events until its next restart.
  // A failed delete leaves the subscription to expire, 24 hours after creation.
  const unsubscribe = async (url: string) => {
    try {
      const subs: { id: string; resourceUrl: string; eventTypes: string[] }[] = JSON.parse(await run(['event', 'subscription', 'list', '--limit', '1000', '--json', 'id,resourceUrl,eventTypes']));
      const ours = subs.filter((s) => s.resourceUrl === url && [...s.eventTypes].sort().join() === [...TYPES].sort().join());
      // A listener started again meanwhile reuses the subscription.
      for (const s of ours) if (!live.has(url)) await run(['event', 'subscription', 'delete', s.id]);
    } catch (e) {
      log(`${url}: event subscription not deleted (${e instanceof Error ? e.message.trim().split('\n').at(-1) : String(e)}); it expires 24 hours after creation`);
    }
  };
  return {
    // unread: the repositories (owner/name, lower case) whose poll failed, whose listeners stay.
    update(handled: string[], unread: string[]) {
      const kept = [...live.keys()].filter((url) => unread.includes(new URL(url).pathname.split('/').slice(1, 3).join('/').toLowerCase()));
      const next = plan([...handled, ...kept], [...live.keys()], failed);
      for (const url of next.stop) { stop(url); void unsubscribe(url); }
      for (const url of next.start) {
        // Not detached: in the process group of the watcher and its supervisor, which `stop` signals after it had to kill the watcher.
        const child = spawn(gh, ['event', 'listen', '--resource', url, '--event', EVENTS, '--follow', '--timeout', '1h'], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        let last = '';
        child.stdout?.on('data', hint);
        child.stderr?.on('data', (d: Buffer) => { last = String(d).trim().split('\n').at(-1) || last; });
        const end = (why: string) => {
          // A listener the watcher stopped, or one already ended.
          if (live.get(url) !== child) return;
          live.delete(url);
          if (why === String(TIMED_OUT)) return;
          failed.add(url);
          log(`${url}: event listener ended (${why})${last ? `: ${last}` : ''}; polled only`);
        };
        child.on('error', (e) => end(e.message));
        child.on('close', (code, signal) => end(String(code ?? signal)));
        live.set(url, child);
      }
    },
    stopAll: () => [...live.keys()].forEach(stop),
  };
}
