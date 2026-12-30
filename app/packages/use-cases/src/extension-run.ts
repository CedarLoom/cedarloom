import { ExtensionRunLine, type ExtensionRunState, type JsonValue } from '@cedarloom/core';
import { z } from 'zod';
import { failed, SAID } from './command-output.ts';
import type { Spawn, Spawned } from './command-runner.ts';
import type { Opened } from './opened.ts';

// The runs kept: past it, the oldest ended run goes, and while this many still run a start is refused.
const KEPT = 20;

// A stdout line of a run: progress, a question, or its checked output, last.
const Line = z.preprocess(
  (text: string) => {
    try {
      return JSON.parse(text);
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    }
  },
  z.union([ExtensionRunLine, z.strictObject({ output: z.json() })]),
);

const unknown = (run: string): Opened<ExtensionRunState> => ({
  ok: false,
  refusal: { code: 'extension.run-unknown', params: { run } },
});

type Run = { state: ExtensionRunState; child: Spawned; stopped: boolean };

// Reads a run's lines until its command ends; a line of another shape is left out, and the exit says why a run failed.
const follow = async (run: Run, args: readonly string[]): Promise<void> => {
  const { state, child } = run;
  for await (const text of child.lines) {
    const line = Line.safeParse(text);
    if (!line.success) continue;
    if ('output' in line.data) state.output = JSON.stringify(line.data.output, null, 2);
    else {
      state.lines.push(line.data);
      // A progress line does not answer a question: only a reply clears it. A stopped run asks nothing more.
      if ('ask' in line.data && !run.stopped) state.asking = true;
    }
  }
  const done = await child.exited;
  const command = ['cedarloom', ...args].join(' ');
  // A stop that came after a clean exit stopped nothing: the run keeps its output. Output read before a failed exit is not
  // the action's answer, so the refusal shows in its place. A stopped `try` exits 0, so its failed exit says what it could not end.
  if (done.exitCode !== 0) {
    delete state.output;
    // Why the command failed comes last, after what the programs it ran printed.
    const stderr = done.stderr.trimEnd().slice(-SAID);
    state.refusal =
      run.stopped && args[0] !== 'try'
        ? { code: 'command.stopped', params: { command } }
        : failed('cedarloom', args, { ...done, stderr }).refusal;
  } else if (state.output === undefined) state.refusal = { code: 'command.unreadable', params: { command } };
  state.asking = false;
  state.ended = true;
};

// A line `follow` cannot read ends the run as unreadable, and stops it, as nothing reads it any more.
const unreadable = (run: Run, args: readonly string[]): void => {
  run.child.stop();
  delete run.state.output;
  run.state.refusal = { code: 'command.unreadable', params: { command: ['cedarloom', ...args].join(' ') } };
  run.state.asking = false;
  run.state.ended = true;
};

/**
 * The runs this app started of long-running extension actions (`ext run`), of sign-ins (`sign-in`) and of tried pull requests
 * (`try`), which print the same lines: each one's state, the reply it waits for and its stop. `spawn` starts `cedarloom`, and `newId` names a run.
 */
export const extensionRuns = (spawn: Spawn, newId: () => string) => {
  const runs = new Map<string, Run>();
  return {
    /** Starts `cedarloom` with args and `--json` and answers the new run, its first lines read as they come. */
    start: (args: readonly string[]): Opened<ExtensionRunState> => {
      if ([...runs.values()].filter((one) => !one.state.ended).length >= KEPT)
        return { ok: false, refusal: { code: 'extension.runs-busy', params: { limit: KEPT } } };
      const command = [...args, '--json'];
      const child = spawn('cedarloom', command);
      if (child === null) return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
      const one: Run = { state: { run: newId(), lines: [], asking: false, ended: false }, child, stopped: false };
      runs.set(one.state.run, one);
      const over = [...runs.values()].filter((kept) => kept.state.ended).slice(0, Math.max(0, runs.size - KEPT));
      for (const kept of over) runs.delete(kept.state.run);
      void follow(one, command).catch(() => unreadable(one, command));
      return { ok: true, value: one.state };
    },
    /** A run as it stands. */
    read: (run: string): Opened<ExtensionRunState> => {
      const found = runs.get(run);
      return found === undefined ? unknown(run) : { ok: true, value: found.state };
    },
    /**
     * Passes value to a run that asks, as one JSON line the command checks; `ask` is the
     * index of the question it answers, so a late reply to an earlier question is refused.
     */
    reply: (run: string, value: JsonValue, ask: number): Opened<ExtensionRunState> => {
      const found = runs.get(run);
      if (found === undefined) return unknown(run);
      const asked = found.state.lines.findLastIndex((line) => 'ask' in line);
      if (!found.state.asking || asked !== ask)
        return { ok: false, refusal: { code: 'extension.run-not-asking', params: { run } } };
      found.child.write(JSON.stringify(value));
      found.state.asking = false;
      return { ok: true, value: found.state };
    },
    /** Stops a run: the command ends and stops the process group it started. */
    stop: (run: string): Opened<ExtensionRunState> => {
      const found = runs.get(run);
      if (found === undefined) return unknown(run);
      if (!found.state.ended) {
        found.stopped = true;
        // A run being stopped takes no reply, even before its command exits.
        found.state.asking = false;
      }
      found.child.stop();
      return { ok: true, value: found.state };
    },
    /** Stops every run still going, so none outlives the app. */
    close: (): void => {
      for (const one of runs.values()) if (!one.state.ended) one.child.stop();
    },
  };
};
export type ExtensionRuns = ReturnType<typeof extensionRuns>;
