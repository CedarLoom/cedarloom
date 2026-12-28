// The Done when rows of a pull request the watcher opened, held against its ticket, its head's checks and its head's files.
import { checkStates } from '@cedarloom/config/merge';
import { missingItems, proofs } from '@cedarloom/shared/issue-text';
import { headChecks, repositoryOf } from '../common.mts';
import type { flowRunsOf } from '../records/flow-runs.mts';
import type { Pr } from '../records/pull-request.mts';
import { bodyOf, builtPull, checkBodyOf } from '../runs/facts.mts';
import { NextPoll } from './land.mts';

// A test's name and a file's text as they compare: a name in the code may escape its quotes.
const plain = (text: string) => text.replace(/\\/g, '').replace(/\s+/g, ' ');
// What of body, the text of pr, does not fit, each row or item with the reason: an item of the ticket without a row, a CI check a met row
// names that did not pass on the head (green but skipped is no proof), a test or file it names that the head does not have. None where no
// flow run of runs built pr. The ticket is the text the run recorded and its pull request's text was checked with, not the issue's now.
export function misfits(repo: string, pr: Pr, body: string, runs: ReturnType<typeof flowRunsOf>): { row: string; why: string }[] {
  const built = runs.filter(builtPull);
  if (!built.length) return [];
  const run = built.findLast((r) => r.issue !== null);
  const missing = run ? missingItems(checkBodyOf(run, bodyOf(run)), body) : [];
  let read: ReturnType<typeof checkStates> | undefined;
  const checks = () => (read ??= checkStates(headChecks(repo, pr.headRefOid, repositoryOf(repo).commitChecks(repo, pr.headRefOid))));
  const checkFault = ({ name, sure }: { name: string; sure: boolean }): string[] => {
    // A row names a job, its checks are one per matrix entry (`name (1)`) or stand under the job that calls it (`caller / name`).
    const of = name.toLowerCase(), found = checks().filter((c) => { const n = c.name.toLowerCase(); return n === of || n.startsWith(`${of} (`) || n.startsWith(`${of} / `) || n.endsWith(` / ${of}`); });
    if (!found.length) return sure ? [`no check ${name} on this head`] : [];
    if (found.some((c) => c.state === 'pending')) throw new NextPoll(`not merged: the check ${name}, which a Done when row names, runs again`);
    return found.filter((c) => c.conclusion !== 'SUCCESS' && !found.some((o) => o.name === c.name && o.conclusion === 'SUCCESS')).slice(0, 1).map((c) => `the check ${c.name} is ${c.conclusion.toLowerCase()} on this head, not passed`);
  };
  // The files of the head by a path, which a row may give from a folder below the root.
  const known = new Map<string, [string, string][]>();
  const filesAt = (path: string) => {
    let files = known.get(path);
    if (!files) known.set(path, files = repositoryOf(repo).treeBlobs(repo, pr.headRefOid, path.slice(path.lastIndexOf('/') + 1)).blobs.filter(([p]) => p === path || p.endsWith(`/${path}`)));
    return files;
  };
  const texts = new Map<string, string>();
  const textOf = (sha: string) => { if (!texts.has(sha)) texts.set(sha, plain(repositoryOf(repo).blobText(repo, sha))); return texts.get(sha)!; };
  const testFault = (test: string, files: string[]): string[] => {
    if (!files.length) return [`no file named for the test ${test}`];
    // A name may be cut with an ellipsis, or stand behind its suite's.
    const parts = plain(test).split(/ ?(?:…|\.\.\.| > | › ) ?/).filter(Boolean);
    return files.flatMap(filesAt).some(([, sha]) => parts.every((part) => textOf(sha).includes(part))) ? [] : [`no test ${test} in ${files.join(', ')}`];
  };
  return [
    ...missing.map((row) => ({ row, why: 'an item of the ticket without a row' })),
    ...proofs(body).flatMap(({ row, checks: named, tests, files }) => {
      const gone = files.filter((file) => !filesAt(file).length);
      const why = [...named.flatMap(checkFault), ...gone.map((file) => `no file ${file} on this head`), ...(gone.length ? [] : tests.flatMap((test) => testFault(test, files)))];
      return why.length ? [{ row, why: [...new Set(why)].join('; ') }] : [];
    }),
  ];
}
