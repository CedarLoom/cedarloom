import {
  ConfigCompare,
  type Finding,
  type NeedsOwner,
  OwnerSteps,
  type Refusal,
  RepoName,
  type WatchedRepos,
  type WatcherShortcuts,
} from '@cedarloom/core';
import { z } from 'zod';
import type { Exec } from './command-runner.ts';
import type { Opened } from './store.ts';

type Command = Parameters<Exec>[0];

// What a command printed on stdout and stderr, or why it did not run to exit code 0.
const printed = async (exec: Exec, command: Command, args: readonly string[]): Promise<Opened<string>> => {
  const done = await exec(command, args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command } } };
  if (done.exitCode !== 0) {
    const params = { command: [command, ...args].join(' '), exitCode: done.exitCode };
    return { ok: false, refusal: { code: 'command.failed', params } };
  }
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

const failed = (command: Command, args: readonly string[], exitCode: number): { ok: false; refusal: Refusal } => ({
  ok: false,
  refusal: { code: 'command.failed', params: { command: [command, ...args].join(' '), exitCode } },
});

// The document a command printed on stdout, and its exit code: doctor and todo exit 1 with a whole document after a failed check.
const document = async <T>(
  exec: Exec,
  command: Command,
  args: readonly string[],
  schema: z.ZodType<T>,
): Promise<Opened<{ data: T; exitCode: number }>> => {
  const done = await exec(command, args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command } } };
  const parsed = schema.safeParse(parsedJson(done.stdout));
  if (parsed.success) return { ok: true, value: { data: parsed.data, exitCode: done.exitCode } };
  if (done.exitCode !== 0) return failed(command, args, done.exitCode);
  return { ok: false, refusal: { code: 'command.unreadable', params: { command: [command, ...args].join(' ') } } };
};

// The document of a command that prints a whole one only with exit code 0.
const whole = async <T>(
  exec: Exec,
  command: Command,
  args: readonly string[],
  schema: z.ZodType<T>,
): Promise<Opened<T>> => {
  const read = await document(exec, command, args, schema);
  if (!read.ok) return read;
  return read.value.exitCode === 0 ? { ok: true, value: read.value.data } : failed(command, args, read.value.exitCode);
};

/** Each host's config against CedarLoom's suggestions, from `cedarloom config compare`. */
export const configCompare = (exec: Exec): Promise<Opened<ConfigCompare>> =>
  whole(exec, 'cedarloom', ['config', 'compare'], ConfigCompare);

/** The steps only the owner can take, from `cedarloom todo --json`; a warning when it could not read them all. */
export const ownerSteps = async (exec: Exec): Promise<Opened<OwnerSteps & { findings: Finding[] }>> => {
  const read = await document(exec, 'cedarloom', ['todo', '--json'], OwnerSteps);
  if (!read.ok) return read;
  const { data, exitCode } = read.value;
  const params = { command: 'cedarloom todo --json', exitCode };
  const findings: Finding[] = exitCode === 0 ? [] : [{ code: 'command.partial', severity: 'warning', params }];
  return { ok: true, value: { ...data, findings } };
};

const DoctorChecks = z.object({ checks: z.array(z.object({ id: z.string() })) });

/** The repositories the machine config names: doctor checks a ruleset in each, as `ruleset:<owner/repo>`. */
export const watchedRepos = async (exec: Exec): Promise<Opened<WatchedRepos>> => {
  const doctor = await document(exec, 'cedarloom', ['doctor', '--json'], DoctorChecks);
  if (!doctor.ok) return doctor;
  const repos = doctor.value.data.checks.flatMap(({ id }) => {
    const repo = id.startsWith('ruleset:') ? id.slice('ruleset:'.length) : '';
    return RepoName.safeParse(repo).success ? [repo] : [];
  });
  return { ok: true, value: { repos } };
};

const SearchedPulls = z.array(
  z.object({
    repository: z.object({ nameWithOwner: RepoName }),
    number: z.number().int(),
    title: z.string(),
    url: z.url({ protocol: /^https$/ }),
  }),
);

/** The watcher's status, its last 20 log lines and `cedarloom list`. */
export const watcherShortcuts = async (exec: Exec): Promise<Opened<WatcherShortcuts>> => {
  const [status, logs, list] = await Promise.all([
    printed(exec, 'cedarloom', ['status']),
    printed(exec, 'cedarloom', ['logs', '-n', '20']),
    printed(exec, 'cedarloom', ['list']),
  ]);
  if (!status.ok) return status;
  if (!logs.ok) return logs;
  if (!list.ok) return list;
  return { ok: true, value: { status: status.value, logs: logs.value, list: list.value } };
};

/** The open pull requests labeled needs-owner in the repositories of these owners, whoever opened them. */
export const needsOwner = async (exec: Exec, owners: readonly string[]): Promise<Opened<NeedsOwner>> => {
  const search = [
    'search',
    'prs',
    '--label',
    'needs-owner',
    '--state',
    'open',
    ...owners.flatMap((owner) => ['--owner', owner]),
  ];
  const pulls = await whole(
    exec,
    'gh',
    [...search, '--json', 'repository,number,title,url', '--limit', '100'],
    SearchedPulls,
  );
  if (!pulls.ok) return pulls;
  const pullRequests = pulls.value.map(({ repository, number, title, url }) => ({
    repo: repository.nameWithOwner,
    number,
    title,
    url,
  }));
  return { ok: true, value: { pullRequests } };
};

/** Wakes the watcher for a poll now, or pauses or resumes a watched repository; each changes only the local watcher. */
export const watcherCommand = (
  exec: Exec,
  command: readonly ['poll'] | readonly ['pause' | 'resume', string],
): Promise<Opened<string>> => printed(exec, 'cedarloom', command);
