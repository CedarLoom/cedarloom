import { ModeChange, type WorkMode } from '@cedarloom/core';
import type { Answers } from './fixtures.ts';

/** A watched repository as the specs' watch list holds it. */
export interface Watched {
  repo: string;
  workMode: WorkMode;
  modeFrom: 'own' | 'owner';
  wouldStart: number;
  clone: string | null;
}

/**
 * A watch list whose work modes change as `POST /api/watcher/mode` does, each change answered with the one that takes it
 * back; `sent` collects the bodies.
 */
export const watchList = (
  list: { owners: { owner: string; workMode: WorkMode }[]; repos: Watched[] },
  sent: unknown[] = [],
): Answers => ({
  'GET /api/watcher/repos': () => [200, { ...list, findings: [] }],
  'POST /api/watcher/mode': (request) => {
    const change = ModeChange.parse(request.postDataJSON());
    sent.push(request.postDataJSON());
    const owner = list.owners.find((one) => one.owner === ('owner' in change ? change.owner : ''));
    const modeOf = (name: string): WorkMode =>
      list.owners.find((one) => name.startsWith(`${one.owner}/`))?.workMode ?? 'maintain';
    const set = (repo: string, workMode: WorkMode | 'follow'): { repo: string; workMode: WorkMode | 'follow' } => {
      const entry = list.repos.find((one) => one.repo === repo);
      if (entry === undefined) throw new Error(`not watched: ${repo}`);
      const back = { repo, workMode: entry.modeFrom === 'own' ? entry.workMode : ('follow' as const) };
      entry.modeFrom = workMode === 'follow' ? 'owner' : 'own';
      entry.workMode = workMode === 'follow' ? modeOf(repo) : workMode;
      return back;
    };
    if ('repo' in change) return [200, { output: '', before: set(change.repo, change.workMode) }];
    if (owner === undefined) throw new Error(`not watched: ${change.owner}`);
    const before = { owner: change.owner, workMode: owner.workMode };
    owner.workMode = change.workMode;
    const own = (change.own ?? []).map((one) => set(one.repo, one.workMode));
    const followed = (change.follow ?? []).map((repo) => set(repo, 'follow'));
    for (const one of list.repos) {
      if (one.modeFrom === 'owner' && one.repo.startsWith(`${change.owner}/`)) one.workMode = change.workMode;
    }
    const back = [...own, ...followed];
    return [
      200,
      {
        output: '',
        before: {
          ...before,
          follow: back.filter((one) => one.workMode === 'follow').map(({ repo }) => repo),
          own: back.filter((one) => one.workMode !== 'follow'),
        },
      },
    ];
  },
});
