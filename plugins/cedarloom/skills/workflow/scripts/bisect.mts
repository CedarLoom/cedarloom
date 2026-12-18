// Usage: node bisect.mts --good <ref> --bad <ref>
// Run at the repository's checkout root, a clean working tree on no bisect. Finds the first commit between --good and --bad that fails
// the config's checks: the flow.points.gate.before run steps of the user, local and project config, each run as gate.mts runs it but on
// every tracked file its files pathspecs match (all without files). It reads the steps once, from the configs of the checkout as it
// starts, never from a commit it checks out, so an old commit cannot change what runs. A commit is bad when a step exits non-zero; what
// a step rewrites is thrown away before the next checkout. It first checks that --good passes and --bad fails, then runs git bisect
// hook-free, and at the end, on any outcome, resets the bisect and checks out the branch or commit it started on.
// Prints {"culprit", "good", "bad"} as JSON, each a commit id, and exits 0. Exit 1 with no gate.before run step, a working tree with
// changes, a bisect already running, --good failing or --bad passing, no single culprit or a failed git call; exit 2 on bad arguments.
// The git-bisect static script of flow templates (core/flow.mts STATIC_SCRIPTS): a workspace step.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitEnv, resolveConfig } from '../../../core/config.mts';
import { POINTS, validateBisectArgs } from '../../../core/flow.mts';
import { hookFreeGit, program } from '../../../core/git.mts';
import { help } from '../../../core/help.mts';
import { escaped } from '../../../watcher/policy.mjs';

const USAGE = 'usage: node bisect.mts --good <ref> --bad <ref>';
const STEP_MS = POINTS['gate.before'].timeout * 1000;
// More steps than any history git bisect halves needs: 2^64 commits.
const MAX_STEPS = 64;

class BadInput extends Error {}

type Step = { name: string; file: string; args: string[]; files: string[] };

// Whether every step passes on the commit checked out; what a step rewrote is reset, the working tree having been clean.
function passes(git: (...args: string[]) => string, steps: Step[]): boolean {
  try {
    for (const step of steps) {
      const files = git('ls-files', '-z', '--', ...step.files).split('\0').filter(Boolean);
      // shortcut: all of a step's files go in one call, as gate.mts passes them; split them once a repository passes the system's argument length limit.
      const r = spawnSync(step.file, [...step.args, ...files], { env: gitEnv(), stdio: 'ignore', timeout: STEP_MS, killSignal: 'SIGKILL', windowsHide: true });
      if (r.status !== 0) return false;
    }
    return true;
  } finally {
    git('reset', '-q', '--hard');
    git('clean', '-q', '-f', '-d');
  }
}

function main(argv: string[]): number {
  if (validateBisectArgs(argv) !== null) throw new BadInput(`${USAGE}: ${validateBisectArgs(argv)}`);
  const ref = (flag: string) => argv[argv.indexOf(flag) + 1] as string;
  const top = process.cwd();
  const git = hookFreeGit(top);
  const steps: Step[] = resolveConfig({ project: top }).flow.points.gate.before.map(({ run, files }) => {
    const [name = '', ...args] = run;
    const file = program(name);
    if (!file) throw new Error(`gate.before step ${name}: not found on PATH`);
    return { name, file, args, files: files ?? [] };
  });
  if (!steps.length) throw new Error('no flow.points.gate.before run step in the user, local or project config: bisect has no check to judge a commit by');
  if (git('status', '--porcelain', '-z', '--untracked-files=normal').length) throw new Error('the working tree holds changes: commit or remove them, then bisect');
  if (existsSync(join(git('rev-parse', '--absolute-git-dir').trim(), 'BISECT_START'))) throw new Error('a bisect is already running: end it with git bisect reset');
  const commit = (r: string) => git('rev-parse', '--verify', '--end-of-options', `${r}^{commit}`).trim();
  const good = commit(ref('--good')), bad = commit(ref('--bad'));
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD').trim();
  const start = branch === 'HEAD' ? commit('HEAD') : branch;
  let bisecting = false;
  try {
    git('checkout', '-q', '--detach', good);
    if (!passes(git, steps)) throw new Error(`--good ${good} fails the checks`);
    git('checkout', '-q', '--detach', bad);
    if (passes(git, steps)) throw new Error(`--bad ${bad} passes the checks`);
    bisecting = true;
    let out = git('bisect', 'start', bad, good, '--');
    for (let i = 0; i < MAX_STEPS; i++) {
      const culprit = /^([0-9a-f]{40,64}) is the first bad commit$/m.exec(out)?.[1];
      if (culprit) {
        console.log(JSON.stringify({ culprit, good, bad }));
        return 0;
      }
      if (!/^Bisecting: /m.test(out)) throw new Error(`git bisect found no single culprit: ${out.trim().split('\n')[0] ?? ''}`);
      out = git('bisect', passes(git, steps) ? 'good' : 'bad');
    }
    throw new Error(`git bisect found no culprit in ${MAX_STEPS} steps`);
  } finally {
    if (bisecting) git('bisect', 'reset', start);
    else git('checkout', '-q', start);
  }
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(escaped((e as Error).message.split('\n')[0] ?? ''));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
