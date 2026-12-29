// GitHub reads that several repositories' polls make later, made for a few repositories at once: beside the caller (beside), or while
// it waits (read). A decision is synchronous, so the reads it waits for run on threads, each one gh call at a time; the caller lets each out through its rate gate.
import type { ExecFileSyncOptions } from 'node:child_process';
import { MessageChannel, type MessagePort, receiveMessageOnPort, Worker } from 'node:worker_threads';
import { execFree, freeLimit, freeTime } from '@cedarloom/shared/free-loop';

// The repositories read at once: GitHub asks for few calls at a time (https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api).
const AT_ONCE = 4;
// A repository whose reads take this long holds up no other one: no further read goes out for it, and it takes its turn last.
const SLOW = 15_000;
// An older answer is not used, but read again.
const FRESH = 60_000;
// A repository read beside the caller for this long, while the loop was free, is late: its caller goes on without it, and its place goes to the next one.
const LATE = 5_000;
// The most repositories read beside the caller, the late ones with them.
const MOST_BESIDE = 12;
// Past gh's own time limit (120 s): a thread that does not answer by then is given up.
const GIVE_UP = 130_000;

export type Command = { file: string; args: string[]; options: ExecFileSyncOptions };
type Failure = { message: string; status?: number | null; signal?: string | null; code?: string; stdout?: string; stderr?: string };
type Answer = { out: string } | { error: Failure };
type WorkerData = { port: MessagePort; done: Int32Array };
// beside: no thread brings its answer, so nothing may wait for it.
type Read = { repo: string; at: number; beside?: true; answer?: Answer };
type Thread = { worker: Worker; port: MessagePort; read?: Read & { args: string[] } | undefined };
// reads: every read of repo, through the budget, each caught on its own. It runs again after each round of answers, until none is missing.
export type Ahead = { repo: string; reads: () => void };

// shortcut: a process that exits waits for a call that runs, up to its time limit, as it does for one of its own; run gh with execFile once that delays a stop too long.
// The code of a thread. It runs from its source, as http-worker.mts serve does, so it uses nothing from outside its own body.
function serve(): void {
  const { port, done } = process.getBuiltinModule('node:worker_threads').workerData as WorkerData;
  const { execFileSync } = process.getBuiltinModule('node:child_process');
  port.on('message', ({ file, args, options }: Command) => {
    let answer: Answer;
    try { answer = { out: String(execFileSync(file, args, options)) }; } catch (e) {
      const { message, status, signal, code, stdout, stderr } = e as Required<Failure>;
      answer = { error: { message, status, signal, code, stdout, stderr } };
    }
    port.postMessage(answer);
    Atomics.add(done, 0, 1);
    Atomics.notify(done, 0);
  });
}

const FIELDS = new Set(['-X', '--method', '-f', '--raw-field', '-F', '--field', '--input']);
// Whether gh args only read; a call it does not know counts as a write.
const isRead = (args: string[]) => (args[0] !== 'api' ? ['pr', 'issue', 'repo', 'run', 'label'].includes(args[0]!) && ['list', 'view', 'checks'].includes(args[1]!)
  : args[1] === 'graphql' ? args.some((a) => /^query=\s*query\b/.test(a)) : !args.some((a) => FIELDS.has(a)));
const isEtag = (arg: string | undefined) => arg?.startsWith('If-None-Match: ') === true;
// A read without its ETag, which changes once the answer is kept.
const keyOf = (args: string[]) => JSON.stringify(args.filter((a, i) => !isEtag(a) && !(a === '-H' && isEtag(args[i + 1]))));
// The answer of gh a conditional read gets for an unchanged page.
export const unchanged = (e: unknown) => /^HTTP\/\S+ 304\b/.test(String((e as { stdout?: unknown } | undefined)?.stdout ?? ''));
const errorOf = ({ message, ...rest }: Failure) => Object.assign(new Error(message), rest);
const given = (answer: Answer) => { if ('error' in answer) throw errorOf(answer.error); return answer.out; };

