// Waits for the checks of a pull request's head, in the repository of the current folder (gh picks it, or GH_REPO) or of -R.
// Usage: node wait-checks.mts <pr> [-R <owner/repo>]
// Reads the checks every 30 seconds, as `gh pr checks --watch --interval 30` does, and prints nothing until every check has ended.
// Then prints one line per failed or cancelled check: its workflow and name, and its Actions run id, else its link.
// Exit 0 when every check passed or was skipped, 1 when one failed or was cancelled, 2 on a usage error, a failed gh call, or no
// check reported 10 minutes after the start.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { program } from '../../hooks/git-program.mts';
import { escaped } from '../../watcher/policy.mjs';

const USAGE = 'usage: node wait-checks.mts <pr> [-R <owner/repo>]';
const INTERVAL = 30_000;
// Reads without a check before the call gives up: a push's checks appear within seconds, a repository without CI never.
const EMPTY_READS = 20;
const NUMBER = /^[1-9]\d*$/;
const REPO = /^[\w.-]+\/[\w.-]+$/;
// gh's message when the head has no check yet.
const NO_CHECKS = /no checks reported/;
// Conclusions of an ended check that gh files under the pending bucket: neither runs again, so each counts as failed.
const ENDED = new Set(['STARTUP_FAILURE', 'STALE']);

type Check = { name: string; bucket: string; state: string; link: string; workflow: string };
class Failed extends Error {}

// The checks of pr, or [] while none is reported.
function read(gh: string, pr: string, repo: string | undefined): Check[] {
  const r = spawnSync(gh, ['pr', 'checks', pr, ...(repo ? ['-R', repo] : []), '--json', 'name,bucket,state,link,workflow'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true });
  if (r.error) throw new Failed(`gh pr checks: ${r.error.message}`);
  // With --json, gh exits 0 with the checks on stdout, pending or failed ones too; with none yet, it exits 1 with empty stdout.
  let checks: Check[];
  try { checks = JSON.parse(r.stdout) as Check[]; } catch {
    if (NO_CHECKS.test(r.stderr)) return [];
    throw new Failed(`gh pr checks exited ${r.status ?? r.signal}: ${escaped(r.stderr.trim())}`);
  }
  return checks.map((c) => (ENDED.has(c.state) ? { ...c, bucket: 'fail' } : c));
}

// One line per failed or cancelled check; an Actions check gives its run id for gh run view.
function failedLines(checks: Check[]): string[] {
  return checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel').map((c) => {
    const run = /\/actions\/runs\/(\d+)/.exec(c.link)?.[1];
    return escaped(`${c.bucket}: ${c.workflow ? `${c.workflow} / ` : ''}${c.name}, ${run ? `run ${run}` : c.link || 'no link'}`);
  });
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { repo: { type: 'string', short: 'R' } } });
  const [pr = ''] = positionals;
  if (positionals.length !== 1 || !NUMBER.test(pr) || (values.repo !== undefined && !REPO.test(values.repo))) throw new Failed(USAGE);
  const gh = program('gh');
  if (!gh) throw new Failed('gh not found on PATH');
  for (let empty = 0; ; await sleep(INTERVAL)) {
    const checks = read(gh, pr, values.repo);
    if (!checks.length && ++empty >= EMPTY_READS) throw new Failed(`no checks reported on pull request ${pr}`);
    if (!checks.length || checks.some((c) => c.bucket === 'pending')) continue;
    const failed = failedLines(checks);
    for (const line of failed) console.log(line);
    return failed.length ? 1 : 0;
  }
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  main().then((code) => { process.exitCode = code; }, (error: unknown) => {
    const code = (error as { code?: unknown }).code;
    if (!(error instanceof Failed) && code !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw error;
    console.error((error as Error).message);
    process.exitCode = 2;
  });
}
