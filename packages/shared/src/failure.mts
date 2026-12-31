// The codes of a failed command: what `cedarloom <command> --json` prints when it fails (cli/README.md#errors), so a reader never matches
// the English text. This list is the only one. Node built-ins only.

// Each code with its parameters.
type Params = {
  // The arguments are wrong; reason says what the command takes.
  usage: { reason: string };
  // Any failure without a code of its own: stderr says why.
  failed: Record<string, never>;
  // The plugin agent has no plugin, and no other agent either, so cedarloom setup installs it.
  'plugin.missing': Record<string, never>;
  // The folder is no git clone, or one without an origin.
  'folder.not-a-clone': { path: string };
  // The origin or the address is on no host CedarLoom knows.
  'host.unknown': Record<string, never>;
  // The host's CLI has no login; command: the one that logs in.
  'login.missing': { command: string };
  // No agent CedarLoom runs is on PATH.
  'agent.missing': Record<string, never>;
  // The host has no such repository, or the login cannot see it.
  'repository.unknown': { repo: string };
  'flow.unknown': { id: string };
  // The template is not the one --expect names: each a planHash, or none where there is no template.
  'flow.conflict': { id: string; expected: string; actual: string };
  // A draft or a write of a template is refused; step: the id of the step the reason names.
  'flow.invalid': { reason: string; step?: string };
  'run.unknown': { run: string };
  'trigger.unknown': { name: string };
  // The new version refuses the form of the config here, and no yes said to rewrite it: what the rewrite changes, and the copies it keeps.
  'config.rewrite': { changes: string[]; backups: string[] };
  'extension.installed': { id: string };
  // The manifest at the source declares another id than the one asked for.
  'extension.id-mismatch': { expected: string; actual: string };
};
export type ErrorCode = keyof Params;
export type Coded = { [C in ErrorCode]: { code: C; params: Params[C] } }[ErrorCode];

export class Failure extends Error {
  readonly error: Coded;
  constructor(message: string, error: Coded) {
    super(message);
    this.error = error;
  }
}

// Hands the code of a script's failure to the cedarloom command that started it, which prints it; a script started any other way has
// no channel, and its text on stderr is all it says. wrongArguments: e refuses the script's arguments.
export const report = (e: unknown, wrongArguments = false): void => {
  if (e instanceof Failure) process.send?.(e.error);
  else if (wrongArguments) process.send?.({ code: 'usage', params: { reason: (e as Error).message } } satisfies Coded);
};
