import { ChatApp, type ChatConnect, ChatLine, type ChatPairing, type ChatServiceName } from '@cedarloom/core';
import { failed, parsedJson, printed, whole } from './command-output.ts';
import type { Exec, Spawn, Spawned } from './command-runner.ts';
import type { Opened } from './opened.ts';

export const chatSlackApp = (exec: Exec): Promise<Opened<ChatApp>> =>
  whole(exec, 'cedarloom', ['chat', 'connect', 'slack', '--json'], ChatApp);

export const chatDisconnect = async (exec: Exec, service: ChatServiceName): Promise<Opened<{ output: string }>> => {
  const done = await printed(exec, 'cedarloom', ['chat', 'disconnect', service]);
  return done.ok ? { ok: true, value: { output: done.value } } : done;
};

const follow = async (state: ChatPairing, child: Spawned, args: readonly string[]): Promise<void> => {
  for await (const text of child.lines) {
    const line = ChatLine.safeParse(parsedJson(text));
    if (!line.success) continue;
    if ('code' in line.data) state.said = line.data;
    else state.connected = true;
  }
  const done = await child.exited;
  // The last line says why; those before it show the code.
  const stderr = done.stderr.trim().split('\n').at(-1) ?? '';
  if (done.exitCode !== 0) state.refusal = failed('cedarloom', args, { ...done, stderr }).refusal;
};

/** The app's one connect of a chat service at a time, kept so a page opened again shows it. `spawn` starts `cedarloom`. */
export const chatPairing = (spawn: Spawn) => {
  let state: ChatPairing = { running: false, connected: false };
  let child: Spawned | null = null;
  // A stopped command saves nothing; what it still says goes to the state it was started with.
  const stop = (): ChatPairing => {
    if (state.running) {
      child?.stop();
      state = { running: false, connected: false };
    }
    return state;
  };
  return {
    read: (): ChatPairing => state,
    start: ({ service, tokenFile }: ChatConnect): Opened<ChatPairing> => {
      stop();
      const args = ['chat', 'connect', service, '--token-file', tokenFile, '--json'];
      const started = spawn('cedarloom', args);
      if (started === null)
        return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
      const run: ChatPairing = { running: true, service, connected: false };
      state = run;
      child = started;
      void follow(run, started, args)
        .catch(() => {
          started.stop();
          run.refusal = { code: 'command.unreadable', params: { command: ['cedarloom', ...args].join(' ') } };
        })
        .finally(() => {
          run.running = false;
        });
      return { ok: true, value: run };
    },
    stop,
  };
};
