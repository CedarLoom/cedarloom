// Runs the macOS jobs of a CI run again that GitHub cancelled because no Mac was free within 15 minutes (macos-rerun.yml).
// Usage: node .github/scripts/macos-rerun.mjs   (GH_TOKEN, REPO, RUN_ID, ATTEMPT, HEAD_SHA, HEAD_BRANCH)
import { spawnSync } from 'node:child_process';
import { isMain } from './main.mjs';

/** Whether a run failed for lack of a Mac alone: the jobs that did not pass are macOS jobs that never got a runner, and `check`. */
export function lacksMac(jobs) {
  const open = jobs.filter((j) => j.name !== 'check' && !['success', 'skipped'].includes(j.conclusion));
  return open.length > 0 && open.every((j) => j.name.startsWith('plugin-tests-macos (') && j.conclusion === 'cancelled' && j.steps.length === 0);
}

/** Whether an open pull request that is ready still has this commit as its head. */
export const stillReady = (pulls, sha) => pulls.some((p) => !p.draft && p.head.sha === sha);

function gh(...args) {
  const r = spawnSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`gh api ${args.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout;
}

if (isMain(import.meta.url)) {
  const { REPO, RUN_ID, ATTEMPT, HEAD_SHA, HEAD_BRANCH } = process.env;
  const { jobs } = JSON.parse(gh(`repos/${REPO}/actions/runs/${RUN_ID}/attempts/${ATTEMPT}/jobs?per_page=100`));
  const pulls = () => JSON.parse(gh('--method', 'GET', `repos/${REPO}/pulls`, '-f', 'state=open', '-f', `head=${REPO.split('/')[0]}:${HEAD_BRANCH}`));
  // An older commit's run would cancel the newer one in ci.yml's concurrency group.
  if (!lacksMac(jobs) || !stillReady(pulls(), HEAD_SHA)) console.log('Nothing to run again.');
  else {
    gh('--method', 'POST', `repos/${REPO}/actions/runs/${RUN_ID}/rerun-failed-jobs`);
    console.log(`Run ${RUN_ID}: its macOS jobs run again after attempt ${ATTEMPT}.`);
  }
}
