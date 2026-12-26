import { GuardAnswer, GuardList, type GuardTest } from '@cedarloom/core';
import { whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';

/** The guard's rules as they hold in the folder of `exec`, or for the repository `repo` or every one of `owner` by the user config, and its lock, via `cedarloom guard list --json`. */
export const guardList = (
  exec: Exec,
  { repo, owner }: { repo?: string | undefined; owner?: string | undefined } = {},
): Promise<Opened<GuardList>> =>
  whole(
    exec,
    'cedarloom',
    [
      'guard',
      'list',
      '--json',
      ...(repo === undefined ? [] : ['--repo', repo]),
      ...(owner === undefined ? [] : ['--owner', owner]),
    ],
    GuardList,
  );

/** What the guard answers for a command, given on stdin, or a write of a path, which it does not run, via `cedarloom guard test --json`; an abort of `signal` stops it. */
export const guardTest = (exec: Exec, { kind, text }: GuardTest, signal: AbortSignal): Promise<Opened<GuardAnswer>> => {
  // The command reads a value that starts with -- as a missing one; ./ names the same file.
  const args = [
    'guard',
    'test',
    '--json',
    ...(kind === 'path' ? ['--path', text.startsWith('-') ? `./${text}` : text] : ['-']),
  ];
  const input = kind === 'command' ? text : undefined;
  // A failed answer asks for the version too, which reads no stdin.
  return whole(
    (command, a) => exec(command, a, a === args ? input : undefined, signal),
    'cedarloom',
    args,
    GuardAnswer,
  );
};
