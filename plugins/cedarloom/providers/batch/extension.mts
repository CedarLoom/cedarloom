// The batch provider of an approved extension, <extension id>/<provider> (docs/providers/models.md#extension-batch-providers): its run
// runs extensions/batch.mts as a child process, with the model and prompts on stdin, which verifies the extension, runs it and checks
// the answers; this layer never imports the extensions layer. A run that fails throws, naming the provider.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import type { Answer, BatchProvider } from './contract.mts';

const BRIDGE = fileURLToPath(new URL('../../extensions/batch.mts', import.meta.url));
// The bridge's own run: past the extension's (extensions/batch.mts BATCH_MS), which ends it first.
const BRIDGE_MS = 181 * 60_000;

// Why the bridge failed, in one line of at most 500 characters: the last line of its stderr, where it prints its reason, else how it
// ended; never the error's message, which holds the command line.
const why = (e: unknown) => {
  const line = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').at(-1)?.trim() ?? '';
  if (line) return line.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 500);
  const { code, signal, status } = e as { code?: unknown; signal?: unknown; status?: unknown };
  if (code === 'ETIMEDOUT' || signal) return `it ran past its time or ended with ${String(signal ?? 'SIGKILL')}`;
  if (typeof code === 'string') return `it did not run (${code})`;
  return typeof status === 'number' ? `it exited with ${status}` : 'it printed no JSON';
};

export const extensionBatch = (name: string): BatchProvider => ({
  name,
  run: (model, prompts, env = process.env) => {
    try {
      const out = execFileSync(process.execPath, [BRIDGE, 'run', name], { input: JSON.stringify({ model, prompts }), encoding: 'utf8', cwd: homedir(), env, timeout: BRIDGE_MS, killSignal: 'SIGKILL', maxBuffer: 80 << 20, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      return (JSON.parse(out) as { answers: Answer[] }).answers;
    } catch (e) {
      throw new Error(`batch provider ${name} run failed: ${why(e)}`);
    }
  },
});
