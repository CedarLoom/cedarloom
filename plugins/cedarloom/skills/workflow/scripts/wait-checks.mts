// Waits for the checks of a pull request's head, in the repository of the current folder (gh picks it, or GH_REPO) or of -R.
// Usage: node wait-checks.mts <pr> [-R <owner/repo>]
// Reads the checks every 30 seconds, as `gh pr checks --watch --interval 30` does, and prints nothing until every check has ended.
// Then prints one line per failed or cancelled check: its workflow and name, and its Actions run id, else its link.
// Exit 0 once every check has ended, none failed and each check the base branch requires passed, or, where it requires none, at least one
// passed; a skipped check is none that passed. 1 when one failed or was cancelled. 2 on a usage error, a failed gh or git call, or when
// the checks that ended gave neither for 10 minutes, as before the first one is reported, naming what is missing.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveProviders } from '@cedarloom/config/config';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { hosted, hostProgram, runner } from '@cedarloom/providers/registry';
import type { Check, RepositoryProvider } from '@cedarloom/contracts/tracker';
import { escaped } from '@cedarloom/shared/child';
import { help } from '@cedarloom/shared/help';

const USAGE = 'usage: node wait-checks.mts <pr> [-R <owner/repo>]';
const INTERVAL = 30_000;
// Reads of ended checks without a success (succeeded) or a failure before the call gives up: a push's checks appear within seconds, a repository without CI never.
const MAX_READS = 20;
const NUMBER = /^[1-9]\d*$/;
// Conclusions of a check that did not fail.
const UNFAILED = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);

class Failed extends Error {}

// The checks of pr, or [] while none is reported.
function read(repository: RepositoryProvider, pr: string, repo: string | undefined): Check[] {
  try { return repository.pullRequestChecks(pr, repo); } catch (e) { throw new Failed((e as Error).message); }
}

const passed = (checks: Check[], name?: string) => checks.some((c) => c.conclusion === 'SUCCESS' && (name === undefined || c.name === name));
// Whether checks, a head's, are a success, given the names its base branch requires: right after a push or a draft marked ready, the
// host may list only skipped checks, or those of other workflows, before the ones to wait for.
// shortcut: a required check counts by its name, whatever app the branch binds it to, as this read names no app; the merge itself reads the app.
export const succeeded = (checks: Check[], required: string[]) => checks.every((c) => UNFAILED.has(c.conclusion ?? '')) && passed(checks) && required.every((name) => passed(checks, name));

// The names of the checks that pull request pr's base branch requires. Without -R, a check's own link names the repository gh picked,
// else the origin does.
function requiredOf(repository: RepositoryProvider, pr: string, given: string | undefined, checks: Check[]): string[] {
  try {
    const repo = given ?? checks.map((c) => repository.parseWebUrl(c.url)?.repo).find((r) => r !== undefined) ?? repository.parseRepository(execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim());
    if (repo === undefined) throw new Error('its repository is not known: name it with -R <owner/repo>');
    return repository.branchRules(repo, repository.pullRequest(repo, Number(pr)).baseRefName).requiredChecks;
  } catch (e) { throw new Failed(`the checks pull request ${pr} needs were not read: ${(e as Error).message}`); }
}

// One line per failed or cancelled check; a CI check gives its run id for gh run view.
function failedLines(checks: Check[]): string[] {
  return checks.filter((c) => !UNFAILED.has(c.conclusion ?? '')).map((c) =>
    escaped(`${c.conclusion === 'CANCELLED' ? 'cancel' : 'fail'}: ${c.workflow ? `${c.workflow} / ` : ''}${c.name}, ${c.runId !== null ? `run ${c.runId}` : c.url || 'no link'}`));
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
  let required: string[] | undefined;
  for (let reads = 0; ; await sleep(INTERVAL)) {
    const checks = read(repository, pr, values.repo);
    if (checks.some((c) => c.state === 'pending')) continue;
    const failed = failedLines(checks);
    for (const line of failed) console.log(line);
    if (failed.length) return 1;
    if (passed(checks)) required ??= requiredOf(repository, pr, values.repo, checks);
    if (succeeded(checks, required ?? [])) return 0;
    if (++reads < MAX_READS) continue;
    const missing = (required ?? []).filter((name) => !passed(checks, name));
    throw new Failed(!checks.length ? `no checks reported on pull request ${pr}` : `no success: ${missing.length ? `the required checks ${missing.map((name) => escaped(name)).join(', ')} did not pass` : 'no check passed'} on pull request ${pr}`);
  }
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