// Runs a read without holding the caller, with the errors execFileSync gives.
const asked = ({ file, args, options: { input: _input, stdio: _stdio, ...options } }: Command) => new Promise<Answer>((done) => {
  execFree(file, args, options, (e, stdout, stderr) => {
    if (!e) return done({ out: stdout });
    const { code } = e;
    done({ error: { message: e.message, status: typeof code === 'number' ? code : null, signal: e.signal ?? null, ...(typeof code === 'string' ? { code } : e.killed ? { code: 'ETIMEDOUT' } : {}), stdout, stderr } });
  });
});

// pass lets one call out (it throws while the calls are paused) and gives its command; ended takes how it went.
export function readsAhead(pass: (args: string[]) => Command, ended: (error: unknown, args: string[]) => void) {
  const done = new Int32Array(new SharedArrayBuffer(4));
  const threads: Thread[] = [];
  const kept = new Map<string, Read>();
  const repos = new Set<string>();
  let planned: string[][] | undefined;
  const started = (): Thread => {
    const { port1: port, port2 } = new MessageChannel();
    const worker = new Worker(`(${serve.toString()})()`, { eval: true, execArgv: [], workerData: { port: port2, done } satisfies WorkerData, transferList: [port2] });
    const thread: Thread = { worker, port };
    worker.on('error', () => { if (threads.includes(thread)) threads.splice(threads.indexOf(thread), 1); });
    worker.unref();
    port.unref();
    threads.push(thread);
    return thread;
  };
  // Takes in the answers that came, waiting for the first until the given time; false where none came by then.
  const takeIn = (until: number): boolean => {
    for (;;) {
      const seen = Atomics.load(done, 0);
      let came = false;
      for (const thread of [...threads]) {
        const { read } = thread;
        if (!read) continue;
        let answer = receiveMessageOnPort(thread.port)?.message as Answer | undefined;
        if (!answer && Date.now() - read.at >= GIVE_UP) {
          threads.splice(threads.indexOf(thread), 1);
          void thread.worker.terminate();
          answer = { error: { message: `gh: no answer for ${read.repo}` } };
        }
        if (!answer) continue;
        thread.read = undefined;
        read.answer = answer;
        ended('error' in answer ? errorOf(answer.error) : undefined, read.args);
        came = true;
      }
      if (came) return true;
      const left = until - Date.now();
      if (left <= 0) return false;
      Atomics.wait(done, 0, seen, left);
    }
  };
  // The repositories read beside the caller, whose answers stay until each is cleared by its name.
  const own = new Set<string>();
  const clear = (repo?: string) => {
    if (repo !== undefined) own.delete(repo.toLowerCase());
    for (const [k, r] of kept) if (repo === undefined ? !own.has(r.repo) : r.repo === repo.toLowerCase()) kept.delete(k);
    for (const name of repos) if (!own.has(name)) repos.delete(name);
  };
  // The repositories read beside the caller now, those of them that are not late, and the ones that wait for a place.
  let out = 0, prompt = 0;
  const waiting: (() => void)[] = [];
  const turnedAway = () => prompt >= AT_ONCE || out >= MOST_BESIDE;
  const next = () => { if (!turnedAway()) waiting.shift()?.(); };
  // Makes the reads of one repository without holding the caller, one call at a time, and gives how long they took (ms) while the loop
  // was free, as time the caller held it says nothing of the host. late runs once where they take over LATE. A call the gate lets not out ends them, as the repository's turn says why.
  const beside = async ({ repo, reads }: Ahead, late: () => void = () => {}): Promise<number> => {
    const name = repo.toLowerCase();
    clear(name);
    own.add(name);
    repos.add(name);
    while (turnedAway()) await new Promise<void>((go) => waiting.push(go));
    out++;
    prompt++;
    const took = freeTime();
    let held = true;
    const leave = () => { if (held) { held = false; prompt--; next(); } };
    const off = freeLimit(LATE, () => { leave(); late(); });
    try {
      for (;;) {
        const wanted: string[][] = planned = [];
        // A failed read is its repository's own, which meets it again in its turn.
        try { reads(); } catch { /* as above */ } finally { planned = undefined; }
        if (!wanted.length) return took();
        for (const args of wanted) {
          let command: Command;
          try { command = pass(args); } catch { return took(); }
          const read: Read = { repo: name, at: Date.now(), beside: true };
          kept.set(keyOf(args), read);
          read.answer = await asked(command);
          ended('error' in read.answer ? errorOf(read.answer.error) : undefined, args);
        }
      }
    } finally {
      off();
      out--;
      leave();
      next();
    }
  };
  // Reads each of asks, one call at a time for each repository, and gives the slow repositories (as asked).
  const read = (asks: Ahead[]): Set<string> => {
    // Frees the threads whose slow read ended meanwhile.
    takeIn(0);
    for (const { repo } of asks) repos.add(repo.toLowerCase());
    const todo = asks.map((ask) => ({ ...ask, wanted: [] as string[][], since: 0 }));
    const slow = new Set<string>();
    // Each call that runs, with the asks that wait for its answer.
    const running = new Map<Read, typeof todo>();
    for (;;) {
      while (todo.length && threads.filter((t) => t.read).length < AT_ONCE) {
        const next = todo.shift()!;
        if (!next.wanted.length) {
          planned = next.wanted;
          // A failed read is its repository's own, which meets it again in its turn.
          try { next.reads(); } catch { /* as above */ } finally { planned = undefined; }
        }
        const args = next.wanted.shift();
        if (!args) continue;
        // One that another ask made already.
        const known = kept.get(keyOf(args)), waiting = known && running.get(known);
        if (known?.answer) { todo.unshift(next); continue; }
        if (waiting) { next.since ||= known.at; waiting.push(next); continue; }
        const thread = threads.find((t) => !t.read) ?? started();
        let command: Command;
        // Paused: no further call goes out, and each repository's turn says why.
        try { command = pass(args); } catch { todo.length = 0; break; }
        const { port } = thread;
        port.postMessage(command);
        thread.read = { repo: next.repo.toLowerCase(), at: Date.now(), args };
        kept.set(keyOf(args), thread.read);
        next.since ||= thread.read.at;
        running.set(thread.read, [next]);
      }
      if (!running.size || !takeIn(Math.max(...[...running.values()].flat().map((ask) => ask.since)) + SLOW)) return new Set([...slow, ...[...running.values()].flat().map((ask) => ask.repo)]);
      for (const [r, asks] of running) {
        if (!r.answer) continue;
        running.delete(r);
        for (const ask of asks) if (Date.now() - ask.since > SLOW) slow.add(ask.repo); else todo.unshift(ask);
      }
    }
  };
  // The answer kept for a call, once; undefined where the call must go out itself. A write drops the answers of each repository it
  // names, or all where it names none; a new label changes nothing that was read.
  const answer = (args: string[], input?: string): string | undefined => {
    const reads = input === undefined && isRead(args), key = keyOf(args);
    if (planned) {
      if (!reads) throw new Error('a read ahead writes nothing');
      const known = kept.get(key);
      if (known?.answer) return given(known.answer);
      if (!planned.some((p) => keyOf(p) === key)) planned.push(args);
      throw new Error('not read yet');
    }
    if (!reads) {
      if (args[0] === 'label' && args[1] === 'create') return undefined;
      const text = args.join(' ').toLowerCase(), named = [...repos].filter((repo) => text.includes(repo));
      for (const [k, r] of kept) if (!named.length || named.includes(r.repo)) kept.delete(k);
      return undefined;
    }
    const known = kept.get(key);
    if (!known) return undefined;
    kept.delete(key);
    if (known.beside && !known.answer) return undefined;
    // One that came during other turns has its age; one still awaited is as fresh as a call made now.
    if (!known.answer) takeIn(0);
    if (known.answer && Date.now() - known.at > FRESH) return undefined;
    while (!known.answer) takeIn(known.at + GIVE_UP);
    // An unchanged page says nothing to a caller that kept no earlier answer.
    if ('error' in known.answer && unchanged(known.answer.error) && !args.some(isEtag)) return undefined;
    return given(known.answer);
  };
  return { read, beside, clear, answer, planning: () => planned !== undefined };
}
