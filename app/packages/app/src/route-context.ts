import type { EventEmitter } from 'node:events';
import { type AppRestart } from '@cedarloom/core';
import {
  type AnswerStore,
  type Spawn,
  type Start,
  type Exec,
  type ExecBytes,
  type Opened,
  rootOf,
  watchedClone,
  watchedRepos,
  type WatchedClones,
  type ConfigRead,
} from '@cedarloom/use-cases';
import { type Remembered } from './last-answer.ts';

/** What the watcher routes act on: the cedarloom and git commands and CedarLoom's bench runs. */
export interface Machine {
  exec: Exec;
  /** Runs the cedarloom and git commands in a folder: a watched repository's clone. */
  execIn: (cwd: string) => Exec;
  /** Runs a cedarloom command that prints bytes, such as a run's artifact. */
  execBytes: ExecBytes;
  /** Starts a cedarloom command the page follows while it runs: a long-running extension action. */
  spawn: Spawn;
  /** The path of bench.jsonl, which may not exist. */
  bench: string;
  /** The path of bench-run.json, the latest suite run's state, which may not exist. */
  benchState: string;
  /** Whether a process runs. */
  alive: (pid: number, started: string) => Promise<boolean>;
  /** Starts a cedarloom command in a folder on its own, past this app's exit: a bench run. */
  startIn: (cwd: string) => Start;
  /** The watcher's state folder, which holds its run journals and local proposals and may not exist. */
  watcher: string;
  /** A file's text. */
  read: (path: string) => Promise<string>;
  /** Reads a cedarloom.json that cedarloom config show names, read only. */
  config: ConfigRead;
  /** A monotonic clock in milliseconds, for the age of a remembered answer. */
  now: () => number;
  /** Emits `read` as each read of a remembered answer ends, failed or not. */
  answered: EventEmitter<{ read: [] }>;
  /** The remembered answers that outlast this app. */
  stored: AnswerStore;
  /** This app's version, which a refusal of a command's output shape names. */
  version: string;
  /** The app's restart at a version: the answer for the browser, and the handover to start once that answer is sent. */
  restart: (version: string) => Promise<{ answer: AppRestart; handOver?: () => void } | null>;
}

// The watch list from memory, for a read, unless it lacks `repo`, as one watched since; and read now, for a write, so a
// clone no longer watched writes nothing and starts no work.
export const watchLists = (machine: Machine, repos: Remembered<WatchedClones>): Record<'read' | 'write', Listed> => ({
  read: async (repo) => {
    const { answer, age } = await repos();
    // One read this second is as new as another read would be.
    const lacks = answer.ok && age !== 0 && watchedClone(answer.value.repos, repo, rootOf) === undefined;
    return lacks ? watchedRepos(machine.exec) : answer;
  },
  write: () => watchedRepos(machine.exec),
});
export type Listed = (repo: string) => Promise<Opened<WatchedClones>>;

// The real path of the clone's top of the watched repository `repo` names in the list `listed` gives, or its refusal.
export const cloneRoot = async (listed: Listed, repo: string): Promise<Opened<string>> => {
  const list = await listed(repo);
  if (!list.ok) return list;
  const found = watchedClone(list.value.repos, repo, rootOf);
  return found === undefined
    ? { ok: false, refusal: { code: 'project.clone-unknown', params: { clone: repo } } }
    : { ok: true, value: found.root };
};
