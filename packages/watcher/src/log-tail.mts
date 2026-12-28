// A flow run step's worker output, read from a byte offset for `cedarloom run log`: the output.jsonl of the step's plain-provider job,
// as one short line per message and tool call (said of the agent's provider, packages/hosts/src/agent/contract.mts), ANSI-stripped and
// secret-redacted (packages/shared/src/redact.mts), so a reader tails it by passing back the next offset.
// Usage: node log-tail.mts <runId> [--step <id>] [--from <byte>] [--json]
// Prints what the output after --from (0 by default) says, at most 1 MiB of it, and the offset to read next: with --json {"runId", "step",
// "text", "next", "streams"}, else the text on stdout and "next <offset>" on stderr. Without --step, the newest worker of the run. A last
// line without its newline, and a message that comes in parts, wait until they end. An offset must be 0 or one a read gave: a start inside
// a line or a message could show the end of a secret whose start was cut off. A worker of another session provider keeps no output: with
// --json "streams" is false and the text empty, else it exits 1, as a run without a worker and a worker with no output yet do; bad input exits 2.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { readJobs } from './common.mts';
import { Failure, report } from '@cedarloom/shared/failure';
import { help } from '@cedarloom/shared/help';
import { readJournal, validateRunId } from '@cedarloom/flow/journal';
import { agent } from '@cedarloom/hosts/agent/contract';
import { isObject } from '@cedarloom/hosts/agent/usage';
import type { Agent } from '@cedarloom/hosts/registry';
import { redact } from '@cedarloom/shared/redact';
import { stateFolder } from '@cedarloom/shared/state';
import { dashValues } from '@cedarloom/shared/dash-values';

const USAGE = 'usage: node log-tail.mts <runId> [--step <id>] [--from <byte>] [--json]';
const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CHUNK = 1 << 20;
// A line or a message in parts longer than this is refused: it is read whole, so a secret in it is never cut.
const MAX_LINE = 16 << 20;
// The most characters of one shown line.
const MAX_SHOWN = 200;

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

// Text on one line of at most MAX_SHOWN characters; cut last, as the start of a secret has no shape to redact.
function short(text: string): string {
  const line = Array.from(plain(text).replace(/\s+/g, ' ').trim());
  return line.length > MAX_SHOWN ? `${line.slice(0, MAX_SHOWN - 1).join('')}…` : line.join('');
}

const eventOf = (raw: string): Record<string, unknown> | null => {
  try { const v: unknown = JSON.parse(raw); return isObject(v) ? v : null; } catch { return null; }
};

// What the whole lines in buf say to a reader, and how many of its bytes that takes: up to a message whose end is still to come.
function readable(buf: Buffer, name: Agent): { text: string; bytes: number } {
  const starts: number[] = [], raws: string[] = [];
  for (let at = 0; at < buf.length;) {
    const end = buf.indexOf(0x0a, at);
    starts.push(at);
    raws.push(buf.toString('utf8', at, end));
    at = end + 1;
  }
  const { said, message } = agent(name), events = raws.map(eventOf);
  // Each text with the first and the last line it comes from.
  const shown: { first: number; last: number; text: string }[] = [], taken = new Set<number>();
  let cut = events.length;
  for (let i = 0; i < cut; i++) {
    if (taken.has(i)) continue;
    const event = events[i] ?? null;
    if (event === null) {
      // Lines that are no events are redacted together, as a private key takes several.
      const first = i;
      while (i + 1 < cut && events[i + 1] === null) i++;
      for (const text of plain(raws.slice(first, i + 1).join('\n')).split('\n')) shown.push({ first, last: i, text });
      continue;
    }
    const whole = message?.(events, i);
    if (whole === null) cut = i;
    else if (whole) {
      for (const part of whole.parts) taken.add(part);
      shown.push({ first: i, last: whole.parts.at(-1) ?? i, text: whole.text });
    } else for (const text of said(event)) shown.push({ first: i, last: i, text });
  }
  // The next read starts at the cut, so a message with parts on both sides of it waits too.
  for (const { first, last } of shown.toReversed()) if (last >= cut) cut = first;
  const lines = shown.filter(({ first }) => first < cut).map(({ text }) => short(text)).filter(Boolean);
  return { text: lines.map((line) => `${line}\n`).join(''), bytes: starts[cut] ?? buf.length };
}

// What the output file of an agent says from byte offset from, one line per message and tool call: of whole lines only, at most CHUNK
// bytes unless one line or message is longer, and the offset after them. Throws BadInput for an offset past the end or inside a line.
export function tail(file: string, from: number, name: Agent): { text: string; next: number } {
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
      const buf = at(want, from), { text, bytes } = readable(buf.subarray(0, buf.lastIndexOf(0x0a) + 1), name);
      if (bytes > 0 || buf.length < want) return { text, next: from + bytes };
      if (want >= MAX_LINE) throw new Error(`a line or a message of the output is longer than ${MAX_LINE} bytes`);
    }
  } finally {
    closeSync(fd);
  }
}

// The output file of the run's step, or of its newest worker without a step, and the agent that writes it; kept is null for a worker
// whose session provider keeps none.
function outputOf(runId: string, step: string | undefined): { step: string; provider: string; kept: { file: string; agent: Agent } | null } {
  const job = readJobs().jobs.findLast((j) => j.flow?.run === runId && (step === undefined || j.flow.step === step));
  if (!job?.flow) {
    const { events, recoveredTail } = readJournal(runId);
    if (!events.length && !recoveredTail) throw new Failure(`run ${runId}: not found`, { code: 'run.unknown', params: { run: runId } });
    throw new Error(`run ${runId}: no worker${step === undefined ? '' : ` of step ${step}`}`);
  }
  if (job.sessionProvider !== 'plain' || !job.agent || !JOB_ID.test(job.job)) return { step: job.flow.step, provider: job.sessionProvider, kept: null };
  const dir = join(stateFolder(), 'session', 'plain', job.job);
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`run ${runId}: the worker of step ${job.flow.step} has no output yet`);
  return { step: job.flow.step, provider: job.sessionProvider, kept: { file: join(dir, 'output.jsonl'), agent: job.agent } };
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
  if (found.kept === null) {
    if (!json) throw new Error(`run ${runId}: the worker of step ${found.step} keeps no output file (${found.provider} provider)`);
    out(printableJson({ runId, step: found.step, text: '', next: 0, streams: false }));
    return 0;
  }
  let read: ReturnType<typeof tail>;
  try { read = tail(found.kept.file, from, found.kept.agent); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`run ${runId}: the worker of step ${found.step} has no output yet`);
    throw e;
  }
  if (json) out(printableJson({ runId, step: found.step, ...read, streams: true }));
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
