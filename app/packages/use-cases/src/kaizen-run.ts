import {
  type CausesFind,
  KaizenRunLine,
  type KaizenRunKind,
  type KaizenRunState,
  type ScoreTasks,
} from '@cedarloom/core';
import { failed } from './command-output.ts';
import type { Spawn, Spawned } from './command-runner.ts';
import type { Opened } from './opened.ts';

type Run = { state: KaizenRunState; child: Spawned; stopped: boolean };

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
};

// Reads a run's lines until its command ends; a line of another shape is left out, and the exit says why a run failed.
const follow = async (run: Run, args: readonly string[]): Promise<void> => {
  const { state, child } = run;
  for await (const text of child.lines) {
    const line = KaizenRunLine.safeParse(parsed(text));
    if (line.success) state.lines.push(line.data);
  }
  const done = await child.exited;
  if (done.exitCode !== 0)
    state.refusal = run.stopped
      ? { code: 'command.stopped', params: { command: ['cedarloom', ...args].join(' ') } }
      : failed('cedarloom', args, done).refusal;
};

/**
 * The app's paid kaizen runs, the latest of each kind kept, so a page opened again shows it: at most one of a kind goes at once.
 * `spawn` starts `cedarloom`.
 */
export const kaizenRuns = (spawn: Spawn) => {
  const runs = new Map<KaizenRunKind, Run>();
  const read = (kind: KaizenRunKind): KaizenRunState => runs.get(kind)?.state ?? { running: false, of: [], lines: [] };
  const start = (kind: KaizenRunKind, of: string[], args: readonly string[]): Opened<KaizenRunState> => {
    if (read(kind).running) return { ok: false, refusal: { code: 'kaizen.running', params: { kind } } };
    const child = spawn('cedarloom', args);
    if (child === null) return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
    const run: Run = { state: { running: true, of, lines: [] }, child, stopped: false };
    runs.set(kind, run);
    void follow(run, args)
      .catch(() => {
        // Nothing reads the command any more.
        child.stop();
        run.state.refusal = { code: 'command.unreadable', params: { command: ['cedarloom', ...args].join(' ') } };
      })
      .finally(() => {
        run.state.running = false;
      });
    return { ok: true, value: run.state };
  };
  return {
    read,
    /** Grades the due jobs of the tasks, a line per task as it ends. */
    score: ({ tasks }: ScoreTasks) => start('score', tasks, ['score', ...tasks, '--jsonl']),
    /** Reads, groups and ranks the project's failures of the window, a line per step. */
    causes: ({ repo, since }: CausesFind) =>
      start('causes', [repo], ['kaizen', 'improve', 'find', '--repo', repo, '--since', since]),
    /** Stops the run of the kind, if one goes: what it kept so far stays. */
    stop: (kind: KaizenRunKind): KaizenRunState => {
      const run = runs.get(kind);
      if (run?.state.running === true) {
        run.stopped = true;
        run.child.stop();
      }
      return read(kind);
    },
    /** Stops every run still going, so none outlives the app. */
    close: (): void => {
      for (const { state, child } of runs.values()) if (state.running) child.stop();
    },
  };
};
