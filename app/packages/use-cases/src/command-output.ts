import {
  ErrorDocument,
  extractCliVersion,
  type Finding,
  type Params,
  PrintedVersion,
  type Refusal,
} from '@cedarloom/core';
import type { ErrorCode } from '@cedarloom/shared/failure';
import { z } from 'zod';
import { type Exec, type Executed, stoppedEarly } from './command-runner.ts';
import type { Opened } from './opened.ts';

type Command = Parameters<Exec>[0];

// The most of a command's text a refusal carries, so a long crash output stays a short message and header.
const SAID = 500;

const cut = (text: string): string => (text.length > SAID ? `${text.slice(0, SAID)}…` : text);

// The codes of the cedarloom command the app refuses with as they are, each with a message of the same name; `usage` and `failed` say
// nothing the owner can act on, so they stay `command.failed` with the command's text.
const CODED: Record<Exclude<ErrorCode, 'usage' | 'failed'>, true> = {
  'flow.unknown': true,
  'flow.conflict': true,
  'flow.invalid': true,
  'run.unknown': true,
  'trigger.unknown': true,
  'extension.installed': true,
  'extension.id-mismatch': true,
};
const isCoded = (code: string): code is keyof typeof CODED => Object.hasOwn(CODED, code);

const shortened = (params: Params): Params =>
  Object.fromEntries(
    Object.entries(params).map(([name, value]) => [name, typeof value === 'string' ? cut(value) : value]),
  );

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
  const message = said === '' ? null : cut(said);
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

// The field names a schema declares.
const declared = (schema: z.ZodType): Set<string> => {
  const names = new Set<string>();
  JSON.stringify(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }), (key, value: unknown) => {
    if (key === 'properties') for (const name of Object.keys(Object(value))) names.add(name);
    return value;
  });
  return names;
};

const typeOf = (value: unknown): string => {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  return Array.isArray(value) ? 'array' : typeof value;
};

type Names = ReadonlySet<string>;

// A path in a document. A key the schema does not declare, such as a repository a record is keyed by, reads `*`, since a report
// of the refusal is public.
const pathOf = (path: readonly PropertyKey[], names: Names): string[] =>
  path.map((key) => (typeof key === 'number' || names.has(String(key)) ? String(key) : '*'));

// What the schema wants where an issue lies: for a union, what each of its shapes misses first.
const expectedBy = (issue: z.core.$ZodIssue, names: Names): string => {
  switch (issue.code) {
    case 'invalid_type':
      return issue.expected;
    case 'invalid_format':
      return issue.format;
    case 'invalid_value':
      return issue.values.join(' | ');
    case 'too_small':
      return `${issue.origin} from ${String(issue.minimum)}`;
    case 'too_big':
      return `${issue.origin} up to ${String(issue.maximum)}`;
    case 'unrecognized_keys':
      return 'no undeclared field';
    case 'invalid_union':
      return issue.errors
        .flatMap(([first]) =>
          first === undefined ? [] : [[...pathOf(first.path, names), expectedBy(first, names)].join(' ')],
        )
        .join(' or ');
    default:
      return `a value that passes ${issue.code}`;
  }
};

const Keyed = z.record(z.string(), z.unknown());

// Where a document first differs from its schema: the field, what the schema expects there and the type that came.
const mismatchOf = (json: unknown, schema: z.ZodType, issue: z.core.$ZodIssue): Record<string, string> => {
  const names = declared(schema);
  let came = json;
  for (const key of issue.path)
    came = Array.isArray(came) ? came[Number(key)] : Keyed.safeParse(came).data?.[String(key)];
  return {
    field: ['$', ...pathOf(issue.path, names)].join('.'),
    expected: expectedBy(issue, names),
    received: typeOf(came),
  };
};

// The refusal of a command that failed with an error document: its code where the app has it, else what the command said.
const refused = (command: Command, args: readonly string[], done: Executed, { error }: ErrorDocument) =>
  isCoded(error.code)
    ? { ok: false as const, refusal: { code: error.code, params: shortened(error.params) } }
    : failed(command, args, done);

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
  const error = done.exitCode === 0 ? undefined : ErrorDocument.safeParse(json).data;
  if (error !== undefined) return refused(command, args, done, error);
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, value: { data: parsed.data, exitCode: done.exitCode, stderr: done.stderr } };
  if (done.exitCode !== 0) return failed(command, args, done);
  const line = [command, ...args].join(' ');
  if (json === undefined) return { ok: false, refusal: { code: 'command.unreadable', params: { command: line } } };
  // JSON of another shape: the first field the schema refuses, and what printed it.
  const [issue] = parsed.error.issues;
  const params = {
    command: line,
    program: command,
    ...(issue === undefined ? {} : mismatchOf(json, schema, issue)),
    ...(await printedBy(exec, command)),
  };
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
