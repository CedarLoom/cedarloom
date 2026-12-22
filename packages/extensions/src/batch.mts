// The batch providers of approved extensions (docs/providers/models.md#extension-batch-providers), run as a command of their own so
// packages/providers/src/batch/extension.mts reaches them as a child process, never by import: reads { "model", "prompts" } as JSON on stdin, runs
// the run subcommand of <extension id>/<provider> through runExtensionProvider, which checks the input and the answer against core's
// schema (packages/providers/src/batch/extension.schema.json), refuses answers whose count is not the prompts', and prints { "answers" }. A failure
// prints its reason on stderr and exits 1.
// Usage: node batch.mts run <extension id>/<provider> (JSON on stdin)
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { help } from '@cedarloom/shared/help';
import { stateFolder } from '@cedarloom/shared/state';
import { parseExtensionProvider } from '@cedarloom/contracts/names';
import { escapeLines, runExtensionProvider, stopExtensionRuns } from './run.mts';

const USAGE = 'usage: node batch.mts run <extension id>/<provider> (JSON on stdin)';
// A batch runs every prompt of a judge pass: it ends within BATCH_MS, as the colab batch does, and prints at most OUTPUT_BYTES.
export const BATCH_MS = 180 * 60_000;
const OUTPUT_BYTES = 64 << 20;

// The answers of name's run to input, a JSON text the schema's run.input holds.
export async function runBatch(name: string, input: string): Promise<{ answers: unknown[] }> {
  const ref = parseExtensionProvider(name);
  if (!ref) throw new Error(`${name} is no <extension id>/<provider>`);
  const res = await runExtensionProvider(join(stateFolder(process.env), 'extensions'), ref.id, ref.provider, 'batch', ['run', input], { timeoutMs: BATCH_MS, maxOutputBytes: OUTPUT_BYTES });
  // Only a session provider's start and continue refuse with exit 3.
  if (!('output' in res)) throw new Error(`${name} run refused`);
  const answers = res.output['answers'] as unknown[];
  // runExtensionProvider checked input against the schema, so it parses.
  const prompts = (JSON.parse(input) as { prompts: unknown[] }).prompts.length;
  if (answers.length !== prompts) throw new Error(`${name} answered ${answers.length} of ${prompts} prompts`);
  return { answers };
}

const SELF = fileURLToPath(import.meta.url);
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [sub, name, ...rest] = process.argv.slice(2);
  if (sub !== 'run' || name === undefined || rest.length) {
    console.error(USAGE);
    process.exit(2);
  }
  // An interrupt or the caller's timeout stops the extension's run, which runs in a process group of its own, and this process waits
  // for that run to end, which removes its input file with the judge's transcripts, rather than exit and leave the file.
  // One that comes before the run starts stops it from starting: from the input read on, the run's start is synchronous.
  let stopped = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { stopped = true; process.exitCode = 1; stopExtensionRuns(); });
  try {
    const input = await text(process.stdin);
    if (stopped) throw new Error(`${name} run stopped before it started`);
    console.log(JSON.stringify(await runBatch(name, input)));
  } catch (e) {
    console.error(escapeLines((e as Error).message).replaceAll('\n', '; '));
    process.exit(1);
  }
}
