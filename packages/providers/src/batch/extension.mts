// The batch provider of an approved extension, <extension id>/<provider> (docs/providers/models.md#extension-batch-providers): its run
// runs packages/extensions/src/batch.mts as a child process, with the model and prompts on stdin, which verifies the extension, runs it and checks
// the answers; this layer never imports the extensions layer. A run that fails throws, naming the provider.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateFolder } from '@cedarloom/shared/state';
import type { Answer, BatchProvider } from '@cedarloom/contracts/batch';

const BRIDGE = fileURLToPath(new URL('../../../extensions/src/batch.mts', import.meta.url));
// The bridge's own run: past the extension's (packages/extensions/src/batch.mts BATCH_MS), which ends it first. Its SIGTERM lets the bridge remove
// the input file, as the bridge waits for the extension's run to end.
const BRIDGE_MS = 181 * 60_000;
// An extension id or provider name, as a folder name in the extension store.
const NAME = /^[a-z][a-z0-9-]{0,63}$/;

// Whether the installed extension id declares a batch provider name, read from its manifest for routing alone: packages/extensions/src/batch.mts
// verifies its approval and folder before anything runs.
export function declaresBatch(id: string, name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!NAME.test(id) || !NAME.test(name)) return false;
  try {
    const manifest = JSON.parse(readFileSync(join(stateFolder(env), 'extensions', id, 'cedarloom-extension.json'), 'utf8')) as { providers?: unknown };
    return Array.isArray(manifest.providers) && manifest.providers.some((p: { name?: unknown; capability?: unknown } | null) => p?.name === name && p.capability === 'batch');
  } catch { return false; }
}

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
      const out = execFileSync(process.execPath, [BRIDGE, 'run', name], { input: JSON.stringify({ model, prompts }), encoding: 'utf8', cwd: homedir(), env, timeout: BRIDGE_MS, killSignal: 'SIGTERM', maxBuffer: 80 << 20, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      return (JSON.parse(out) as { answers: Answer[] }).answers;
    } catch (e) {
      throw new Error(`batch provider ${name} run failed: ${why(e)}`);
    }
  },
});
