import {
  type ArtifactQuery,
  type Finding,
  GateDecided,
  type GateDecision,
  RunList,
  type RunListResult,
  RunLog,
  RunShow,
  type TaskRuns,
  type MeasureWindow,
} from '@cedarloom/core';
import { type ArtifactType, artifactType } from './artifact-type.ts';
import { type Exec, type ExecBytes } from './command-runner.ts';
import type { Opened } from './store.ts';
import { failed, whole } from './command-output.ts';

/**
 * `cedarloom run list --json`: the open runs of the watcher's run journal, each with its task and running step; with
 * `since`, the runs that ended in that window too.
 */
export const runList = async (exec: Exec, since?: MeasureWindow): Promise<Opened<RunListResult>> => {
  const read = await whole(
    exec,
    'cedarloom',
    ['run', 'list', ...(since === undefined ? [] : ['--since', since]), '--json'],
    RunList,
  );
  if (!read.ok) return read;
  const { runs, unreadable } = read.value;
  const count = unreadable.length;
  return {
    ok: true,
    value: {
      runs,
      findings: unreadableRuns(count),
    },
  };
};

// A warning that counts the runs the journal could not read, or none.
const unreadableRuns = (count: number): Finding[] =>
  count === 0 ? [] : [{ code: 'journal.unreadable', severity: 'warning', params: { count } }];

// Whether `run show` refused a run it cannot read: it exits 1 for a run removed after the list or a journal it cannot read.
const unreadableShow = (read: Opened<RunShow>): boolean =>
  !read.ok && read.refusal.code === 'command.failed' && read.refusal.params['exitCode'] === 1;

// How many `cedarloom run show` run at once: each reads its run's journal and runs git for its verdicts.
const SHOWN_AT_ONCE = 4;

/** A task by its repository, issue and pull request, and the span from its start to its end, open while it runs. */
export interface TaskSpan {
  repo: string;
  issue: number | null;
  pr: number | null;
  start: string;
  end: string | null;
}

// Whether a run listed since the task's start belongs to its issue or pull request: a task's issue is one of its repository,
// never an outside tracker's of the same number.
const ofTask =
  ({ repo, issue, pr }: TaskSpan) =>
  (run: RunList['runs'][number]): boolean =>
    run.repo?.toLowerCase() === repo.toLowerCase() &&
    ((issue !== null && run.tracker === null && run.issue === issue) || (pr !== null && run.pr === pr));

// A task of no issue or pull request, or one that ended before it started, has no runs to read.
const hasRuns = ({ issue, pr, start, end }: TaskSpan): boolean =>
  (issue !== null || pr !== null) && (end === null || Date.parse(end) >= Date.parse(start));

/**
 * The runs of `task`, each with its steps and verdicts from `cedarloom run show`, in the order they started: those of its
 * issue or pull request that `cedarloom run list --since` lists and that started in its span; a warning counts the runs
 * the journal could not read, and those `run show` could not, such as one removed after the list; any other failure of
 * `run show` is the answer.
 */
export const taskRuns = async (exec: Exec, task: TaskSpan): Promise<Opened<TaskRuns>> => {
  if (!hasRuns(task)) return { ok: true, value: { runs: [], findings: [] } };
  const listed = await whole(exec, 'cedarloom', ['run', 'list', '--since', task.start, '--json'], RunList);
  if (!listed.ok) return listed;
  const ids = listed.value.runs.filter(ofTask(task)).map(({ runId }) => runId);
  const shown: Opened<RunShow>[] = [];
  for (let at = 0; at < ids.length; at += SHOWN_AT_ONCE) {
    const batch = ids
      .slice(at, at + SHOWN_AT_ONCE)
      .map((id) => whole(exec, 'cedarloom', ['run', 'show', id, '--json'], RunShow));
    // oxlint-disable-next-line no-await-in-loop -- one batch at a time bounds the processes a task's page starts
    shown.push(...(await Promise.all(batch)));
  }
  for (const read of shown) if (!read.ok && !unreadableShow(read)) return read;
  const runs = shown.flatMap((read) => (read.ok ? [read.value.state] : []));
  const unshown = shown.length - runs.length;
  const from = Date.parse(task.start);
  const to = task.end === null ? Number.POSITIVE_INFINITY : Date.parse(task.end);
  const started = runs.flatMap((run) => {
    const at = run.startedAt === null ? Number.NaN : Date.parse(run.startedAt);
    return at >= from && at <= to ? [{ run, at }] : [];
  });
  return {
    ok: true,
    value: {
      runs: started.toSorted((a, b) => a.at - b.at).map(({ run }) => run),
      findings: unreadableRuns(listed.value.unreadable.length + unshown),
    },
  };
};

