// Commands that hand their arguments to a script of the installed plugin.
import { run } from './process.mts';

// Runs script in this terminal; its exit status is this command's.
export function forward(script: string, args: string[]) {
  const out = run(process.execPath, [script, ...args], { stdio: 'inherit', windowsHide: true });
  if (out.stderr) console.error(out.stderr);
  process.exitCode = out.status;
}
// What script prints, which can be megabytes; one that fails throws its stderr, else that it failed.
export function outputOf(script: string, args: string[], failed: string): string {
  const out = run(process.execPath, [script, ...args], { maxBuffer: 2 ** 30 });
  if (out.status !== 0) throw new Error(out.stderr || failed);
  return out.stdout;
}
