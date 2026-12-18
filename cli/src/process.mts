// The child processes of the cedarloom command: a program run to its end, one started without waiting, and a gate on how many run.
import { spawn, spawnSync, type SpawnOptions, type SpawnSyncOptions } from 'node:child_process';

// A program that cannot start (not on PATH, say) fails as one that exits 127. No program runs through a shell, so an argument, such
// as a path read from the plugin's install folder, is never read as a command line.
export const run = (file: string, args: string[], options: SpawnSyncOptions = {}) => {
  const out = spawnSync(file, args, { encoding: 'utf8', ...options, shell: false });
  if (out.error) return { status: 127, stdout: '', stderr: `${file} did not run: ${out.error.message}` };
  return { status: out.status ?? 1, stdout: String(out.stdout ?? ''), stderr: String(out.stderr ?? '').trim() };
};

// run, without waiting for the child, so several run at once.
export const started = (file: string, args: string[], options: SpawnOptions & { input?: string | undefined } = {}) => new Promise<ReturnType<typeof run>>((done) => {
  const { input, ...rest } = options;
  const child = spawn(file, args, { windowsHide: true, ...rest, shell: false });
  let stdout = '', stderr = '';
  child.stdout?.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
  child.stderr?.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
  child.on('error', (e) => done({ status: 127, stdout: '', stderr: `${file} did not run: ${e.message}` }));
  child.on('close', (status) => done({ status: status ?? 1, stdout, stderr: stderr.trim() }));
  child.stdin?.on('error', () => { /* a child that exits before reading its input fails by its status */ }).end(input ?? '');
});

// Runs each task it is given, at most limit at once, the others waiting in turn.
export function gate(limit: number) {
  let free = limit;
  const waiting: (() => void)[] = [];
  return async <T,>(task: () => Promise<T>): Promise<T> => {
    if (free > 0) free -= 1;
    else await new Promise<void>((go) => waiting.push(go));
    try { return await task(); } finally {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}
