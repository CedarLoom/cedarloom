// The names a run and its session agree on: the files a session leaves in its checkout, the issues it says it filed, and the name of the
// trigger that started it. No import, so every folder can read them.

// The folder of a checkout where a session's point steps leave their output, one JSON file each, which the watcher records as artifacts
// of the job's run (packages/watcher/src/run-journal.mts). It stays out of commits as the verdicts file does.
export const POINT_FILES = '.cedarloom/points';
// Where gate.mts keeps its last gate log in a checkout, out of commits, which the watcher records as an artifact of the job's run.
export const GATE_LOG = '.cedarloom/gate.log';
// The record of the process group a running gate command leads, which gate.mts --stop reads.
export const GATE_RUN = '.cedarloom/gate.run';

// The template of a run that follows no flow: a job or merge step of the watcher, and a take. No flow can have it, as a flow id has no dot.
export const JOB_TEMPLATE = 'watcher.job';

// A flow trigger's name.
export const TRIGGER_NAME = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;

export const isPosInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
// The most issues one step's worker may name as filed: a split files three parts at most, with room to spare.
const MAX_FILED = 10;
// A list of filed issue numbers: 1 to MAX_FILED different positive whole numbers.
export function checkFiled(value: unknown): void {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_FILED || !value.every(isPosInt) || new Set(value).size !== value.length) throw new Error(`filed must list 1 to ${MAX_FILED} different issue numbers`);
}
