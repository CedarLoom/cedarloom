// cedarloom gate: resolves a task's open owner gate, or answers a ticket's plan.
import { readFileSync } from 'node:fs';
import { entryOf } from '@cedarloom/watcher/queue';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { Ended } from '../failure.mts';
import { watcher } from '../plugin.mts';
import { wake } from '../wake.mts';

// Resolves a task's open owner gate through the watcher's gate command and wakes the watcher, so its next poll merges an approved
// pull request, goes on with the flow run whose gate it was (run and gate, no pr), or builds or refines the ticket whose plan it was (neither
// run nor gate). A refusal exits 2.
function gate(args: string[], json: boolean) {
  let out: { task: string; pr?: number; run?: string; gate?: string; head: string; decision: string };
  try {
    out = watcher('gate', ...args.map((arg) => (arg === '--reason=-' ? `--reason=${readFileSync(0, 'utf8')}` : arg)));
  } catch (e) {
    throw new Ended(2, undefined, (e as Error).message.trim());
  }
  console.log(json ? JSON.stringify(out) : `${out.task}: ${out.run === undefined ? 'plan' : `gate ${out.gate} of flow run ${out.run}`} ${out.decision} at ${out.head}`);
  wake(json ? console.error : console.log);
}

// gate: approve or reject, the task, then --head, --reason and --json, each once.
function gateArgs(argv: string[]): Gate {
  const [verb = '', task = '', ...flags] = argv, usage = 'gate approve|reject <owner/repo#n|KEY-n> [--head <hash>] [--reason <text>] [--json]';
  if (!['approve', 'reject'].includes(verb) || !entryOf(task)) throw new Usage(usage);
  const s = scan(flags, { head: { value: 'text' }, reason: { value: 'text' }, json: {} }, usage);
  return { name: 'gate', args: [verb, task, ...s.forwarded(['json'], true)], ...(s.has('json') ? { json: true as const } : {}) };
}

type Gate = { name: 'gate'; args: string[]; json?: true };
export default command({
  help: { order: 110, text: `  gate approve|reject <owner/repo#n|KEY-n> [--head <hash>] [--reason <text>] [--json]
                                   resolve the open owner gate of a task's pull request at its current head; refused when a
                                   worker of the task ran without a sandbox. Without one, answer the plan of a ticket that waits for
                                   your yes: approve needs --head with its text hash, reject a --reason
                                   (- reads it from stdin)` },
  parse: gateArgs,
  run(c) { gate(c.args, c.json === true); },
  action: (c) => ({ command: `gate ${c.args[0] ?? ''}`, target: c.args[1] ?? '' }),
});