/** An artifact a run recorded: its name, how the app serves it, and its bytes as `cedarloom run artifact` read them. */
export interface Artifact {
  name: string;
  type: ArtifactType;
  bytes: Buffer;
}

/**
 * The artifact `id` of `run`: its name from `cedarloom run show`, then its bytes from `cedarloom run artifact`, which
 * refuses a file that changed since it was recorded; the name and first bytes decide how it is served.
 */
export const runArtifact = async (
  exec: Exec,
  execBytes: ExecBytes,
  { run, id }: ArtifactQuery,
): Promise<Opened<Artifact>> => {
  const shown = await whole(exec, 'cedarloom', ['run', 'show', run, '--json'], RunShow);
  if (!shown.ok) return shown;
  const artifact = shown.value.state.artifacts.find((recorded) => recorded.id === id);
  if (artifact === undefined) return { ok: false, refusal: { code: 'artifact.unknown', params: { run, id } } };
  const args = ['run', 'artifact', run, id];
  const done = await execBytes('cedarloom', args);
  if (done === null) return { ok: false, refusal: { code: 'command.missing', params: { command: 'cedarloom' } } };
  if (done.exitCode !== 0) return failed('cedarloom', args, done);
  const { name } = artifact;
  return { ok: true, value: { name, type: artifactType(name, done.stdout), bytes: done.stdout } };
};

/**
 * Approves or rejects the open owner gate of a pull request with `cedarloom gate approve|reject`, bound to the head the
 * owner saw: the command refuses a gate on another head, and says why.
 */
export const gateDecide = (exec: Exec, { repo, pr, head, decision }: GateDecision): Promise<Opened<GateDecided>> =>
  whole(exec, 'cedarloom', ['gate', decision, `${repo}#${String(pr)}`, '--head', head, '--json'], GateDecided);

// Whether `cedarloom run show` reported that no run with that id exists.
const runMissing = (read: Opened<RunShow>): boolean => {
  if (read.ok || read.refusal.code !== 'command.failed' || read.refusal.params['exitCode'] !== 1) return false;
  const message = read.refusal.params['message'];
  return typeof message !== 'string' || !/unreadable|torn|corrupt/i.test(message);
};

/** `cedarloom run show <runId> --json`: the run's reduced state, or `run.unknown` when no such run exists. */
export const runShow = async (exec: Exec, runId: string): Promise<Opened<RunShow['state']>> => {
  const shown = await whole(exec, 'cedarloom', ['run', 'show', runId, '--json'], RunShow);
  if (!shown.ok) {
    return runMissing(shown) ? { ok: false, refusal: { code: 'run.unknown', params: { run: runId } } } : shown;
  }
  return { ok: true, value: shown.value.state };
};

/** `cedarloom run log <runId> --from <byte> --json`: new redacted whole lines of the step's worker output and the next offset. */
export const runLog = (exec: Exec, runId: string, from: number): Promise<Opened<RunLog>> =>
  whole(exec, 'cedarloom', ['run', 'log', runId, '--from', String(from), '--json'], RunLog);
