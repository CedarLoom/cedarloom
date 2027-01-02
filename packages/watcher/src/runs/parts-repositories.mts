// Whether a run may file the parts of an idea in the repositories the idea's Repositories line names, asked before anything is written.
import { RATE_LIMIT } from '@cedarloom/config/policy';
import { REPO_NAME, type Visibility } from '@cedarloom/contracts/names';
import { repositories } from '@cedarloom/shared/issue-text';
import { writers } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';
import { refineAdded } from '../approve-plans.mts';
import { labelsOf, loader, namesOf, repositoryOf, unlistedOwners, watched } from '../common.mts';
import { labelerOf } from '../select/issue-reads.mts';

// Whether a host refused a call in a way each try meets again, as for a missing right, a missing item or a missing feature.
export const refusedForGood = (e: unknown): boolean => {
  const why = `${(e as Error).message} ${String((e as { stderr?: unknown }).stderr ?? '')}`;
  return /HTTP (?:403|404|422)\b/.test(why) && !RATE_LIMIT.test(why);
};

// Why the parts of issue n of home are not filed, or null where they may be: each repository its text (body) names has to be watched, all
// have to be on one host, where whoever added the refine label, a person and not the watcher itself, can write to each, and all as visible as home; the repositories the draft
// files parts in (wanted) have to be among them. Throws where a read fails.
export function repositoriesRefused(home: string, n: number, body: string, wanted: string[]): string | null {
  const named = repositories(body), stray = wanted.find((r) => ![home, ...(named ?? [])].some((name) => sameRepo(name, r)));
  const unnamed = stray === undefined ? null : `the draft has a part for ${stray}, which no line Repositories of the ticket names`;
  if (named === null) return unnamed;
  const bad = named.filter((r) => !REPO_NAME.test(r));
  if (!named.length || bad.length) return `the line Repositories ${bad.length ? `holds ${bad.join(', ')}` : 'is empty'}: write each repository as owner/repo, separated by commas`;
  const cfg = loader(), memory = { seen: new Map(), discovered: new Map() };
  const on = new Set(watched(cfg, memory).map(([r]) => r.toLowerCase()));
  const off = named.filter((r) => !on.has(r.toLowerCase())), unlisted = unlistedOwners(cfg, memory);
  if (off.some((r) => unlisted.has(r.split('/')[0]!.toLowerCase()))) throw new Error(`the repositories of ${[...unlisted].join(', ')} were not listed, so whether ${off.join(', ')} is watched is unknown`);
  if (off.length) return `not watched by CedarLoom: ${off.join(', ')}`;
  const all = [...new Map([home, ...named].map((r) => [r.toLowerCase(), r])).values()];
  // A login names one person on one host only, and an issue is as visible as its repository only where it is on the same host.
  if (new Set(all.flatMap((r) => Object.values(namesOf(r)))).size > 1) return `the code and the tickets of ${all.join(', ')} are not all on one host`;
  const { refine } = labelsOf(home);
  // The watcher's own label (approve-plans.mts) says nothing of the access of whoever wrote the line.
  if (all.length > 1 && refineAdded(home, n)) return `CedarLoom added the label ${refine} itself, which files no part in another repository: someone with write access to ${all.join(', ')} has to add it`;
  const by = labelerOf(home, refine, { labelers: new Map() })(n, '');
  const closed: string[] = [], seen: [string, Visibility][] = [];
  for (const r of all) try {
    const host = repositoryOf(r);
    if (!writers((login) => host.permission(r, login))(by ?? undefined)) closed.push(r);
    seen.push([r, host.visibility(r)]);
  } catch (e) {
    if (!refusedForGood(e)) throw e;
    return `the watcher's account may not read who has access to ${r}`;
  }
  if (closed.length) return `${by ?? 'an unknown account'} added the label ${refine} and has no write access to ${closed.join(', ')}`;
  if (new Set(seen.map(([, v]) => v)).size > 1) return `the repositories are not all public or all private: ${seen.map(([r, v]) => `${r} is ${v}`).join(', ')}`;
  return unnamed;
}
