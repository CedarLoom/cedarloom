import type { Exec, StoreClock } from '@cedarloom/use-cases';

/** What a command takes from its process; tests pass their own. */
export interface Io {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  home: string;
  /** The account's home folder from the user database, which holds the agent homes in `.orca/bots/`. */
  accountHome: () => string;
  platform: NodeJS.Platform;
  realpath: (path: string) => string;
  /** The running Node.js version. */
  node: string;
  /** The package's version and its engines.node range. */
  version: string;
  required: string;
  clock: StoreClock;
  /** Runs git, gh and the plugin's scripts. */
  exec: Exec;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}
