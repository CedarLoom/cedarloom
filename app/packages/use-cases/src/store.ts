import { closeSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { type Refusal, Run, RunId, RunOperation, RunSummary } from '@cedarloom/core';
import { ZodError } from 'zod';
import { entryAt, errorCode } from './project-files.ts';

/** The store schema version this CedarLoom reads and writes; a store of any other version is refused. */
const VERSION = 2;
// How long a process waits for another one: for the store lock, and for WAL cleanup and recovery in runs.sqlite.
const WAIT_MS = 1000;

// Every field of Run: undoneBy is not stored but read from the done undo run that names the run.
const SCHEMA = `
CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  action TEXT NOT NULL,
  subject TEXT,
  status TEXT NOT NULL,
  startedAt TEXT NOT NULL,
  endedAt TEXT,
  undoes TEXT REFERENCES runs (id),
  planHash TEXT NOT NULL,
  generatedFrom TEXT NOT NULL
) STRICT;
CREATE TABLE operations (
  runId TEXT NOT NULL REFERENCES runs (id),
  position INTEGER NOT NULL,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  beforeHash TEXT,
  afterHash TEXT,
  status TEXT NOT NULL,
  entries TEXT,
  mode INTEGER,
  madeFolders INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (runId, position)
) STRICT;
CREATE INDEX runs_undoes ON runs (undoes);
PRAGMA user_version = ${VERSION};
`;

const SUMMARY_COLUMNS = `r.id, r.kind, r.action, r.subject, r.status, r.startedAt, r.endedAt, r.undoes,
  (SELECT u.id FROM runs u WHERE u.undoes = r.id AND u.status = 'done' ORDER BY u.rowid DESC LIMIT 1)
    AS undoneBy`;

/** What a use case gets from the store: the value, or the refusal that stops it and the error behind it, if any. */
export type Opened<T> = { ok: true; value: T } | { ok: false; refusal: Refusal; cause?: unknown };

/** A run as its use case starts it; the store adds the id, the status, the times and each operation's status. */
export type NewRun = Pick<Run, 'kind' | 'action' | 'subject' | 'undoes' | 'planHash' | 'generatedFrom'> & {
  operations: Pending<Run['operations'][number]>[];
};
// Omit per member of the union, so each operation kind keeps its own hashes; a step records the rest as it runs.
type Pending<T> = T extends unknown ? Omit<T, 'status' | 'mode' | 'madeFolders'> : never;

/** How a step ended. */
type StepEnd = 'done' | 'failed' | 'settled' | 'untouched';

const parsedJson = (value: SQLOutputValue | undefined): unknown =>
  typeof value === 'string' ? JSON.parse(value) : value;

// A run's operations in plan order, so an index is the operation's position.
const operationsOf = (db: DatabaseSync, id: string): unknown[] =>
  db
    .prepare(
      `SELECT kind, path, beforeHash, afterHash, status, entries, mode, madeFolders FROM operations
       WHERE runId = ? ORDER BY position`,
    )
    .all(id)
    .map((operation) => Object.assign(operation, { entries: parsedJson(operation['entries']) }));

type Row = Record<string, SQLOutputValue>;

const RUN_COLUMNS = `${SUMMARY_COLUMNS}, r.planHash, r.generatedFrom`;

const runRow = (db: DatabaseSync, id: string): Row | undefined =>
  db.prepare(`SELECT ${RUN_COLUMNS} FROM runs r WHERE r.id = ?`).get(id);

const runOf = (db: DatabaseSync, row: Row): Run =>
  Run.parse({
    ...row,
    generatedFrom: parsedJson(row['generatedFrom']),
    operations: operationsOf(db, String(row['id'])),
  });

const runIn = (db: DatabaseSync, id: string): Run | undefined => {
  const row = runRow(db, id);
  return row === undefined ? undefined : runOf(db, row);
};

const unfinishedUndosOf = (db: DatabaseSync, id: string): Run[] =>
  db
    .prepare(`SELECT ${RUN_COLUMNS} FROM runs r WHERE r.undoes = ? AND r.status <> 'done' ORDER BY r.rowid`)
    .all(id)
    .map((row) => runOf(db, row));

// The runs still marked running, oldest first.
const runningIds = (db: DatabaseSync): string[] =>
  db
    .prepare(`SELECT id FROM runs WHERE status = 'running' ORDER BY rowid`)
    .all()
    .map(({ id }) => String(id));

const backupPathIn = (dir: string, runId: string, position: number): string =>
  join(dir, 'backups', runId, String(position));

/** A backup a step made of the file it found with a given hash, and the path the step named. */
export interface Backup {
  path: string;
  backup: string;
}

// The run id is checked before it becomes a path, as Run.parse checks the ids the other reads give.
const backupsIn = (db: DatabaseSync, dir: string, hash: string): Backup[] =>
  db
    .prepare('SELECT runId, position, path FROM operations WHERE beforeHash = ? ORDER BY rowid')
    .all(hash)
    .map(({ runId, position, path }) => ({
      path: String(path),
      backup: backupPathIn(dir, RunId.parse(runId), Number(position)),
    }));

/** The time and the run ids a store uses. */
export interface StoreClock {
  now: () => Date;
  newRunId: () => string;
}

const runsPath = (dir: string): string => join(dir, 'runs.sqlite');
const lockPath = (dir: string): string => join(dir, 'lock.sqlite');

// SQLite's primary result codes, without the extended bits.
const BUSY = 5;
const UNREADABLE = new Set([8, 11, 14, 26]); // SQLITE_READONLY, SQLITE_CORRUPT, SQLITE_CANTOPEN, SQLITE_NOTADB
// Node's codes for a store file or folder this user may not create or write, such as one a sudo run left to root.
const DENIED = new Set(['EACCES', 'EPERM', 'EROFS']);

const resultCode = (error: unknown): number | undefined =>
  error instanceof Error && 'errcode' in error && typeof error.errcode === 'number' ? error.errcode & 0xff : undefined;

// store.unreadable for a store file or folder this process cannot use, or a row it cannot parse; else it throws.
const unreadable = (error: unknown, file: string): Refusal => {
  const sqlite = resultCode(error);
  const node = errorCode(error);
  const row = error instanceof ZodError || error instanceof SyntaxError;
  if (row || (sqlite !== undefined && UNREADABLE.has(sqlite)) || (typeof node === 'string' && DENIED.has(node))) {
    return { code: 'store.unreadable', params: { path: file } };
  }
  throw error;
};

// For a change, a busy store is held by another process.
const refusalFor = (error: unknown, dir: string, file: string): Refusal =>
  resultCode(error) === BUSY ? { code: 'store.locked', params: { path: runsPath(dir) } } : unreadable(error, file);

// A read takes no store lock, so it never refuses with store.locked: a file still busy after the wait is unreadable.
const readRefusal = (error: unknown, file: string): Refusal =>
  resultCode(error) === BUSY ? { code: 'store.unreadable', params: { path: file } } : unreadable(error, file);

// SQLite creates a file 0644 and gives its -wal, -shm and -journal files the database file's mode, so the file is
// created 0600 first. An existing file is not opened here: closing it would drop this process's SQLite locks on it.
const createPrivate = (path: string): void => {
  try {
    closeSync(openSync(path, 'wx', 0o600));
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
  }
};

const pragma = (db: DatabaseSync, name: string): SQLOutputValue | undefined =>
  db.prepare(`PRAGMA ${name}`).get()?.[name];

const versionRefusal = (found: SQLOutputValue | undefined): Refusal => ({
  code: 'store.version-unsupported',
  params: { found: Number(found), supported: VERSION },
});

const transaction = <T>(db: DatabaseSync, work: () => T): T => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    // SQLite rolls back by itself on some errors, such as a full disk; a second ROLLBACK would hide the cause.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
};

