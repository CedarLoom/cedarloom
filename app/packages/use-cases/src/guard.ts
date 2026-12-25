import { GuardAnswer, GuardList, type GuardTest } from '@cedarloom/core';
import { whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';

/** The guard's rules as they hold in the folder of `exec`, and its lock, via `cedarloom guard list --json`. */
export const guardList = (exec: Exec): Promise<Opened<GuardList>> =>
  whole(exec, 'cedarloom', ['guard', 'list', '--json'], GuardList);

/** What the guard answers for a command or a write of a path, which it does not run, via `cedarloom guard test --json`. */
export const guardTest = (exec: Exec, { kind, text }: GuardTest): Promise<Opened<GuardAnswer>> => {
  // The command reads a value that starts with -- as a missing one; ./ names the same file.
  const tested = kind === 'path' ? ['--path', text.startsWith('-') ? `./${text}` : text] : ['--', text];
  return whole(exec, 'cedarloom', ['guard', 'test', '--json', ...tested], GuardAnswer);
};
