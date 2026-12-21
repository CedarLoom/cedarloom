import { extractCliVersion, type Finding, PrintedVersion, type Refusal } from '@cedarloom/core';
import { z } from 'zod';
import { type Exec, type Executed, stoppedEarly } from './command-runner.ts';
import type { Opened } from './opened.ts';

type Command = Parameters<Exec>[0];

// The most of a command's stderr a refusal carries, so a long crash output stays a short message and header.
const SAID = 500;

// A command that exited with another code than 0, with what it said on stderr (null when nothing), such as why it refused,
// on one line and cut after SAID characters.
export const failed = (
  command: Command,
  args: readonly string[],
  { exitCode, stderr }: { exitCode: number; stderr: string },
): { ok: false; refusal: Refusal } => {
  const said = stderr
    .trim()
    .split(/\s*\n\s*/)
    .join(' ');
  const cut = said.length > SAID ? `${said.slice(0, SAID)}…` : said;
  const message = said === '' ? null : cut;
  return {
    ok: false,
    refusal: { code: 'command.failed', params: { command: [command, ...args].join(' '), exitCode, message } },
  };
};

// What a command printed on stdout and stderr, or why it did not run to exit code 0.
// warns: exit code 1 with printed lines and only `warning:` lines on stderr is a read that warned about a part it did not read,
// and its output stands.
export const printed = async (
  exec: Exec,
  command: Command,
  args: readonly string[],
  warns = false,
): Promise<Opened<string>> => {
  const done = await exec(command, args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command } } };
  const warned =
    warns &&
    done.exitCode === 1 &&
    done.stdout !== '' &&
    done.stderr
      .split('\n')
      .filter(Boolean)
      .every((line) => line.startsWith('warning: '));
  if (done.exitCode !== 0 && !warned) return failed(command, args, done);
  return { ok: true, value: `${done.stdout}${done.stderr}` };
};

const parsedJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
};

// The document a command printed on stdout, its exit code and stderr: doctor and todo exit 1 with a whole document after a failed check.
export const document = async <T>(
  exec: Exec,
  command: Command,
  args: readonly string[],
  schema: z.ZodType<T>,
): Promise<Opened<{ data: T; exitCode: number; stderr: string }>> => {
  const done = await exec(command, args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command } } };
  const json = parsedJson(done.stdout);
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, value: { data: parsed.data, exitCode: done.exitCode, stderr: done.stderr } };
  if (done.exitCode !== 0) return failed(command, args, done);
  const line = [command, ...args].join(' ');
  if (json === undefined) return { ok: false, refusal: { code: 'command.unreadable', params: { command: line } } };
  // JSON of another shape: the first field the schema refuses, and what printed it.
  const field = ['$', ...(parsed.error.issues[0]?.path ?? [])].join('.');
  const params = { command: line, program: command, field, ...(await printedBy(exec, command)) };
  return { ok: false, refusal: { code: 'command.shape', params } };
};

// What cedarloom answered to `args`, null when it is not installed, `stopped` when the runner stopped it.
const askCedarloom = async (exec: Exec, args: readonly string[]): Promise<Executed | null | 'stopped'> => {
  try {
    return await exec('cedarloom', args);
  } catch (error) {
    // A read the runner stopped, as of a hung CLI, tells nothing, like a failed one, so the app still starts.
    if (!stoppedEarly(error)) throw error;
    return 'stopped';
  }
};

// The version `cedarloom capabilities --json` printed: `missing` when cedarloom is not installed, `unknown` when its answer is
// unreadable. A command that refuses it (one without its plugin) still tells its own version.
export const capabilities = async (exec: Exec): Promise<PrintedVersion | 'missing' | 'unknown'> => {
  const asked = await askCedarloom(exec, ['capabilities', '--json']);
  if (asked === null) return 'missing';
  if (asked === 'stopped') return 'unknown';
  const parsed = PrintedVersion.safeParse(asked.exitCode === 0 ? parsedJson(asked.stdout) : undefined);
  if (parsed.success) return parsed.data;
  if (asked.exitCode === 0) return 'unknown';
  const told = await askCedarloom(exec, ['--version']);
  const version = told === null || told === 'stopped' || told.exitCode !== 0 ? null : extractCliVersion(told.stdout);
  return version === null ? 'unknown' : { version };
};

// The version of a command that printed a document of another shape, so the owner can tell which side is older; for cedarloom
// the version of its plugin, whose scripts print the documents.
const printedBy = async (exec: Exec, command: Command): Promise<Record<string, string | null>> => {
  if (command !== 'cedarloom') {
    const asked = await exec(command, ['--version']);
    return { version: asked !== null && asked.exitCode === 0 ? extractCliVersion(asked.stdout) : null };
  }
  const asked = await capabilities(exec);
  return { version: typeof asked === 'string' ? null : asked.version };
};

// The document of a command that prints a whole one only with exit code 0.
export const whole = async <T>(
  exec: Exec,
  command: Command,
  args: readonly string[],
  schema: z.ZodType<T>,
): Promise<Opened<T>> => {
  const read = await document(exec, command, args, schema);
  if (!read.ok) return read;
  return read.value.exitCode === 0 ? { ok: true, value: read.value.data } : failed(command, args, read.value);
};

// The document of a cedarloom read that prints it whole, or with exit code 1 after a warning, and then a warning.
export const partial = async <T extends object>(
  exec: Exec,
  args: readonly string[],
  schema: z.ZodType<T>,
): Promise<Opened<T & { findings: Finding[] }>> => {
  const read = await document(exec, 'cedarloom', args, schema);
  if (!read.ok) return read;
  const { data, exitCode } = read.value;
  const params = { command: ['cedarloom', ...args].join(' '), exitCode };
  const findings: Finding[] = exitCode === 0 ? [] : [{ code: 'command.partial', severity: 'warning', params }];
  return { ok: true, value: { ...data, findings } };
};

/** The repositories and owners a measure narrows to: an item of any of them counts; with none, every item counts. */
export interface RepoScope {
  repos: readonly string[];
  owners: readonly string[];
}

// The flags of cedarloom measures for the scope, each repeated per value.
export const scopeFlags = ({ repos, owners }: RepoScope): string[] => [
  ...repos.flatMap((repo) => ['--repo', repo]),
  ...owners.flatMap((owner) => ['--owner', owner]),
];