// Read back, since SQLite keeps another journal mode without an error where the filesystem cannot share memory.
// fullfsync flushes the drive's cache on macOS, where fsync does not; elsewhere it changes nothing.
const durable = (db: DatabaseSync): void => {
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON; PRAGMA foreign_keys = ON');
  const journal = pragma(db, 'journal_mode');
  const synchronous = pragma(db, 'synchronous');
  if (journal !== 'wal' || synchronous !== 2) {
    throw new Error(`the store runs with journal_mode ${String(journal)} and synchronous ${String(synchronous)}`);
  }
};

// SQLite opens a file it may not write read-only, and only a write tells: a write rolled back, so a store this process
// cannot write is refused at open, also where an ACL denies the write.
const writeProbe = (db: DatabaseSync, version: SQLOutputValue | undefined): void => {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`PRAGMA user_version = ${Number(version)}`);
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
};

// runs.sqlite for writing, given the store lock; a new store gets the schema version, another version is refused.
const connectWriter = (path: string): Opened<DatabaseSync> => {
  const db = new DatabaseSync(path, { timeout: WAIT_MS });
  try {
    const found = pragma(db, 'user_version');
    if (found !== 0 && found !== VERSION) {
      db.close();
      return { ok: false, refusal: versionRefusal(found) };
    }
    writeProbe(db, found);
    durable(db);
    if (found === 0) transaction(db, () => db.exec(SCHEMA));
    return { ok: true, value: db };
  } catch (error) {
    db.close();
    throw error;
  }
};

