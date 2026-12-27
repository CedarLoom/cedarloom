import type { Refusal } from '@cedarloom/core';
import type { Opened, StoredAnswer } from '@cedarloom/use-cases';
import type { Machine } from './route-context.ts';

/** An answer with its age in whole seconds, null for a refusal, the refusal of the read after it when that one failed, and whether a newer one is being read. */
export interface Kept<T> {
  answer: Opened<T>;
  age: number | null;
  failure: Refusal | null;
  reading: boolean;
}

/**
 * How long, in milliseconds, after a read the next one may start, unless `version` says what it reads changed. It counts
 * from the end of the last answer's read, so a page that takes that answer starts no other read.
 */
const minAge = 60_000;

/** When a read is due beside the first one. */
interface Renewal {
  /** The version of what it reads: a fresh read starts as that changes, or once `minAge` passed after a failed one. */
  version?: () => string | null;
  /** How long, in milliseconds, an answer of the same version lasts, also one stored before this start; without it, until the version changes. */
  lasts?: number;
}

const unversioned = (): null => null;

type Rows<T> = () => Promise<Opened<T>>;

/**
 * A slow read from memory or, after a start, from the answer stored before it, which waits for the read that is due or running when its answer is older than `maxAge`
 * seconds, and `renew`, which reads it anew after a change and waits for that read; the error of a read before it that no
 * request threw yet goes to `log`, as the renewed read supersedes it.
 */
export interface Remembered<T> {
  (maxAge?: number): Promise<Kept<T>>;
  /** The last answer or, before the first one, what `rows` gives, a quick read of a part of it, which is not kept. */
  orRows: (rows: Rows<T>) => Promise<Kept<T>>;
  renew: (log: (error: unknown) => void) => Promise<void>;
  /** Retires any in-flight read, clears cached failure and deferred error, and forces the next request to read anew. */
  reset: (log: (error: unknown) => void) => void;
}

// What the reads of a slow read left: its last answer and when its read ended, the refusal of the last read, the read that
// runs, when the last one ended, failed or not, and the generation so a reset or renewal retires any in-flight read.
interface Reads<T> {
  last: { value: T; at: number } | undefined;
  failure: Refusal | null;
  running: Promise<Opened<T>> | undefined;
  ended: number;
  /** The version of the store as the last read started. */
  version: string | null;
  generation: number;
  /** Whether the stored answer was looked for. */
  loaded: boolean;
  /** The error of a read that threw in the background, after the first answer or a change, for the next request to throw. */
  thrown: { error: unknown } | undefined;
  /** Takes the error of a read a change retired, which must not overwrite `thrown`. */
  retiredLog: ((error: unknown) => void) | undefined;
}

const noReads = <T>(): Reads<T> => ({
  last: undefined,
  failure: null,
  running: undefined,
  ended: -Infinity,
  version: null,
  generation: 0,
  loaded: false,
  thrown: undefined,
  retiredLog: undefined,
});

// The server's error handler logs it, which the refusal api.internal points to.
const rethrow = <T>(reads: Reads<T>): void => {
  const { thrown } = reads;
  reads.thrown = undefined;
  if (thrown !== undefined) throw thrown.error;
};

const logThrown = <T>(reads: Reads<T>, log: (error: unknown) => void): void => {
  if (reads.thrown !== undefined) log(reads.thrown.error);
  reads.thrown = undefined;
};

// The answer the app before this start stored becomes the last one, looked for once and unless a read answered already. No
// read ended in this app, so a newer one is due at once, as an update may have changed what the answer says, but for one that
// `lasts`: it counts from its own read, and the store gives none of another config.
const load = <T>(
  reads: Reads<T>,
  now: () => number,
  stored: StoredAnswer<T>,
  { version = unversioned, lasts }: Renewal,
): void => {
  if (reads.loaded) return;
  reads.loaded = true;
  const before = reads.last === undefined ? stored.load() : null;
  if (before === null) return;
  reads.last = { value: before.value, at: now() - before.age };
  if (lasts === undefined) return;
  reads.ended = reads.last.at;
  reads.version = version();
};

// Whether there is an answer, one stored before this start included.
const answered = <T>(reads: Reads<T>, now: () => number, stored: StoredAnswer<T>, renewal: Renewal): boolean => {
  load(reads, now, stored, renewal);
  return reads.last !== undefined;
};

type Clock = Pick<Machine, 'now' | 'answered'>;

// Whether the next request starts a read: with a version, once that changed, the last read failed or its answer `lasts` no longer, else once the last one is `minAge` old.
const isDue = <T>(
  reads: Reads<T>,
  now: () => number,
  { version = unversioned, lasts = Infinity }: Renewal,
): boolean => {
  if (reads.running !== undefined) return false;
  const current = version();
  if (current !== null && current !== reads.version) return true;
  return now() - reads.ended >= (current === null || reads.failure !== null ? minAge : lasts);
};

