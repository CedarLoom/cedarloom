// Runs the macOS jobs of a CI run again that GitHub cancelled because no Mac was free within 15 minutes (macos-rerun.yml).
// Usage: node .github/scripts/macos-rerun.mjs   (GH_TOKEN, REPO, RUN_ID, ATTEMPT, HEAD_SHA, HEAD_BRANCH)
import { spawnSync } from 'node:child_process';
import { isMain } from './main.mjs';

/** Whether a run failed for lack of a Mac alone: the jobs that did not pass are macOS jobs that never got a runner, and `check`. */
export function lacksMac(jobs) {
  // base-change.yml calls ci.yml in its job `ci`, whose name goes before those of the jobs.
  const open = jobs.map((j) => ({ ...j, name: j.name.replace(/^ci \/ /, '') })).filter((j) => j.name !== 'check' && !['success', 'skipped'].includes(j.conclusion));
  return open.length > 0 && open.every((j) => j.name.startsWith('plugin-tests-macos (') && j.conclusion === 'cancelled' && j.steps.length === 0);
}

/** Whether the run still decides an open pull request that is ready: its commit is the head, and no newer run or attempt started. */
export function stillDecides({ id, attempt, sha }, pulls, runs) {
  // runs: the branch's, newest first. One that is skipped as a whole, as a change of title or text starts it, decides nothing.
  const newest = runs.find((r) => r.conclusion !== 'skipped');
  return pulls.some((p) => !p.draft && p.head.sha === sha) && newest?.id === id && newest.run_attempt === attempt;
}

function gh(...args) {
  const r = spawnSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`gh api ${args.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout;
}

if (isMain(import.meta.url)) {
  const { REPO, RUN_ID, ATTEMPT, HEAD_SHA, HEAD_BRANCH } = process.env;
  const { jobs } = JSON.parse(gh(`repos/${REPO}/actions/runs/${RUN_ID}/attempts/${ATTEMPT}/jobs?per_page=100`));
  const pulls = JSON.parse(gh('--method', 'GET', `repos/${REPO}/pulls`, '-f', 'state=open', '-f', `head=${REPO.split('/')[0]}:${HEAD_BRANCH}`));
  // The runs of ci.yml and base-change.yml, the two workflows a pull request starts.
  const { workflow_runs: runs } = JSON.parse(gh('--method', 'GET', `repos/${REPO}/actions/runs`, '-f', 'event=pull_request', '-f', `branch=${HEAD_BRANCH}`, '-f', 'per_page=100'));
  // An older run, run again, would cancel the newer one in ci.yml's concurrency group.
  if (!lacksMac(jobs) || !stillDecides({ id: Number(RUN_ID), attempt: Number(ATTEMPT), sha: HEAD_SHA }, pulls, runs)) console.log('Nothing to run again.');
  else {
    gh('--method', 'POST', `repos/${REPO}/actions/runs/${RUN_ID}/rerun-failed-jobs`);
    console.log(`Run ${RUN_ID}: its macOS jobs run again after attempt ${ATTEMPT}.`);
  }
}
