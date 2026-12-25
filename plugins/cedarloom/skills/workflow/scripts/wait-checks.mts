// Waits for the checks of a pull request's head, in the repository of -R, else of GH_REPO, else of the current folder's origin.
// Usage: node wait-checks.mts <pr> [-R <owner/repo>]
// Reads the checks every 30 seconds, as `gh pr checks --watch --interval 30` does, and prints nothing until every check has ended.
// Then prints one line per failed or cancelled check: its workflow and name, and its Actions run id, else its link.
// Exit 0 once every check has ended, none failed and each check the base branch requires passed, or, where it requires none, at least one
// passed. A required check that ended skipped or neutral passed, as the host counts it, but only where it is no draft and no workflow run of
// the head is left to end, at two reads of it in a row; any other skipped check is none that passed. 1 when one failed or was cancelled. 2 on a usage
// error, a failed gh or git call, or when the checks gave neither for 4 minutes after the last check and workflow run of the head ended, or, with
// none, after the start, naming what is missing.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveProviders } from '@cedarloom/config/config';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { hosted, hostProgram, runner } from '@cedarloom/providers/registry';
import type { Check, RepositoryProvider } from '@cedarloom/contracts/tracker';
import { PLAN_WITHOUT_RULES } from '@cedarloom/contracts/tracker-rules';
import { escaped } from '@cedarloom/shared/child';
import { help } from '@cedarloom/shared/help';

const USAGE = 'usage: node wait-checks.mts <pr> [-R <owner/repo>]';
const INTERVAL = 30_000;
// Reads of ended checks without a success (succeeded) or a failure before the call gives up: a push's checks appear within seconds, a repository without CI never. Under the 5 minutes a flow step gives its script (SCRIPT_MS, packages/watcher/src/runs/scripts.mts), which end the step first where a check or a run goes on for long, as the count then starts again.
const MAX_READS = 8;
const NUMBER = /^[1-9]\d*$/;
// Conclusions of a check that did not fail.
const UNFAILED = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);

class Failed extends Error {}

// The checks of pr, or [] while none is reported.
function read(repository: RepositoryProvider, pr: string, repo: string): Check[] {
  try { return repository.pullRequestChecks(pr, repo); } catch (e) { throw new Failed((e as Error).message); }
}

const passed = (checks: Check[], name?: string) => checks.some((c) => c.conclusion === 'SUCCESS' && (name === undefined || c.name === name));
const ended = (checks: Check[], name: string) => checks.some((c) => c.name === name && UNFAILED.has(c.conclusion ?? ''));
// Whether checks, a head's, are a success, given the names its base branch requires: right after a push or a draft marked ready, the
// host may list only skipped checks, or those of other workflows, before the ones to wait for. So a required check that ended without
// a failure or a success counts only where settled says that no other run of the head brings a newer one.
// shortcut: a required check counts by its name, whatever app the branch binds it to, as this read names no app; the merge itself reads the app.
export const succeeded = (checks: Check[], required: string[], settled: boolean) => checks.every((c) => UNFAILED.has(c.conclusion ?? '')) && (required.length ? required.every((name) => passed(checks, name) || (settled && ended(checks, name))) : passed(checks));

