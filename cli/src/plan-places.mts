// The watched repositories that ask for the owner's yes to a ticket's text before its build (autonomy.approvePlans), for status.
import { isLeftAlone } from '@cedarloom/shared/order';
import { configsOf, resolved } from './plugin.mts';
import { readPolledPulls } from './polled-pulls.mts';
import { namedRepos } from './repositories.mts';
import { storedAnswer, takeStored } from './stored.mts';
import { same, warn } from './values.mts';

export type PlanPlace = { repo: string; from: string };

// No host call: the repositories the config names and the watcher last polled, each with the cedarloom.json the watcher last read.
// shortcut: without a read of the last hour, only the user config counts; keep the class in pulls.json if that misleads.
export async function planPlaces(): Promise<PlanPlace[]> {
  const cfg = resolved();
  const polled = (readPolledPulls()?.known ?? []).filter((repo) => Object.keys(cfg.owners).some((o) => same(o, repo.split('/')[0] ?? '')) && !isLeftAlone(cfg, repo));
  // The watcher's spelling wins, as its stored answers are kept under it.
  const repos = [...new Map([...namedRepos(cfg), ...polled].map((repo) => [repo.toLowerCase(), repo])).values()].sort((a, b) => a.localeCompare(b));
  takeStored(true);
  const files = new Map(repos.flatMap((repo) => {
    const kept = storedAnswer('repository', 'defaultBranch', repo, [repo, ['cedarloom.json']])?.value as { files: (string | null | false)[] } | null | undefined;
    const file = kept?.files[0] ?? null;
    if (file !== false) return [[repo, file] as const];
    warn(`approve plans: ${repo}: cedarloom.json not read: no text file, or one the host cuts`);
    return [];
  }));
  const places: PlanPlace[] = [];
  for (const [repo, config] of await configsOf(files)) {
    if (config instanceof Error) warn(`approve plans: ${config.message}`);
    else if (config.autonomy.approvePlans !== 'never') places.push({ repo, from: config.autonomy.approvePlans });
  }
  return places;
}
