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
  const repos = [...new Map([...polled, ...namedRepos(cfg)].map((repo) => [repo.toLowerCase(), repo])).values()].sort((a, b) => a.localeCompare(b));
  takeStored(true);
  const files = new Map(repos.map((repo) => {
    const kept = storedAnswer('repository', 'defaultBranch', repo, [repo, ['cedarloom.json']])?.value as { files: (string | null | false)[] } | null | undefined;
    return [repo, kept?.files[0] || null] as const;
  }));
  const places: PlanPlace[] = [];
  for (const [repo, config] of await configsOf(files)) {
    if (config instanceof Error) warn(`approve plans: ${config.message}`);
    else if (config.autonomy.approvePlans !== 'never') places.push({ repo, from: config.autonomy.approvePlans });
  }
  return places;
}
