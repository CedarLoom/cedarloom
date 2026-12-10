// The pipeline's worktree step: `node worktree.mts <job folder>` gives the job a worktree of its clone at <job folder>/worktree,
// on the branch of issue.json (docs/pipeline.md). A worktree there on that branch stays as it is.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hookFreeGit } from '../watcher/delete-branch.mjs';
import { BRANCH, escaped } from '../watcher/policy.mjs';
import { jobFile, readJob } from './job.mts';
import { retried } from './network.mts';
import type { Outcome } from './outcome.mts';

async function step(folder: string): Promise<Outcome> {
  const { clone } = readJob(folder);
  const { branch, base } = JSON.parse(readFileSync(jobFile(folder, 'issue.json'), 'utf8')) as { branch?: unknown; base?: unknown };
  if (typeof branch !== 'string' || !BRANCH.test(branch) || typeof base !== 'string' || !BRANCH.test(base)) throw new Error('issue.json names no plain branch and base');
  const path = join(folder, 'worktree');
  const git = hookFreeGit(clone);
  let found;
  try {
    found = lstatSync(path);
  } catch (e) {
    if ((e as { code?: string }).code !== 'ENOENT') throw e;
    return add(git, path, branch, base);
  }
  // A link, or a folder that is not this clone's worktree on the branch, is a state code does not repair.
  if (!found.isDirectory()) return { kind: 'needs-owner', reason: `${path} is no worktree of ${clone}` };
  const [top, common, head] = hookFreeGit(path)('rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', '--symbolic-full-name', 'HEAD').trim().split('\n');
  const own = git('rev-parse', '--path-format=absolute', '--git-common-dir').trim();
  if (top !== join(realpathSync(folder), 'worktree') || common !== own) return { kind: 'needs-owner', reason: `${path} is no worktree of ${clone}` };
  if (head !== `refs/heads/${branch}`) return { kind: 'needs-owner', reason: `the worktree is on ${escaped(head ?? '')}, not on refs/heads/${branch}` };
  return { kind: 'done' };
}

// From the local branch when the clone has it, else from the remote branch, else from the default branch.
async function add(git: (...args: string[]) => string, path: string, branch: string, base: string): Promise<Outcome> {
  const ref = `refs/heads/${branch}`;
  if (git('for-each-ref', '--format=%(refname)', ref).split('\n').includes(ref)) {
    git('worktree', 'add', '--quiet', path, branch);
    return { kind: 'done' };
  }
  const remote = (await retried(() => git('ls-remote', '--heads', 'origin', ref))).split('\n').some((line) => line.split('\t')[1] === ref);
  const from = remote ? branch : base;
  await retried(() => git('fetch', '--quiet', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`));
  git('worktree', 'add', '--quiet', '--no-track', '-b', branch, path, `refs/remotes/origin/${from}`);
  return { kind: 'done' };
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    const [folder, ...rest] = process.argv.slice(2);
    if (folder === undefined || rest.length) throw new Error('usage: node worktree.mts <job folder>');
    console.log(JSON.stringify(await step(resolve(folder))));
  } catch (e) {
    console.error(String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n').map((line) => escaped(line)).join('\n'));
    process.exitCode = 1;
  }
}
