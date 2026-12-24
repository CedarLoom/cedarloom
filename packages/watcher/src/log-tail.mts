// A flow run step's worker output, read from a byte offset for `cedarloom run log`: the output.jsonl of the step's plain-provider job,
// ANSI-stripped and secret-redacted (packages/shared/src/redact.mts), by whole lines, so a reader tails it by passing back the next offset.
// Usage: node log-tail.mts <runId> [--step <id>] [--from <byte>] [--json]
// Prints the lines after --from (0 by default), at most 1 MiB of them, and the offset to read next: with --json {"runId", "step", "text",
// "next"}, else the text on stdout and "next <offset>" on stderr. Without --step, the newest worker of the run. A last line without its
// newline waits until it ends. An offset must be 0 or one a read gave: a start inside a line could show the end of a secret whose
// start was cut off. A step with no plain-provider worker, or a worker with no output yet, exits 1; bad input exits 2.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { readJobs } from './common.mts';
import { Failure, report } from '@cedarloom/shared/failure';
import { help } from '@cedarloom/shared/help';
import { readJournal, validateRunId } from '@cedarloom/flow/journal';
import { redact } from '@cedarloom/shared/redact';
import { stateFolder } from '@cedarloom/shared/state';
import { dashValues } from '@cedarloom/shared/dash-values';

const USAGE = 'usage: node log-tail.mts <runId> [--step <id>] [--from <byte>] [--json]';
const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CHUNK = 1 << 20;
// A line longer than this is refused: it is read whole, so a secret in it is never cut.
const MAX_LINE = 16 << 20;

class BadInput extends Error {}

// A terminal escape, as the terminal reads it (ESC, or the C1 CSI) or as a JSON string holds it (\u001b, \x1b): CSI, OSC up to BEL or ST,
// and any other ESC alone, which leaves the character after it, as a token may start there.
const ESC = String.raw`(?:\x1b|\\u001[bB]|\\x1[bB])`;
const ANSI = new RegExp(
  [
    String.raw`(?:${ESC}\[|\u009b)[0-?]*[ -/]*[@-~]`,
    String.raw`${ESC}\].*?(?:\x07|\\u0007|${ESC}(?:\\|\\\\)|$)`,
    ESC,
  ].join('|'),
  'gm',
);
// Stripped first, as an escape inside a token splits it.
const plain = (text: string): string => redact(text.replace(ANSI, ''));

// The lines of the file from byte offset from: whole lines only, at most CHUNK bytes unless one line is longer, and the offset after them.
// Throws BadInput for an offset past the end or inside a line.
export function tail(file: string, from: number): { text: string; next: number } {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file} is no regular file`);
    const at = (length: number, position: number) => {
      const buf = Buffer.alloc(length);
      return buf.subarray(0, readSync(fd, buf, 0, length, position));
    };
    if (from > 0) {
      const before = at(1, from - 1);
      if (!before.length) throw new BadInput(`--from ${from} is past the end of the output`);
      if (before[0] !== 0x0a) throw new BadInput(`--from ${from} is not the start of a line: pass the next offset of an earlier read`);
    }
    for (let want = CHUNK; ; want *= 4) {
      const buf = at(want, from), end = buf.lastIndexOf(0x0a) + 1;
      if (end > 0 || buf.length < want) return { text: plain(buf.subarray(0, end).toString('utf8')), next: from + end };
      if (want >= MAX_LINE) throw new Error(`a line of the output is longer than ${MAX_LINE} bytes`);
    }
  } finally {
    closeSync(fd);
  }
}

// The output file of the run's step, or of its newest worker without a step.
function outputOf(runId: string, step: string | undefined): { step: string; file: string } {
  const job = readJobs().jobs.findLast((j) => j.flow?.run === runId && (step === undefined || j.flow.step === step));
  if (!job?.flow) {
    const { events, recoveredTail } = readJournal(runId);
    if (!events.length && !recoveredTail) throw new Failure(`run ${runId}: not found`, { code: 'run.unknown', params: { run: runId } });
    throw new Error(`run ${runId}: no worker${step === undefined ? '' : ` of step ${step}`}`);
  }
  if (job.sessionProvider !== 'plain' || !JOB_ID.test(job.job)) throw new Error(`run ${runId}: the worker of step ${job.flow.step} keeps no output file (${job.sessionProvider} provider)`);
  const dir = join(stateFolder(), 'session', 'plain', job.job);
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`run ${runId}: the worker of step ${job.flow.step} has no output yet`);
  return { step: job.flow.step, file: join(dir, 'output.jsonl') };
}

function runCli(argv: string[], out: (text: string) => void): number {
  let parsed;
  const options = { json: { type: 'boolean' }, step: { type: 'string', multiple: true }, from: { type: 'string', multiple: true } } as const;
  try { parsed = parseArgs({ args: dashValues(argv, options), allowPositionals: true, options }); } catch { throw new BadInput(USAGE); }
  const { values, positionals } = parsed;
  const [runId] = positionals;
  // A flag given twice is a usage error, as it always was.
  if (runId === undefined || positionals.length !== 1 || (values.step?.length ?? 0) > 1 || (values.from?.length ?? 0) > 1) throw new BadInput(USAGE);
  const [step] = values.step ?? [], [fromText] = values.from ?? [];
  if (fromText !== undefined && !/^\d{1,15}$/.test(fromText)) throw new BadInput(USAGE);
  const from = fromText === undefined ? 0 : Number(fromText), json = values.json ?? false;
  try { validateRunId(runId); } catch (e) { throw new BadInput((e as Error).message); }
  const found = outputOf(runId, step);
  let read: ReturnType<typeof tail>;
  try { read = tail(found.file, from); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`run ${runId}: the worker of step ${found.step} has no output yet`);
    throw e;
  }
  if (json) out(printableJson({ runId, step: found.step, ...read }));
  else {
    process.stdout.write(read.text.split('\n').map((line) => escaped(line)).join('\n'));
    console.error(`next ${read.next}`);
  }
  return 0;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), console.log);
  } catch (e) {
    report(e, e instanceof BadInput);
    console.error(escaped((e as Error).message.split('\n')[0] ?? ''));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
