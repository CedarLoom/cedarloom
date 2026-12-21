// The cedarloom command's batches (docs/watcher/batch.md): the batches the watcher's last read of each repository planned (batches.json),
// and the groups the owner started by hand (batch-hand.json), which the watcher builds as one batch each, with the issues of a group that are ready.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Planned } from './batch.mts';
import { DIR, edited, readJson, repoConfig, writeJson } from './common.mts';
import { entryOf, refOf } from './queue.mts';

const PLANNED = join(DIR, 'batches.json');
const HAND = join(DIR, 'batch-hand.json');
export const BATCH_USAGE = 'batch [list] | batch start <owner/repo#n> <owner/repo#n>... | batch drop <owner/repo#n>';

// What a repository's last read planned, by repository in lower case.
type Plans = Record<string, { repo: string; read: string; batches: Planned[] }>;

// The issues of repo that the owner grouped by hand, one group per list, as numbers.
export const handGroups = (repo: string): number[][] => readJson<string[][]>(HAND, []).flatMap((group) => {
  const entries = group.map(entryOf);
  return entries.every((e) => e !== null && !e.key && e.tracker.toLowerCase() === repo.toLowerCase()) ? [entries.map((e) => e!.n)] : [];
});

// Takes each issue of repo in numbers, which a run claimed, out of the groups started by hand; a group with fewer than two issues left ends.
export function settleHand(repo: string, numbers: number[]) {
  edited(HAND, () => {
    const groups = readJson<string[][]>(HAND, []);
    const taken = new Set(numbers.map((n) => refOf(repo, n, false).toLowerCase()));
    const kept = groups.flatMap((g) => { const rest = g.filter((r) => !taken.has(r.toLowerCase())); return rest.length === g.length ? [g] : rest.length > 1 ? [rest] : []; });
    if (JSON.stringify(kept) !== JSON.stringify(groups)) writeJson(HAND, kept);
  });
}

// Records what the last read of repo planned, as its watcher read it; a repository with no batch drops its entry; a read that plans what the last did writes nothing.
export function recordPlan(repo: string, batches: Planned[]) {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  edited(PLANNED, () => {
    const plans = readJson<Plans>(PLANNED, {}), at = repo.toLowerCase();
    // Written only where the plan changed, not on each poll.
    if (JSON.stringify(plans[at]?.batches ?? []) === JSON.stringify(batches)) return;
    if (batches.length) plans[at] = { repo, read: new Date().toISOString(), batches };
    else delete plans[at];
    writeJson(PLANNED, plans);
  });
}

// `batch [list]`: the planned batches and the groups started by hand; `batch start <issue>...`: group two or more issues of one repository
// for the watcher to build as one batch, refused where flow.batch is off there; `batch drop <issue>`: end the group holding the issue.
export function batchCommand(rest: string[]) {
  const [verb = 'list', ...issues] = rest;
  if (verb === 'list' && !issues.length) return { planned: Object.values(readJson<Plans>(PLANNED, {})), hand: readJson<string[][]>(HAND, []) };
  const entries = issues.map(entryOf);
  if (!['start', 'drop'].includes(verb) || entries.some((e) => e === null || e.key) || (verb === 'start' ? entries.length < 2 : entries.length !== 1)) throw new Error(`usage: cedarloom.mts ${BATCH_USAGE}`);
  const refs = entries.map((e) => refOf(e!.tracker, e!.n, false));
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  return edited(HAND, () => {
    const groups = readJson<string[][]>(HAND, []);
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    if (verb === 'drop') {
      const kept = groups.filter((g) => !g.some((r) => same(r, refs[0]!)));
      if (kept.length === groups.length) throw new Error(`${refs[0]} is in no group started by hand`);
      writeJson(HAND, kept);
      return { hand: kept };
    }
    const repo = entries[0]!.tracker;
    if (entries.some((e) => !same(e!.tracker, repo))) throw new Error('a batch holds issues of one repository');
    if (new Set(refs.map((r) => r.toLowerCase())).size !== refs.length) throw new Error('a batch names each issue once');
    const known = refs.find((r) => groups.some((g) => g.some((o) => same(o, r))));
    if (known) throw new Error(`${known} is in a group started by hand already: cedarloom batch drop ${known}`);
    const read = repoConfig(repo);
    if (!read) throw new Error(`${repo}: its default branch was not read`);
    if (!read.cfg.flow.batch.enabled) throw new Error(`${repo}: flow.batch.enabled is off; set it in the user or local config`);
    writeJson(HAND, [...groups, refs]);
    return { hand: [...groups, refs] };
  });
}
