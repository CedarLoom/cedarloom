// Waits for the checks of a pull request's head, in the repository of the current folder (gh picks it, or GH_REPO) or of -R.
// Usage: node wait-checks.mts <pr> [-R <owner/repo>]
// Reads the checks every 30 seconds, as `gh pr checks --watch --interval 30` does, and prints nothing until every check has ended.
// Then prints one line per failed or cancelled check: its workflow and name, and its Actions run id, else its link.
// Exit 0 when every check passed or was skipped, 1 when one failed or was cancelled, 2 on a usage error, a failed gh call, or no
// check reported 10 minutes after the start.
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Refused, resolveConfig } from '../../../core/config.mts';
import { hosted, hostProgram, REPO_NAME, runner } from '../../../core/registry.mts';
import type { Check, RepositoryProvider } from '../../../providers/repository/contract.mts';
import { escaped } from '../../../watcher/policy.mjs';
import { help } from '../../../core/help.mts';

const USAGE = 'usage: node wait-checks.mts <pr> [-R <owner/repo>]';
const INTERVAL = 30_000;
// Reads without a check before the call gives up: a push's checks appear within seconds, a repository without CI never.
const EMPTY_READS = 20;
const NUMBER = /^[1-9]\d*$/;
// Conclusions of a check that passed.
const PASSED = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);

class Failed extends Error {}

// The checks of pr, or [] while none is reported.
function read(repository: RepositoryProvider, pr: string, repo: string | undefined): Check[] {
  try { return repository.pullRequestChecks(pr, repo); } catch (e) { throw new Failed((e as Error).message); }
}

// One line per failed or cancelled check; a CI check gives its run id for gh run view.
function failedLines(checks: Check[]): string[] {
  return checks.filter((c) => !PASSED.has(c.conclusion ?? '')).map((c) =>
    escaped(`${c.conclusion === 'CANCELLED' ? 'cancel' : 'fail'}: ${c.workflow ? `${c.workflow} / ` : ''}${c.name}, ${c.runId !== null ? `run ${c.runId}` : c.url || 'no link'}`));
}

// The providers of the config. A refused user config is no reason not to read a check: it warns, and the defaults apply.
function configured(lookup: Parameters<typeof resolveConfig>[0]): ReturnType<typeof resolveConfig>['providers'] {
  try { return resolveConfig(lookup).providers; } catch (e) {
    if (!(e instanceof Refused) || e.file !== 'user') throw e;
    console.error(`warning: user config refused, the default providers apply: ${escaped((e.message.split('\n')[0] ?? '').trim())}`);
    return resolveConfig({ ...lookup, skipUser: true }).providers;
  }
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { repo: { type: 'string', short: 'R' } } });
  const [pr = ''] = positionals;
  if (positionals.length !== 1 || !NUMBER.test(pr) || (values.repo !== undefined && !REPO_NAME.test(values.repo))) throw new Failed(USAGE);
  const lookup = { project: values.repo === undefined ? process.cwd() : null, ...(values.repo === undefined ? {} : { repo: values.repo }), skipProject: true };
  const providers = configured(lookup);
  const program = hostProgram('repository', providers.repository);
  if (!program) throw new Failed(`${providers.repository} CLI not found on PATH`);
  const repository = hosted(providers, runner({ program, maxBuffer: 16 << 20 })).repository;
  for (let empty = 0; ; await sleep(INTERVAL)) {
    const checks = read(repository, pr, values.repo);
    if (!checks.length && ++empty >= EMPTY_READS) throw new Failed(`no checks reported on pull request ${pr}`);
    if (!checks.length || checks.some((c) => c.state === 'pending')) continue;
    const failed = failedLines(checks);
    for (const line of failed) console.log(line);
    return failed.length ? 1 : 0;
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
