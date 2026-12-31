// The cedarloom command (cli/README.md): runs the watcher and the config loader of the installed CedarLoom plugin as child
// processes from its install folder, and edits the user config. Its modules import the pure parts of packages/ and keep no state of
// their own but the status line's counts and the head repository of each run todo read (pulls.mts). cedarloom.js runs it.
import { printableJson } from '@cedarloom/shared/child';
import { type Coded } from '@cedarloom/shared/failure';
import { record } from './actions.mts';
import { Usage } from './arguments.mts';
import { type Action } from './command.mts';
import { helpOf, parse } from './commands.mts';
import { lastChange } from './config-write.mts';
import { codedOf, statusOf } from './failure.mts';

/** Runs the command line. A call, not the import, runs it: the guard knows the command by the file name cedarloom, not by this one. */
export async function main() {
  // A reader that closes early, such as head, needs no more of the output: the command still does its work and says nothing of it.
  for (const out of [process.stdout, process.stderr]) out.on('error', (e: NodeJS.ErrnoException) => { if (e.code !== 'EPIPE') throw e; });
  let action: Action | undefined, refusal: string | undefined, error: Coded | undefined;
  try {
    const { module, command } = await parse(process.argv.slice(2));
    action = module.action?.(command);
    await module.run(command);
    if (process.exitCode) refusal = `exit status ${process.exitCode}`;
  } catch (e) {
    const { message } = e as Error;
    if (message) console.error(e instanceof Usage ? `${message}\n\n${await helpOf(process.argv[2] ?? '')}` : message);
    process.exitCode = statusOf(e);
    refusal = message || `exit status ${process.exitCode}`;
    error = codedOf(e as Error);
  }
  // The error document of cli/README.md#errors. update takes no --json: the app, which has no terminal, reads why it waits for a yes, also
  // where a command of an earlier version handed the update to this one.
  if (error && (process.argv.includes('--json') || (error.code === 'config.rewrite' && !process.stdin.isTTY))) console.log(printableJson({ error }));
  if (action) record(action, refusal, lastChange());
}
