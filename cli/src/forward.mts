// Commands that hand their arguments to a script of the installed plugin.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { type Coded } from '@cedarloom/shared/failure';
import { Ended } from './failure.mts';
import { run } from './process.mts';

// Starts script with this command's stdin and stderr, its output piped or this command's own; ended: its exit status and the code it
// handed over (report in packages/shared/src/failure.mts).
function start(script: string, args: string[], stdout: 'pipe' | 'inherit') {
  const child = spawn(process.execPath, [script, ...args], { stdio: ['inherit', stdout, 'inherit', 'ipc'], windowsHide: true });
  let error: Coded | undefined;
  child.on('message', (sent) => { error = sent as Coded; });
  const ended = new Promise<{ status: number; error: Coded | undefined; message?: string }>((done) => {
    child.on('error', (e) => done({ status: 127, error, message: `${script} did not run: ${e.message}` }));
    child.on('close', (code) => done({ status: code ?? 1, error }));
  });
  return { child, ended };
}

// Runs script and hands on its output; its exit status is this command's. Only a terminal is handed to the script itself, since a pipe
// can close. With --json, a script that fails without a document of its own, or hands over a code, ends this command with the error
// document. signals: those that stop this command stop the script too.
export async function forward(script: string, args: string[], signals: NodeJS.Signals[] = []): Promise<void> {
  const { child, ended } = start(script, args, args.includes('--json') || !process.stdout.isTTY ? 'pipe' : 'inherit');
  let printed = false;
  child.stdout?.on('data', () => { printed = true; }).pipe(process.stdout, { end: false });
  // A closed pipe, the one error main.mts lets pass: the script still does its work, and what it prints from then on is dropped.
  process.stdout.on('error', () => child.stdout?.resume());
  for (const signal of signals) process.on(signal, () => { child.kill(signal); });
  const { status, error, message } = await ended;
  if (status !== 0 && (error || message || !printed)) throw new Ended(status, error, message);
  process.exitCode = status;
}
// The JSON document script prints; one that fails ends this command with its status and code.
export async function documentOf(script: string, args: string[]): Promise<unknown> {
  const { child, ended } = start(script, args, 'pipe');
  let text = '';
  child.stdout?.setEncoding('utf8').on('data', (d: string) => { text += d; });
  const { status, error, message } = await ended;
  if (status !== 0) throw new Ended(status, error, message);
  return JSON.parse(text);
}
// Hands each each JSON line script prints, as it comes; one that fails ends this command with its status and code.
export async function linesOf(script: string, args: string[], each: (document: object) => void): Promise<void> {
  const { child, ended } = start(script, args, 'pipe');
  createInterface({ input: child.stdout! }).on('line', (line) => each(JSON.parse(line) as object));
  const { status, error, message } = await ended;
  if (status !== 0) throw new Ended(status, error, message);
}
// What script prints, which can be megabytes, its warnings on stderr; one that fails throws its stderr, else that it failed.
export function outputOf(script: string, args: string[], failed: string): string {
  const out = run(process.execPath, [script, ...args], { maxBuffer: 2 ** 30 });
  if (out.status !== 0) throw new Error(out.stderr || failed);
  if (out.stderr) console.error(out.stderr);
  return out.stdout;
}
