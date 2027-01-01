// cedarloom todo: the open steps only the owner can take, as a list or a script.
import { realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { keepReads } from '../host.mts';
import { problemLine, problems } from '../repositories.mts';
import { byUnblocked, forMergeCommand, localSteps, openSteps, type Step, TODO_KINDS } from '../steps.mts';
import { reads, takeStored } from '../stored.mts';
import { quoted, warn } from '../values.mts';

const stepLine = (s: Step) => `${s.kind}${s.target ? ` ${s.target}` : ''}: ${s.reason}${s.unblocks ? `; unblocks ${s.unblocks} issue(s)` : ''}${s.command ? ` (run: ${s.command.join(' ')})` : s.page ? ` (by hand: ${s.page})` : ''}`;

// One bash script: each step checks its state again through todo --check, skips when it is done, asks y/N before it acts and
// reports a failure without stopping the run; the merge steps without the needs-human label are left to cedarloom merge, and the steps no script
// can take follow at its end, each checked again the same way.
function script(steps: Step[]): string {
  const self = [process.execPath, realpathSync(process.argv[1] ?? '')].map(quoted).join(' ');
  return [
    '#!/usr/bin/env bash',
    `# The owner's open steps as cedarloom todo found them at ${new Date().toISOString()}. Each step checks its state again first.`,
    'set -u',
    `cedarloom() { ${self} "$@"; }`,
    'failed=0',
    'step() {',
    '  local kind=$1 target=$2 state answer',
    '  shift 2',
    '  if ! state=$(cedarloom todo --check "$kind" ${target:+"$target"}); then echo "FAILED $kind $target: not checked"; failed=1; return; fi',
    '  if [[ $state != open:* ]]; then echo "skip $kind $target: ${state#*: }"; return; fi',
    '  echo "$kind $target: ${state#open: }"',
    '  read -r -p "  run $* ? [y/N] " answer || answer=',
    '  if [[ $answer != [yY] ]]; then echo "  not run"; return; fi',
    '  "$@" || { echo "FAILED $kind $target: exit status $?"; failed=1; }',
    '}',
    ...steps.filter((s) => s.command && !forMergeCommand(s)).map((s) => `step ${[s.kind, s.target, ...(s.command ?? [])].map(quoted).join(' ')}`),
    ...(steps.some(forMergeCommand) ? [`echo ${quoted(`Merge steps: ${steps.filter(forMergeCommand).length}, run cedarloom merge in a terminal`)}`] : []),
    'hand() {',
    '  local kind=$1 target=$2 state',
    '  if ! state=$(cedarloom todo --check "$kind" ${target:+"$target"}); then echo "FAILED $kind $target: not checked"; failed=1; return; fi',
    '  if [[ $state == open:* ]]; then echo "$kind $target: ${state#open: } (by hand: $3)"; fi',
    '}',
    ...(steps.some((s) => s.page) ? ["echo 'Steps no script can take:'"] : []),
    ...steps.filter((s) => !s.command && s.page).map((s) => `hand ${[s.kind, s.target, s.page ?? ''].map(quoted).join(' ')}`),
    'exit $failed',
    '',
  ].join('\n');
}
async function todo(c: Todo) {
  keepReads();
  if (c.check) {
    const kind = TODO_KINDS.find((k) => k.id === c.check?.kind);
    if (!kind) throw new Usage(`not a step kind: ${c.check.kind}`);
    const reason = await kind.open(c.check.target);
    return console.log(reason === null ? 'done: no longer open' : `open: ${reason}`);
  }
  if (!c.refresh) takeStored(c.local);
  const steps = c.local ? await localSteps() : await byUnblocked(await openSteps(warn, c.refresh, TODO_KINDS, Boolean(c.json)), warn);
  for (const { repo, problem } of problems.values()) console.error(`warning: ${problemLine(repo, problem)}`);
  if (c.json) return console.log(JSON.stringify({ steps, reads: reads() }, null, 2));
  if (c.script) {
    writeFileSync(c.script, script(steps), { mode: 0o755 });
    return console.log(`written: ${c.script}, ${steps.filter((s) => s.command && !forMergeCommand(s)).length} steps to run, ${steps.filter((s) => !s.command).length} by hand, ${steps.filter(forMergeCommand).length} for cedarloom merge; run it with bash ${c.script}`);
  }
  if (!steps.length) return console.log('no open owner steps');
  for (const s of steps) console.log(stepLine(s));
}

// todo [--json | --script <file>] [--refresh | --local], and the script's own todo --check <kind> [<target>].
function todoArgs(args: string[]): Todo {
  const [first, second, third] = args, usage = 'todo [--json | --script <file>] [--refresh | --local] | todo --check <kind> [<target>]';
  if (first === '--check') {
    if (!second || args.length > 3) throw new Usage(usage);
    return { name: 'todo', json: false, refresh: false, local: false, check: { kind: second, target: third ?? '' } };
  }
  const s = scan(args, { json: {}, refresh: {}, local: {}, script: { value: 'plain' } }, usage), script = s.one('script');
  if ((s.has('json') && script !== undefined) || (s.has('local') && (s.has('refresh') || script !== undefined))) throw new Usage(usage);
  return { name: 'todo', json: s.has('json'), refresh: s.has('refresh'), local: s.has('local'), ...(script === undefined ? {} : { script: resolve(script) }) };
}

type Todo = { name: 'todo'; json: boolean; refresh: boolean; local: boolean; script?: string; check?: { kind: string; target: string } };
export default command({
  help: { order: 340, text: `  todo [--json | --script <file>] [--refresh | --local]
                                   the open steps only the owner can take, from what the watcher stored while fresh (--refresh reads the host,
                                   --local only this machine's files),
                                   or one bash script that runs them, each after a y/N` },
  parse: todoArgs,
  run: todo,
});
