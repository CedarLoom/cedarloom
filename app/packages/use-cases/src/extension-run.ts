import type { ExtensionRunState, JsonValue } from '@cedarloom/core';
import { z } from 'zod';
import { failed } from './cedarloom.ts';
import type { Spawn, Spawned } from './command-runner.ts';
import type { Opened } from './store.ts';

// The runs kept: past it, the oldest ended run goes.
const KEPT = 20;

// A stdout line of `ext run` on a long-running action: progress, a question, or its checked output, last.
const Line = z.preprocess(
  (text: string) => {
    try {
      return JSON.parse(text);
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    }
  },
  z.union([
    z.strictObject({ progress: z.string() }),
    z.strictObject({ ask: z.string() }),
    z.strictObject({ output: z.json() }),
  ]),
);

const unknown = (run: string): Opened<ExtensionRunState> => ({
  ok: false,
  refusal: { code: 'extension.run-unknown', params: { run } },
});

// Reads a run's lines until `ext run` ends; a line of another shape is left out, and the exit says why a run failed.
const follow = async (state: ExtensionRunState, child: Spawned, args: readonly string[]): Promise<void> => {
  for await (const text of child.lines) {
    const line = Line.safeParse(text);
    if (!line.success) continue;
    if ('output' in line.data) state.output = JSON.stringify(line.data.output, null, 2);
    else {
      state.lines.push(line.data);
      state.asking = 'ask' in line.data;
    }
  }
  const done = await child.exited;
  if (done.exitCode !== 0) state.refusal = failed('cedarloom', args, done).refusal;
  else if (state.output === undefined)
    state.refusal = { code: 'command.unreadable', params: { command: ['cedarloom', ...args].join(' ') } };
  state.asking = false;
  state.ended = true;
};

/**
 * The runs of long-running extension actions this app started: each one's state as `ext run` reports it, the reply it
 * waits for and its stop. `spawn` starts `cedarloom`, and `newId` names a run.
 */
export const extensionRuns = (spawn: Spawn, newId: () => string) => {
  const runs = new Map<string, { state: ExtensionRunState; child: Spawned }>();
  return {
    /** Starts `cedarloom ext run` with args and answers the new run, its first lines read as they come. */
    start: (args: readonly string[]): Opened<ExtensionRunState> => {
      const command = ['ext', 'run', ...args, '--json'];
      const child = spawn('cedarloom', command);
      if (child === null) return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
      const state: ExtensionRunState = { run: newId(), lines: [], asking: false, ended: false };
      runs.set(state.run, { state, child });
      const over = [...runs.values()].filter((one) => one.state.ended).slice(0, Math.max(0, runs.size - KEPT));
      for (const one of over) runs.delete(one.state.run);
      void follow(state, child, command);
      return { ok: true, value: state };
    },
    /** A run as it stands. */
    read: (run: string): Opened<ExtensionRunState> => {
      const found = runs.get(run);
      return found === undefined ? unknown(run) : { ok: true, value: found.state };
    },
    /** Passes value to a run that asks, as one JSON line `ext run` checks against the action's reply schema. */
    reply: (run: string, value: JsonValue): Opened<ExtensionRunState> => {
      const found = runs.get(run);
      if (found === undefined) return unknown(run);
      if (!found.state.asking) return { ok: false, refusal: { code: 'extension.run-not-asking', params: { run } } };
      found.child.write(JSON.stringify(value));
      found.state.asking = false;
      return { ok: true, value: found.state };
    },
    /** Stops a run: `ext run` ends and stops the action's process group. */
    stop: (run: string): Opened<ExtensionRunState> => {
      const found = runs.get(run);
      if (found === undefined) return unknown(run);
      found.child.stop();
      return { ok: true, value: found.state };
    },
  };
};
export type ExtensionRuns = ReturnType<typeof extensionRuns>;