/** runs.sqlite opened read-only, so a read cannot write the store. */
export const connectReader = (path: string): DatabaseSync =>
  new DatabaseSync(path, { readOnly: true, timeout: WAIT_MS });

/** The run store, held by one process at a time: the OS frees its lock when the process ends in any way. */
export class RunStore {
  readonly #db: DatabaseSync;
  readonly #lock: DatabaseSync;
  readonly #clock: StoreClock;
  readonly #dir: string;

  constructor(db: DatabaseSync, lock: DatabaseSync, clock: StoreClock, dir: string) {
    this.#db = db;
    this.#lock = lock;
    this.#clock = clock;
    this.#dir = dir;
  }

  /** Records a run as running, with every operation pending, in one transaction; gives the new run's id. */
  begin(run: NewRun): Opened<string> {
    // Checked before it is written: one row the view cannot parse would make the whole history unreadable.
    const { id, startedAt } = Run.parse({
      ...run,
      id: this.#clock.newRunId(),
      status: 'running',
      startedAt: this.#clock.now().toISOString(),
      endedAt: null,
      undoneBy: null,
      operations: run.operations.map((operation) =>
        Object.assign({ status: 'pending', mode: null, madeFolders: 0 }, operation),
      ),
    });
    try {
      this.#insert(id, startedAt, run);
    } catch (error) {
      return { ok: false, refusal: refusalFor(error, this.#dir, runsPath(this.#dir)), cause: error };
    }
    return { ok: true, value: id };
  }

  #insert(id: string, startedAt: string, run: NewRun): void {
    transaction(this.#db, () => {
      this.#db
        .prepare(
          `INSERT INTO runs (id, kind, action, subject, status, startedAt, undoes, planHash, generatedFrom)
           VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?)`,
        )
        .run(
          id,
          run.kind,
          run.action,
          run.subject,
          startedAt,
          run.undoes,
          run.planHash,
          JSON.stringify(run.generatedFrom),
        );
      const operation = this.#db.prepare(
        `INSERT INTO operations (runId, position, kind, path, beforeHash, afterHash, status, entries)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      );
      for (const [position, { kind, path, beforeHash, afterHash, entries }] of run.operations.entries()) {
        operation.run(
          id,
          position,
          kind,
          path,
          beforeHash,
          afterHash,
          entries === null ? null : JSON.stringify(entries),
        );
      }
    });
  }

  /** The run with this id and its operations, or undefined when the store has none. */
  run(id: string): Run | undefined {
    return runIn(this.#db, id);
  }

  /** The undo runs of a run that did not finish, oldest first. */
  unfinishedUndos(id: string): Run[] {
    return unfinishedUndosOf(this.#db, id);
  }

  /**
   * The ended runs that generated, also over no definition, newest first; a failed or interrupted one keeps its done
   * steps.
   */
  generations(): Run[] {
    return this.#newestFirst(
      `r.status <> 'running' AND r.action IN ('workflow.generate', 'workflow.new', 'workflow.edit')`,
    );
  }

  /**
   * The runs that may hold a switch, newest first: on runs, off runs done or stopped, and done undos whose chain of
   * undone runs ends at either.
   */
  switches(): Run[] {
    return this.#newestFirst(
      `r.action = 'workflow.on' OR (r.action = 'workflow.off' AND r.status <> 'running') OR (r.status = 'done'
        AND r.undoes IN (WITH RECURSIVE chain (id) AS (
          SELECT id FROM runs WHERE action IN ('workflow.off', 'workflow.on')
          UNION SELECT u.id FROM runs u JOIN chain ON u.undoes = chain.id
        ) SELECT id FROM chain))`,
    );
  }

  /** The runs started after the run with this id, oldest first. */
  later(id: string): Run[] {
    return this.#db
      .prepare(
        `SELECT ${RUN_COLUMNS} FROM runs r WHERE r.rowid > (SELECT rowid FROM runs WHERE id = ?) ORDER BY r.rowid`,
      )
      .all(id)
      .map((row) => runOf(this.#db, row));
  }

  /** What `read` gives from the held store; a row this CedarLoom cannot parse refuses with store.unreadable. */
  read<T>(read: () => T): Opened<T> {
    try {
      return { ok: true, value: read() };
    } catch (error) {
      return { ok: false, refusal: unreadable(error, runsPath(this.#dir)), cause: error };
    }
  }

  #newestFirst(where: string): Run[] {
    return this.#db
      .prepare(`SELECT ${RUN_COLUMNS} FROM runs r WHERE ${where} ORDER BY r.rowid DESC`)
      .all()
      .map((row) => runOf(this.#db, row));
  }

  /** Where the backup of the file at `position` of a run is kept, for undo. */
  backupPath(runId: string, position: number): string {
    return backupPathIn(this.#dir, runId, position);
  }

  /** Records the mode of the file the delete at `position` of a run removes, before it does. */
  deleting(runId: string, position: number, mode: number): void {
    this.#db.prepare('UPDATE operations SET mode = ? WHERE runId = ? AND position = ?').run(mode, runId, position);
  }

  /** Records how many folders the operation at `position` of a run made for its file. */
  madeFolders(runId: string, position: number, count: number): void {
    this.#db
      .prepare('UPDATE operations SET madeFolders = ? WHERE runId = ? AND position = ?')
      .run(count, runId, position);
  }

  /** Records how the operation at `position` of a run ended. */
  settle(runId: string, position: number, status: StepEnd): void {
    this.#db.prepare('UPDATE operations SET status = ? WHERE runId = ? AND position = ?').run(status, runId, position);
  }

  /**
   * Records the end of a run, and how its last step ended in the same transaction, so a run is never left listed as
   * running after its last step; an interrupted run has no end time.
   */
  finish(runId: string, status: 'done' | 'failed' | 'interrupted', last?: [position: number, status: StepEnd]): void {
    const endedAt = status === 'interrupted' ? null : this.#clock.now().toISOString();
    transaction(this.#db, () => {
      if (last !== undefined) this.settle(runId, ...last);
      this.#db.prepare('UPDATE runs SET status = ?, endedAt = ? WHERE id = ?').run(status, endedAt, runId);
    });
  }

  /** The runs still marked running: as this process holds the store, each one's process stopped without an end. */
  unfinished(): { run: string; operations: Run['operations'] }[] {
    return runningIds(this.#db).map((run) => ({
      run,
      operations: RunOperation.array().parse(operationsOf(this.#db, run)),
    }));
  }

  /** Releases the store. */
  close(): void {
    try {
      this.#db.close();
    } finally {
      this.#lock.close();
    }
  }
}

/** The reads of the run store that plan an undo; a RunView gives them without the store lock. */
export type StoreReads = Pick<RunStore, 'run' | 'unfinishedUndos' | 'backupPath'>;

/** The reads a RunView gives: those of StoreReads, and the backups the steps made of files with a given hash. */
export type ViewReads = StoreReads & { backupsOf: (hash: string) => Backup[] };

// Held until close; it stays an empty database, and a reader probes it to learn whether a run is still running.
const takeLock = (dir: string): Opened<DatabaseSync> => {
  let lock: DatabaseSync | undefined;
  try {
    createPrivate(lockPath(dir));
    lock = new DatabaseSync(lockPath(dir), { timeout: WAIT_MS });
    // A memory journal leaves no file beside the lock. The write is never committed; it fails on a lock this process
    // cannot write, where BEGIN EXCLUSIVE succeeds on a read-only file and excludes nobody.
    lock.exec('PRAGMA journal_mode = MEMORY');
    lock.exec('BEGIN EXCLUSIVE');
    lock.exec('PRAGMA user_version = 0');
    return { ok: true, value: lock };
  } catch (error) {
    lock?.close();
    return { ok: false, refusal: refusalFor(error, dir, lockPath(dir)), cause: error };
  }
};

/**
 * Opens the run store in `dir`, the project's store folder (storeDir), a new folder private; refuses with store.locked
 * after a second's wait for another process.
 */
export const openStore = (dir: string, clock: StoreClock): Opened<RunStore> => {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (error) {
    return { ok: false, refusal: unreadable(error, dir), cause: error };
  }
  const taken = takeLock(dir);
  if (!taken.ok) return taken;
  const lock = taken.value;
  try {
    createPrivate(runsPath(dir));
    const db = connectWriter(runsPath(dir));
    if (!db.ok) lock.close();
    return db.ok ? { ok: true, value: new RunStore(db.value, lock, clock, dir) } : db;
  } catch (error) {
    lock.close();
    return { ok: false, refusal: refusalFor(error, dir, runsPath(dir)), cause: error };
  }
};

// One read transaction, so a run and its operations come from the same commit.
const snapshot = <T>(db: DatabaseSync, read: () => T): T => {
  db.exec('BEGIN');
  try {
    return read();
  } finally {
    // SQLite ends the transaction by itself on some errors; a COMMIT then would hide the cause.
    if (db.isTransaction) db.exec('COMMIT');
  }
};

// Whether another connection holds the store lock; otherwise the read transaction it starts stays open until close.
const heldElsewhere = (lock: DatabaseSync): boolean => {
  try {
    lock.exec('BEGIN; SELECT count(*) FROM sqlite_master');
    return false;
  } catch (error) {
    if (resultCode(error) !== BUSY) throw error;
    return true;
  }
};

// A read of the store inside RunView.reads that failed, with its refusal.
class StoreRefused extends Error {
  readonly refusal: Refusal;
  constructor(refusal: Refusal, cause: unknown) {
    super(refusal.code, { cause });
    this.refusal = refusal;
  }
}

/** Read access to the run store that cannot write; it shares the store lock only during a read, so it works while a change runs. */
export class RunView {
  readonly #db: DatabaseSync | null;
  readonly #dir: string;

  constructor(db: DatabaseSync | null, dir: string) {
    this.#db = db;
    this.#dir = dir;
  }

  /** The runs, newest first; a run still marked running while no process holds the store was interrupted. */
  runs(): Opened<RunSummary[]> {
    const db = this.#db;
    if (db === null) return { ok: true, value: [] };
    return this.#probe(db, (held) =>
      db
        .prepare(`SELECT ${SUMMARY_COLUMNS} FROM runs r ORDER BY r.startedAt DESC, r.rowid DESC`)
        .all()
        .map((row) => RunSummary.parse(this.#current(row, held))),
    );
  }

  /** The run with this id and its operations, or undefined when the store has none. */
  run(id: string): Opened<Run | undefined> {
    const db = this.#db;
    if (db === null) return { ok: true, value: undefined };
    return this.#probe(db, (held) => {
      const row = runRow(db, id);
      return row === undefined ? undefined : runOf(db, this.#current(row, held));
    });
  }

  /**
   * What `read` gives from one snapshot of the store, read as the run store reads it, with the ids of the runs still
   * marked running, whether interrupted or held by another process; a missing store has no runs.
   */
  reads<T>(read: (store: ViewReads, running: string[]) => T): Opened<T> {
    const db = this.#db;
    const dir = this.#dir;
    const backupPath = (runId: string, position: number): string => backupPathIn(dir, runId, position);
    if (db === null)
      return {
        ok: true,
        value: read({ run: () => undefined, unfinishedUndos: () => [], backupPath, backupsOf: () => [] }, []),
      };
    // Only a read of the store refuses with its refusal; any other error of `read`, such as of a project file, propagates.
    const fromStore = <R>(get: () => R): R => {
      try {
        return get();
      } catch (error) {
        throw new StoreRefused(readRefusal(error, runsPath(dir)), error);
      }
    };
    const store: ViewReads = {
      run: (id) => fromStore(() => runIn(db, id)),
      unfinishedUndos: (id) => fromStore(() => unfinishedUndosOf(db, id)),
      backupPath,
      backupsOf: (hash) => fromStore(() => backupsIn(db, dir, hash)),
    };
    const probed = this.#probe(db, (): Opened<T> | { thrown: unknown } => {
      try {
        return {
          ok: true,
          value: read(
            store,
            fromStore(() => runningIds(db)),
          ),
        };
      } catch (error) {
        return error instanceof StoreRefused
          ? { ok: false, refusal: error.refusal, cause: error.cause }
          : { thrown: error };
      }
    });
    if (!probed.ok) return probed;
    if ('thrown' in probed.value) throw probed.value.thrown;
    return probed.value;
  }

  close(): void {
    this.#db?.close();
  }

  #current(row: Row, held: boolean): Row {
    return row['status'] === 'running' && !held ? { ...row, status: 'interrupted' } : row;
  }

  // Runs `read` with whether a process holds the store; the shared lock meanwhile keeps a change from starting in between.
  #probe<T>(db: DatabaseSync, read: (held: boolean) => T): Opened<T> {
    let file = lockPath(this.#dir);
    let lock: DatabaseSync | undefined;
    try {
      lock = entryAt(file) === undefined ? undefined : new DatabaseSync(file, { readOnly: true });
      const held = lock !== undefined && heldElsewhere(lock);
      file = runsPath(this.#dir);
      return { ok: true, value: snapshot(db, () => read(held)) };
    } catch (error) {
      return { ok: false, refusal: readRefusal(error, file), cause: error };
    } finally {
      lock?.close();
    }
  }
}

/**
 * Opens the run store in `dir`, the project's store folder (storeDir), for reading; a store missing at open reads as
 * no runs for the view's life, and nothing is created.
 */
export const openRunView = (dir: string): Opened<RunView> => {
  const path = runsPath(dir);
  let db: DatabaseSync | undefined;
  try {
    // Only a missing store is none; a folder this process cannot enter is unreadable.
    if (entryAt(path) === undefined) return { ok: true, value: new RunView(null, dir) };
    db = connectReader(path);
    const found = pragma(db, 'user_version');
    if (found === VERSION) return { ok: true, value: new RunView(db, dir) };
    db.close();
    // Version 0: a writer created the file and has not committed the schema yet, so no run was recorded.
    return found === 0 ? { ok: true, value: new RunView(null, dir) } : { ok: false, refusal: versionRefusal(found) };
  } catch (error) {
    db?.close();
    return { ok: false, refusal: readRefusal(error, path), cause: error };
  }
};
