// What the agent providers' readers share: each call bounded in time, the checks of a printed reading, a run's last JSON object and
// the clock times and month names a usage-limit message holds.
import { execFile, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { Account, AgentUsage, Windows } from './contract.mts';
import type { Agent } from '../registry.mts';

// Each usage call ends within CALL_MS. A model list ends within LIST_MS, below the 15 seconds of the config's listedModels (settings-models.mts), so the listing
// process ends its child itself before the config kills it.
const CALL_MS = 10_000;
export const LIST_MS = 12_000;

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const percent = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
// A session id of Claude Code's and Codex's form, which a command line may hold.
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The session ids an output names, in its order: what read finds in each of its JSON lines, where it has the form.
export const sessions = (output: string, read: (v: Record<string, unknown>) => unknown, form: RegExp): string[] => output.split('\n').flatMap((line) => {
  let v: unknown;
  try { v = JSON.parse(line); } catch { return []; }
  const id = isObject(v) ? read(v) : undefined;
  return typeof id === 'string' && form.test(id) ? [id] : [];
});
export const firstSession = (...of: Parameters<typeof sessions>): string | null => sessions(...of)[0] ?? null;
export const json = (text: string, what: string): unknown => { try { return JSON.parse(text); } catch { throw new Error(`${what} printed no JSON`); } };
// A reset time in Unix seconds, or null when absent; a time at or before 1970 means the window has not started.
export const seconds = (v: unknown, what: string): number | null => {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} printed an unreadable reset time`);
  return v > 0 ? v * 1000 : null;
};
export const iso = (v: unknown, what: string): number | null => {
  if (v === undefined || v === null) return null;
  const at = Date.parse(String(v));
  if (Number.isNaN(at)) throw new Error(`${what} printed an unreadable reset time`);
  return at > 0 ? at : null;
};
export const blank = (): Windows => ({ five: null, seven: null });

// The child environment: the user's tools read their accounts under HOME and find their helpers on PATH.
export const env = () => ({ LC_ALL: 'C', HOME: homedir(), PATH: process.env['PATH'] ?? '', ...(process.env['CODEX_HOME'] ? { CODEX_HOME: process.env['CODEX_HOME'] } : {}) });
export const call = async (file: string, args: string[]) => (await promisify(execFile)(file, args, { encoding: 'utf8', env: env(), timeout: CALL_MS, killSignal: 'SIGKILL', maxBuffer: 16 << 20, windowsHide: true })).stdout;

// A program that answers JSON lines only while its stdin stays open: it gets the first line, and each line it prints goes to reply,
// which sends more lines, returns the answer, or throws to refuse. It runs in the home folder, so no project's settings apply.
export function converse(file: string, args: string[], childEnv: NodeJS.ProcessEnv, name: string, first: object, reply: (message: Record<string, unknown>, send: (message: object) => void) => unknown): Promise<unknown> {
  const child = spawn(file, args, { cwd: homedir(), env: childEnv, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const lines = createInterface({ input: child.stdout });
  let timer: NodeJS.Timeout | undefined;
  return new Promise<unknown>((done, fail) => {
    child.on('error', fail);
    child.stdin.on('error', fail);
    timer = setTimeout(() => fail(new Error(`${name} ran past 10 s`)), CALL_MS);
    child.on('exit', () => fail(new Error(`${name} ended before it answered`)));
    lines.on('line', (line) => {
      let message: unknown;
      try { message = JSON.parse(line); } catch { return; }
      if (!isObject(message)) return;
      try { const answer = reply(message, send); if (answer !== undefined) done(answer); } catch (e) { fail(e); }
    });
    send(first);
  }).finally(() => {
    clearTimeout(timer);
    lines.close();
    child.stdin.destroy();
    child.stdout.destroy();
    child.kill('SIGKILL');
  });
}

const failed = (e: unknown, name: string) => ((e as { code?: unknown }).code === 'ETIMEDOUT' || (e as { killed?: boolean }).killed ? `${name} ran past 10 s` : (e as Error).message.startsWith(name) ? (e as Error).message : `${name} failed`);

// An agent's reading that names why it is unknown, and the reading of read, unknown with its failure where read throws.
export const unknown = (agent: Agent, reader: string, why: string): AgentUsage => ({ agent, reader, state: 'unknown', why });
export async function reading(agent: Agent, reader: string, read: () => Promise<Account[]>): Promise<AgentUsage> {
  try { return { agent, reader, state: 'read', accounts: await read() }; } catch (e) { return unknown(agent, reader, failed(e, reader.split(' ')[0] as string)); }
}

// The last JSON object of an agent's output, one per line, among those keep takes; a line that is no JSON is skipped. Output that
// holds no such line is read as one JSON document, as a CLI may print its one object across lines.
export function lastJson(output: string, keep: (v: Record<string, unknown>) => boolean): Record<string, unknown> | undefined {
  const object = (text: string): Record<string, unknown> | null => {
    let v: unknown;
    try { v = JSON.parse(text); } catch { return null; }
    return typeof v === 'object' && v !== null && !Array.isArray(v) && keep(v as Record<string, unknown>) ? v as Record<string, unknown> : null;
  };
  return output.split('\n').map(object).filter((o) => o !== null).at(-1) ?? object(output) ?? undefined;
}
export const text = (v: unknown) => (typeof v === 'string' ? v : '');
// What a tool call works on, by the names the agents give it, the most telling first.
const TARGETS = ['command', 'CommandLine', 'pattern', 'query', 'url', 'file_path', 'filePath', 'path', 'Path', 'description'];
// A tool call as a reader sees it: its name and what it works on, else its whole input as JSON, whose names tell redact a secret.
export function toolCall(name: unknown, input: unknown): string {
  const target = isObject(input) ? TARGETS.map((key) => text(input[key])).find(Boolean) ?? (Object.keys(input).length ? JSON.stringify(input) : '') : text(input);
  return target ? `${text(name)}: ${target}` : text(name);
}
// Short terminal UI chrome before a CLI's own error line (indent, box borders, bullets, status symbols, "Error:").
export const TEXT_PREFIX = '(?:^|\\n)[ \\t\\u2502\\u2503|\\u2022\\u25cf\\u23fa\\u25a0\\u25aa\\u25b8\\u25b9\\u276f\\u203a>!\\u2717\\u2715\\u2716\\u26a0\\u2500-]{0,8}(?:Error:\\s*)?';
// No usage-limit window resets more than two weeks out; a parsed timestamp past this falls back to host readings or the default pause.
export const MAX_RESET_MS = 14 * 86_400_000;
export const boundedReset = (resetsAt: number | null, at: number): number | null =>
  resetsAt !== null && Number.isFinite(resetsAt) && resetsAt > at && resetsAt <= at + MAX_RESET_MS ? resetsAt : null;

export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
// The first time after at, in this machine's time zone, that a clock time names (hour 1 to 12, am or pm), on a weekday where given.
export function nextClock(at: number, hour: number, minute: number, half: string, day?: string): number | null {
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const t = new Date(at);
  t.setHours((hour % 12) + (half.toLowerCase() === 'pm' ? 12 : 0), minute, 0, 0);
  const weekday = day === undefined ? -1 : DAYS.indexOf(day.toLowerCase());
  while (t.getTime() <= at || (weekday >= 0 && t.getDay() !== weekday)) t.setDate(t.getDate() + 1);
  return t.getTime();
}