// `read`, one at a time: a call while one runs gets that one; each read records in `reads` what it gave unless retired.
const freshRead =
  <T>(
    reads: Reads<T>,
    read: () => Promise<Opened<T>>,
    { now, answered: ends }: Clock,
    { begin, version = unversioned }: StoredAnswer<T> & Renewal,
  ) =>
  (): Promise<Opened<T>> => {
    if (reads.running !== undefined) return reads.running;
    reads.version = version();
    const current = reads.generation;
    const store = begin();
    reads.running = read()
      .then((done) => {
        if (reads.generation === current) {
          if (done.ok) {
            reads.last = { value: done.value, at: now() };
            store(done.value);
          }
          reads.failure = done.ok ? null : done.refusal;
        }
        return done;
      })
      .catch((error: unknown) => {
        if (reads.generation === current) reads.failure = { code: 'api.internal', params: {} };
        throw error;
      })
      .finally(() => {
        if (reads.generation !== current) return;
        reads.running = undefined;
        reads.ended = now();
        ends.emit('read');
      });
    return reads.running;
  };

// Retires the running read, which may answer with the state before a change, and the stored answer.
const retire = <T>(reads: Reads<T>, stored: StoredAnswer<T>, log: (error: unknown) => void): void => {
  reads.generation += 1;
  reads.running = undefined;
  reads.loaded = true;
  reads.retiredLog = log;
  stored.drop();
  logThrown(reads, log);
};

const unkept = <T>(answer: Opened<T>): Kept<T> => ({ answer, age: null, failure: null, reading: false });

// A read after the last answer, whose refusal or error shows with it.
const readAfter = <T>(reads: Reads<T>, fresh: () => Promise<Opened<T>>): Promise<unknown> => {
  const current = reads.generation;
  return fresh().catch((error: unknown) => {
    if (reads.generation === current) reads.thrown = { error };
    else reads.retiredLog?.(error);
  });
};

// Without an answer yet, the refusal of the last read stands in for it until the next read is due.
// The first answer has an age too, so the page holds the place of its line before a kept answer needs it.
const first = async <T>(reads: Reads<T>, due: boolean, fresh: () => Promise<Opened<T>>): Promise<Kept<T>> => {
  if (reads.failure !== null && reads.running === undefined && !due)
    return unkept({ ok: false, refusal: reads.failure });
  const done = await fresh();
  return { answer: done, age: done.ok ? 0 : null, failure: null, reading: false };
};

/**
 * A slow read that answers at once with its last answer, or before the first one with the refusal of its last read, and
 * starts a fresh read, one at a time and at most one per `minAge`, after it; only the first request, and one whose
 * `maxAge` the last answer exceeds, waits for a read. With a `renewal`, a fresh read starts as that says and not before.
 */
export const lastAnswer = <T>(
  read: () => Promise<Opened<T>>,
  clock: Clock,
  stored: StoredAnswer<T>,
  renewal: Renewal = {},
): Remembered<T> => {
  const { now } = clock;
  const reads = noReads<T>();
  const fresh = freshRead(reads, read, clock, { ...stored, ...renewal });
  const after = (): Promise<unknown> => readAfter(reads, fresh);
  const ageOf = (at: number): number => Math.floor((now() - at) / 1000);
  const answer = async (maxAge = Infinity): Promise<Kept<T>> => {
    rethrow(reads);
    load(reads, now, stored, renewal);
    const due = isDue(reads, now, renewal);
    if (reads.last === undefined) {
      const { generation } = reads;
      const kept = await first(reads, due, fresh);
      // A change meanwhile retired that read, so its answer may be the state before the change.
      return reads.generation === generation ? kept : answer(maxAge);
    }
    if (ageOf(reads.last.at) > maxAge && (due || reads.running !== undefined)) {
      // An answer older than the request takes waits for the read that renews it, whose error throws here, and for the one
      // that a change meanwhile started in its place.
      await after();
      return answer(maxAge);
    }
    if (due) void after();
    return {
      answer: { ok: true, value: reads.last.value },
      age: ageOf(reads.last.at),
      failure: reads.failure,
      reading: reads.running !== undefined,
    };
  };
  return Object.assign(answer, {
    orRows: async (rows: Rows<T>) => (answered(reads, now, stored, renewal) ? answer() : unkept(await rows())),
    renew: async (log: (error: unknown) => void): Promise<void> => {
      retire(reads, stored, log);
      await after();
    },
    reset: (log: (error: unknown) => void): void => {
      retire(reads, stored, log);
      reads.last = undefined;
      reads.failure = null;
      reads.ended = -Infinity;
    },
  });
};