// The repository the pull request is in where no -R names it: the checks and the rules are read of the same one.
function repoHere(repository: RepositoryProvider): string {
  const named = process.env['GH_REPO']?.replace(/^github\.com\//i, '');
  let origin = '';
  try { origin = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* no origin */ }
  const repo = named || repository.parseRepository(origin);
  if (!repo || !REPO_NAME.test(repo)) throw new Failed('the repository is not known: name it with -R <owner/repo>');
  return repo;
}
// The names of the checks that pull request pr's base branch requires, none on a plan without branch rules.
function requiredOf(repository: RepositoryProvider, pr: string, repo: string): string[] {
  try {
    return repository.branchRules(repo, repository.pullRequest(repo, Number(pr)).baseRefName).requiredChecks;
  } catch (e) {
    const why = `${(e as Error).message}\n${String((e as { stderr?: unknown }).stderr ?? '')}`;
    if (PLAN_WITHOUT_RULES.test(why)) return [];
    throw new Failed(`the checks pull request ${pr} needs were not read: ${(e as Error).message}`);
  }
}

// The head of pull request pr where it is no draft and each of its workflow runs has ended, else null: a run that waits for an approval
// reads as completed, and in a draft a check may be skipped for being one.
export function quietHead(repository: RepositoryProvider, pr: string, repo: string): string | null {
  try {
    const { headRefOid: head, isDraft } = repository.pullRequest(repo, Number(pr));
    return !isDraft && repository.headRuns(repo, head).every((r) => r.status === 'completed' && r.conclusion !== 'action_required') ? head : null;
  } catch (e) { throw new Failed(`the workflow runs of pull request ${pr} were not read: ${(e as Error).message}`); }
}

// Whether a workflow run of pull request pr's head is queued or running: the host creates a check that waits for others, as a summary
// job, only once they ended. False where the runs cannot be read: the checks alone count then.
function running(repository: RepositoryProvider, pr: string, repo: string): boolean {
  try { return repository.headRuns(repo, repository.pullRequest(repo, Number(pr)).headRefOid).some((r) => r.status !== 'completed'); } catch { return false; }
}

// One line per failed or cancelled check; a CI check gives its run id for gh run view.
function failedLines(checks: Check[]): string[] {
  return checks.filter((c) => !UNFAILED.has(c.conclusion ?? '')).map((c) =>
    escaped(`${c.conclusion === 'CANCELLED' ? 'cancel' : 'fail'}: ${c.workflow ? `${c.workflow} / ` : ''}${c.name}, ${c.runId !== null ? `run ${c.runId}` : c.url || 'no link'}`));
}

// The exit code of the wait for pull request pr's checks, by host's reads, pause between two of them.
export async function waited(pr: string, host: { checks: () => Check[]; required: () => string[]; quietHead: () => string | null; running: () => boolean }, pause: () => Promise<unknown>): Promise<number> {
  let required: string[] | undefined;
  // The head the read before found no run left of: the host makes the run of a draft marked ready some seconds later.
  // shortcut: a run it makes later than one pause is missed, compare the skipped check's time with the draft's end if that happens.
  let quiet: string | null = null;
  for (let reads = 0; ; await pause()) {
    const checks = host.checks(), before: string | null = quiet;
    quiet = null;
    if (checks.some((c) => c.state === 'pending')) { reads = 0; continue; }
    const failed = failedLines(checks);
    for (const line of failed) console.log(line);
    if (failed.length) return 1;
    if (checks.length) required ??= host.required();
    if (succeeded(checks, required ?? [], false)) return 0;
    if (succeeded(checks, required ?? [], true)) {
      quiet = host.quietHead();
      if (quiet !== null && quiet === before) return 0;
    }
    if (quiet === null && host.running()) { reads = 0; continue; }
    // A head that is quiet at the last read gets the one that confirms it.
    if (++reads < MAX_READS || (quiet !== null && reads === MAX_READS)) continue;
    const missing = (required ?? []).filter((name) => !ended(checks, name));
    throw new Failed(!checks.length ? `no checks reported on pull request ${pr}` : `no success: ${missing.length ? `the required checks ${missing.map((name) => escaped(name)).join(', ')} did not pass` : required?.length ? 'it is a draft or a workflow run of its head has not ended' : 'no check passed'} on pull request ${pr}`);
  }
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { repo: { type: 'string', short: 'R' } } });
  const [pr = ''] = positionals;
  if (positionals.length !== 1 || !NUMBER.test(pr) || (values.repo !== undefined && !REPO_NAME.test(values.repo))) throw new Failed(USAGE);
  const lookup = { project: values.repo === undefined ? process.cwd() : null, ...(values.repo === undefined ? {} : { repo: values.repo }), skipProject: true };
  const providers = resolveProviders(lookup);
  const program = hostProgram('repository', providers.repository);
  if (!program) throw new Failed(`${providers.repository} CLI not found on PATH`);
  const repository = hosted(providers, runner({ program, maxBuffer: 16 << 20 })).repository;
  const repo = values.repo ?? repoHere(repository);
  return waited(pr, { checks: () => read(repository, pr, repo), required: () => requiredOf(repository, pr, repo), quietHead: () => quietHead(repository, pr, repo), running: () => running(repository, pr, repo) }, () => sleep(INTERVAL));
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  main().then((code) => { process.exitCode = code; }, (error: unknown) => {
    const code = (error as { code?: unknown }).code;
    if (!(error instanceof Failed) && code !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw error;
    console.error((error as Error).message);
    process.exitCode = 2;
  });
}
