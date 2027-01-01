// Providers: the repository and issue providers of a repository (providers), and the extensions a project config requests (extensions).
import { BUILT_IN_EXTENSIONS, isBuiltIn } from '@cedarloom/contracts/built-in';
import { FULL_SHA } from '@cedarloom/contracts/manifest';
import { HOSTED, type Hosted, names, parseUrl, sourceKey, status, TRACKER_KEY } from '@cedarloom/contracts/names';
import { sameRepo } from '@cedarloom/shared/repository';
import { type Effect, entries, fields, keyed, type Layers, named, once, pattern, REPOSITORY, ruled, type Schema, setsField, shown, unknownKeys, valueAt } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The entry of an outside tracker's key in providers.issueMap (TRACKER_KEY): the issue provider that serves it and the watched repository
// its issues build in.
export type TrackerEntry = { issues: string; repo: string };
export type ProviderSettings = {
  // The repository and issue providers of the repository (packages/contracts/src/names.mts), each from the last layer that sets it, else github.
  providers: Record<Hosted, string>;
  // providers.issueMap: each key of an outside tracker with its issue provider (packages/contracts/src/names.mts) and the watched repository its
  // issues build in, as the last layer that sets a key gives the map; none by default.
  issueMap: Record<string, TrackerEntry>;
  // The capabilities whose provider is experimental (packages/contracts/src/names.mts ProviderStatus).
  experimental: Hosted[];
  // The project config's requested extensions; CedarLoom only reports the ones off, missing, not approved or at another commit.
  extensions: ExtensionRequest[];
};
export const PROVIDER_SOURCES = ['providers.repository', 'providers.issues', 'providers.issueMap'];
export const PROVIDER_EFFECTS: Record<string, Effect[]> = { providers: ['security', 'merging'], extensions: ['security'] };

const ISSUE_MAP = `must map tracker keys (a team or project key, as ENG, or a tracker path, as owner/repo) to { "issues": <issue provider>, "repo": <owner/repo> }, each repository once and never as a key; issues: one of ${names('issues').join(', ')}`;
// What the form cannot state of providers.issueMap: a repository twice, ignoring case, or one that is a key too.
export function issueMapErrors(providers: unknown, prefix: string): string[] {
  const map = isObject(providers) && isObject(providers['issueMap']) ? entries(providers['issueMap']) : [];
  const repos = map.flatMap(([, entry]) => (isObject(entry) && typeof entry['repo'] === 'string' ? [entry['repo']] : []));
  return once(repos) && !map.some(([key]) => repos.some((repo) => sameRepo(repo, key))) ? [] : [`${prefix}providers.issueMap: ${ISSUE_MAP}`];
}

// An extension the project config asks for: the id of one that ships with CedarLoom, or an outside one's git URL and full commit id.
export type ExtensionRequest = string | { source: string; commit: string };
const outsideEntry = (source: string) => `{ "source": ${JSON.stringify(source)}, "commit": "<full commit id>" }`;
const ENTRY = `${BUILT_IN_EXTENSIONS.join(', ')} or ${outsideEntry('<git url>')}`;
const isSource = (value: unknown): value is string => typeof value === 'string' && value.length <= 1000 && parseUrl(value) !== null;
// The errors of project extensions, each asked for once. Never installs or fetches anything.
export function extensionsErrors(value: unknown, ignored: string[]): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return [`extensions: must be a list, each ${ENTRY}`];
  const seen = new Set<string>();
  return value.flatMap((entry: unknown, i) => {
    const at = `extensions[${i}]`;
    if (isSource(entry)) return [`${at}: a git URL alone names no version, write ${outsideEntry(entry)}`];
    if (!isObject(entry) && !(typeof entry === 'string' && isBuiltIn(entry))) return [`${at}: must be ${ENTRY}`];
    const errors: string[] = [];
    let name = String(entry);
    if (isObject(entry)) {
      const { source, commit } = entry;
      errors.push(...unknownKeys(entry, at, ['source', 'commit'], ignored));
      if (typeof commit !== 'string' || !FULL_SHA.test(commit)) errors.push(`${at}.commit: must be a full commit id, 40 or 64 lowercase hex characters`);
      if (!isSource(source)) return [`${at}.source: must be a git URL`, ...errors];
      name = source;
    }
    const key = sourceKey(name);
    if (seen.has(key)) errors.push(`${at}: duplicate extension request ${shown(name)}`);
    seen.add(key);
    return errors;
  });
}

export function resolveProviderSettings({ found, repoFile }: Layers): ProviderSettings {
  const providers = Object.fromEntries(HOSTED.map((c) => [c, (found.findLast(({ settings }) => isObject(settings['providers']) && settings['providers'][c] !== undefined)?.settings['providers'] as Record<Hosted, string> | undefined)?.[c] ?? 'github'])) as Record<Hosted, string>;
  return {
    providers,
    issueMap: Object.fromEntries(entries((found.findLast(({ settings }) => setsField(valueAt(settings, ['providers', 'issueMap'])))?.settings['providers'] as { issueMap: Record<string, TrackerEntry> } | undefined)?.issueMap ?? {}).map(([key, entry]) => [key, { issues: (entry as TrackerEntry).issues, repo: (entry as TrackerEntry).repo }])) as Record<string, TrackerEntry>,
    experimental: HOSTED.filter((c) => status(c, providers[c]).experimental),
    extensions: ((repoFile?.settings['extensions'] as ExtensionRequest[] | undefined) ?? []).map((e) => (typeof e === 'string' ? e : { source: e.source, commit: e.commit })),
  };
}

const HOST_TITLES: Record<Hosted, string> = { repository: 'Code host', issues: 'Issue tracker' };
export const providerForms = (d: ProviderSettings): Record<string, Schema> => ({
  providers: named('Code and issue hosts', fields({
    ...Object.fromEntries(HOSTED.map((c) => [c, named(HOST_TITLES[c], { enum: [...names(c)], default: d.providers[c], description: `The ${c} provider.` })])),
    issueMap: named('Outside issue trackers', ruled(ISSUE_MAP, keyed(TRACKER_KEY, { ...fields({ issues: named('Tracker service', { enum: [...names('issues')], description: 'The issue provider that serves the tracker.' }), repo: named('Repository that builds them', pattern(REPOSITORY, 'The watched repository its issues build in, as owner/repo.')) }, 'An outside tracker.'), required: ['issues', 'repo'] }, 'Each key of an outside tracker (a team or project key, as ENG, or a tracker path) with its issue provider and the watched repository its issues build in, each repository once.'))),
  }, 'The repository and issue providers of the repository; the watcher starts no worker on one the guard does not cover.')),
});
