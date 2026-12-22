// Providers: the repository and issue providers of a repository (providers), and the extensions a project config requests (extensions).
import { HOSTED, type Hosted, ID, names, parseUrl, refusal, REPO_NAME, status, TRACKER_KEY } from '@cedarloom/contracts/names';
import { sameRepo } from '@cedarloom/shared/repository';
import { type Effect, entries, fields, isObject, keyed, type Layers, once, pattern, REPOSITORY, type Schema, setsField, shown, unknownKeys, valueAt } from './values.mts';

// The entry of an outside tracker's key in providers.issueMap (TRACKER_KEY): the issue provider that serves it and the watched repository
// its issues build in.
export type TrackerEntry = { issues: string; repo: string };
export type ProviderSettings = {
  // The repository and issue providers of the repository (packages/contracts/src/names.mts), each from the last layer that sets it, else github.
  providers: Record<Hosted, string>;
  // providers.issueMap: each key of an outside tracker with its issue provider (packages/contracts/src/names.mts) and the watched repository its
  // issues build in, as the last layer that sets a key gives the map; none by default.
  issueMap: Record<string, TrackerEntry>;
  // The capabilities whose provider is experimental, untested against a live account.
  experimental: Hosted[];
  // The project config's requested extensions (catalog ids or git URLs); CedarLoom only reports missing or unapproved ones and never installs them.
  extensions: string[];
};
export const PROVIDER_SOURCES = ['providers.repository', 'providers.issues', 'providers.issueMap'];
export const PROVIDER_EFFECTS: Record<string, Effect[]> = { providers: ['security', 'merging'], extensions: ['security'] };

export function providerErrors(providers: unknown, prefix: string, ignored?: string[]): string[] {
  if (providers === undefined) return [];
  const found: string[] = [];
  const bad = unknownKeys(providers, `${prefix}providers`, [...HOSTED, 'issueMap'], ignored);
  if (bad.length || !isObject(providers)) found.push(...bad);
  else {
    for (const c of HOSTED) if (providers[c] !== undefined) { const why = refusal(c, providers[c]); if (why) found.push(`${prefix}providers.${why}`); }
    const map = providers['issueMap'];
    const tracker = (key: string, entry: unknown) => isObject(entry) && !unknownKeys(entry, `${prefix}providers.issueMap.${shown(key)}`, ['issues', 'repo'], ignored).length && refusal('issues', entry['issues']) === null && typeof entry['repo'] === 'string' && REPO_NAME.test(entry['repo']);
    if (map !== undefined && !(isObject(map) && entries(map).every(([key, entry]) => TRACKER_KEY.test(key) && tracker(key, entry)) && once(entries(map).map(([, entry]) => (entry as TrackerEntry).repo)) && !entries(map).some(([key]) => entries(map).some(([, entry]) => sameRepo((entry as TrackerEntry).repo, key))))) {
      found.push(`${prefix}providers.issueMap: must map tracker keys (a team or project key, as ENG, or a tracker path, as owner/repo) to { "issues": <issue provider>, "repo": <owner/repo> }, each repository once and never as a key; issues: one of ${names('issues').join(', ')}`);
    }
  }
  return found;
}

// The errors of project extensions: a list of unique catalog ids or git URLs. Never installs or fetches anything.
export function extensionsErrors(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return ['extensions: must be a list of extension catalog ids or git URLs'];
  const errors: string[] = [];
  const seen = new Set<string>();
  value.forEach((entry, i) => {
    const at = `extensions[${i}]`;
    if (typeof entry !== 'string' || !entry.length || entry.length > 1000) {
      errors.push(`${at}: must be an extension catalog id or git URL`);
      return;
    }
    if (!ID.test(entry) && parseUrl(entry) === null) {
      errors.push(`${at}: must be an extension catalog id or git URL`);
      return;
    }
    const norm = (() => {
      const s = entry.trim().replace(/\/+$/, '').replace(/\.git$/, '');
      const scheme = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/]*)(.*)$/.exec(s);
      if (scheme) return `${scheme[1]!.toLowerCase()}${scheme[2]!.toLowerCase()}${scheme[3]!}`;
      const scp = /^([^/:@]+@[^/:]+):(.*)$/.exec(s);
      if (scp) return `${scp[1]!.toLowerCase()}:${scp[2]!}`;
      return s;
    })();
    if (seen.has(norm)) errors.push(`${at}: duplicate extension request ${shown(entry)}`);
    else seen.add(norm);
  });
  return errors;
}

export function resolveProviderSettings({ found, repoFile }: Layers): ProviderSettings {
  const providers = Object.fromEntries(HOSTED.map((c) => [c, (found.findLast(({ settings }) => isObject(settings['providers']) && settings['providers'][c] !== undefined)?.settings['providers'] as Record<Hosted, string> | undefined)?.[c] ?? 'github'])) as Record<Hosted, string>;
  return {
    providers,
    issueMap: Object.fromEntries(entries((found.findLast(({ settings }) => setsField(valueAt(settings, ['providers', 'issueMap'])))?.settings['providers'] as { issueMap: Record<string, TrackerEntry> } | undefined)?.issueMap ?? {}).map(([key, entry]) => [key, { issues: (entry as TrackerEntry).issues, repo: (entry as TrackerEntry).repo }])) as Record<string, TrackerEntry>,
    experimental: HOSTED.filter((c) => status(c, providers[c]).experimental),
    extensions: (repoFile?.settings['extensions'] as string[] | undefined) ?? [],
  };
}

export const providerForms = (d: ProviderSettings): Record<string, Schema> => ({
  providers: fields({
    ...Object.fromEntries(HOSTED.map((c) => [c, { enum: [...names(c)], default: d.providers[c], description: `The ${c} provider.` }])),
    issueMap: keyed(TRACKER_KEY, { ...fields({ issues: { enum: [...names('issues')], description: 'The issue provider that serves the tracker.' }, repo: pattern(REPOSITORY, 'The watched repository its issues build in, as owner/repo.') }, 'An outside tracker.'), required: ['issues', 'repo'] }, 'Each key of an outside tracker (a team or project key, as ENG, or a tracker path) with its issue provider and the watched repository its issues build in, each repository once.'),
  }, 'The repository and issue providers of the repository; the watcher starts no worker on one the guard does not cover.'),
});
