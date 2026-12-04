// Usage: USAGE below. Sorts one red job of a run as red-runs.md says, from its log (gh run view --log-failed) and the evidence the run gathered, and prints one JSON line { kind, firstError, test, reason }: kind real, flaky, infrastructure or cancelled.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { escaped, isMain, json } from './policy.mjs';
import { readState } from './state.mjs';

// shortcut: the markers of the common test runners (node:test, TAP, Go, cargo, Jest, Vitest, Mocha, pytest); a project whose runner prints none of them reads as one whose tests never started, so add its marker here.
const TESTS_STARTED = /^(?:TAP version \d+|(?:not )?ok \d+\b|[\u25B6\u2714\u2713] |\u2139 tests \d+|=== RUN\b|--- (?:PASS|FAIL):|running \d+ tests?\b|(?:PASS|FAIL)\s+\S|RUN\s+v\d|Test Files\s|\d+ (?:passing|failing)\b|Test Suites:|=+ test session starts =+)/;
// A line that names a test without failing it.
const PASSED = /^(?:ok \d+\b|# Subtest: |[\u2714\u2713] |--- PASS:|PASS \S)/;
// A failed test, by runner: TAP, node:test, Go, pytest, Jest (not its console block), Vitest, Mocha. It is the first error where one failed, as output of passing tests can name an error too.
const FAILED_TEST = /^(?:not ok \d+\b|\u2716 |--- FAIL:|FAILED |\u25CF (?!Console$)|\u00D7 |FAIL\s+\S+ > |\d+\) \S)/;
const ERROR = /^##\[error\]|\berror\b|\bERR!|\w*Error\b/i;
// The runner or the hosting service failed, not the project.
const RUNNER = /runner has received a shutdown signal|lost communication with the server|exceeded the maximum execution time|No space left on device/i;
// The network failed: infrastructure only before the tests start, as a test can print such an error too.
const NETWORK = /\b(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND)\b|Could not resolve host|\b50[234] (?:Bad Gateway|Service Unavailable|Gateway Time-?out)\b|rate limit exceeded/i;
// The failing test's name in the first error, by runner: TAP, node:test, Go, pytest, Jest, Vitest, Mocha.
const TEST_NAME = [/^not ok \d+ - (.+)$/, /^\u2716 (.+?)(?: \([\d.]+m?s\))?$/, /^--- FAIL: (\S+)/, /^FAILED (\S+)/, /^\u25CF (.+)$/, /^\u00D7 (.+?)(?: [\d.]+m?s)?$/, /^FAIL\s+\S+ > (.+)$/, /^\d+\) (.+)$/];

// A log line without the job and step columns of --log-failed, its timestamp and color codes.
const textOf = (line) => line.split('\t').at(-1).replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\x1b\[[\d;]*m/g, '').trim();

// GitHub ended the job, not the project: one rerun is all such a run needs.
const STOPPED = ['cancelled', 'timed_out'];

// attempt: the job's attempt on its head; conclusions: those of the run's failed jobs (gh run view --json jobs); retryPassed: an attempt of the job on the same head passed; failedElsewhere: the job failed with the same first error in a push run whose head does not hold the first failing commit; flaky: the repository's flaky list (state.mjs noteFlaky).
export function sortRun(log, { attempt = 1, conclusions = [], retryPassed = false, failedElsewhere = false, flaky = [] } = {}) {
  const lines = log.split('\n').map(textOf).filter(Boolean);
  const failedTest = lines.find((line) => FAILED_TEST.test(line));
  const started = failedTest !== undefined || lines.some((line) => TESTS_STARTED.test(line));
  const firstError = failedTest ?? lines.find((line) => !PASSED.test(line) && ERROR.test(line)) ?? null;
  const named = firstError && TEST_NAME.map((pattern) => pattern.exec(firstError)?.[1]).find(Boolean);
  const test = named ?? firstError;
  const sorted = (kind, reason) => ({ kind, firstError, test, reason });
  if (attempt === 1 && conclusions.length && conclusions.every((c) => STOPPED.includes(c))) return sorted('cancelled', 'every failed job of the run was cancelled or timed out');
  if (!firstError) return sorted('infrastructure', 'the log ends without an error');
  // A failed test outranks any runner or network error, also one its title names.
  if (!failedTest && (RUNNER.test(firstError) || (!started && NETWORK.test(firstError)))) return sorted('infrastructure', 'the first error is a runner or network error');
  if (retryPassed) return sorted('flaky', 'an attempt on the same head passed');
  // One rerun per head: a later attempt that failed again is retry evidence of a real failure.
  if (attempt === 1 && flaky.some((entry) => entry?.test === test)) return sorted('flaky', 'the flaky list names the test');
  if (attempt === 1 && started && failedElsewhere) return sorted('flaky', 'a branch without the change failed the same way');
  return sorted('real', started ? 'the tests ran and no evidence shows a flaky test' : 'the log ends before the tests start, on an error of the project');
}

const USAGE = 'usage: node red-run.mjs <log file> [--attempt <n>] [--conclusion <conclusion>...] [--retry-passed] [--failed-elsewhere] [--flaky <state>/flaky-<key>.json]';

export function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { attempt: { type: 'string' }, conclusion: { type: 'string', multiple: true }, 'retry-passed': { type: 'boolean' }, 'failed-elsewhere': { type: 'boolean' }, flaky: { type: 'string' } } });
  const attempt = Number(values.attempt ?? 1);
  if (positionals.length !== 1 || !Number.isInteger(attempt) || attempt < 1) throw new Error(USAGE);
  // A missing or unreadable list names no test: the failure then sorts as real, never skipped.
  const flaky = values.flaky === undefined ? [] : readState(values.flaky)?.tests ?? [];
  return sortRun(readFileSync(positionals[0], 'utf8'), { attempt, conclusions: values.conclusion, retryPassed: values['retry-passed'], failedElsewhere: values['failed-elsewhere'], flaky: Array.isArray(flaky) ? flaky : [] });
}

if (isMain(import.meta.url)) {
  try {
    console.log(json(main(process.argv.slice(2))));
  } catch (e) {
    console.error(escaped(e.message));
    process.exitCode = 2;
  }
}
