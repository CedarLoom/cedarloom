// Release pull requests: which provider made one, whether autonomy.actions.release passes it, and when it is the owner's step.
import { type ActionScope, inScope, type Thing } from '@cedarloom/config/config';
import { checkStates } from '@cedarloom/config/merge';
import type { LabelHistory } from '@cedarloom/contracts/tracker';
import type { Pr } from '../records/pull-request.mts';

// The release providers: a release pull request is the owner's to merge unless autonomy.actions.release passes it (merge.mts keeps the owner's
// rule). branch: the head branch of its pull requests; config: the files that show a repository uses the provider (a provider counts
// only where its default branch holds one); versions: the files of its pull requests that an owner-only path holds, which a pull
// request that autonomy.actions.release passes lands.
export const RELEASE_PROVIDERS = [
  { name: 'release-please', branch: /^release-please--/, config: ['release-please-config.json', '.release-please-manifest.json'], versions: ['.release-please-manifest.json'] },
  { name: 'changesets', branch: /^changeset-release\//, config: ['.changeset/config.json'], versions: [] },
] as const;
type ReleaseProvider = (typeof RELEASE_PROVIDERS)[number];
// The provider of a release pull request by its head branch, whether or not the repository has the provider's config: a head of a
// provider's branch is held for the owner as the branch always was, and a fork's is no release. Null for any other pull request.
export const releaseOf = (pr: Pick<Pr, 'headRefName' | 'isCrossRepository'>): ReleaseProvider | null => (pr.isCrossRepository ? null : RELEASE_PROVIDERS.find((p) => p.branch.test(pr.headRefName)) ?? null);
// What a pull request is to autonomy.actions.release: no release (null), one the owner merges, or one the row passes and its lists let through,
// which only a provider the default branch has the config of (repoConfig) can be.
export type Release = { provider: ReleaseProvider; passes: boolean } | null;
// The thing the lists of autonomy.actions.release match a release pull request by.
export const releaseThing = (pr: Pick<Pr, 'headRefName' | 'title' | 'labels'>, provider: ReleaseProvider): Thing => ({ provider: provider.name, branch: pr.headRefName, label: pr.labels.map((l) => l.name), title: pr.title });
// The labels of a pull request that a login trusted added last and left unchanged since (a rename to the name would change it; a
// provider that cannot date a label's change gives none), by its label history; none where the history is unread (null).
export const labelsAddedBy = (history: LabelHistory | null, trusted: (login: string) => boolean): { name: string }[] =>
  history === null ? [] : history.labels.filter((name) => {
    const last = history.added.filter((e) => e.label.toLowerCase() === name.toLowerCase()).at(-1);
    return last !== undefined && Date.parse(last.labelUpdatedAt) <= Date.parse(last.at) && last.actor !== null && trusted(last.actor);
  }).map((name) => ({ name }));
// Whether autonomy.actions.release passes pr, a release pull request of provider: the row is at full, the default branch holds the provider's
// config (configured), and the scope's lists let it through. A block entry matches any label the pull request has, as an added label
// only holds it; an allow entry matches only a label of the pull request that trusted() names (read only where an allow entry names a label and
// the pull request has one), as anyone who triages can add one. The title is read as it is now: whoever can edit it can make a title entry match.
export function releasePasses(c: { provider: ReleaseProvider; configured: readonly ReleaseProvider[]; never: boolean; scope: ActionScope; pr: Pick<Pr, 'headRefName' | 'title' | 'labels'>; trusted: () => { name: string }[] }): boolean {
  if (!c.never || !c.configured.includes(c.provider)) return false;
  const added = () => c.trusted().filter((t) => c.pr.labels.some((l) => l.name.toLowerCase() === t.name.toLowerCase()));
  return inScope({ allow: [], block: c.scope.block }, releaseThing(c.pr, c.provider))
    && (c.scope.allow.length === 0 || inScope({ allow: c.scope.allow, block: [] }, releaseThing({ ...c.pr, labels: c.pr.labels.length && c.scope.allow.some((list) => list.some((e) => 'label' in e)) ? added() : [] }, c.provider)));
}

// Why a release pull request needs its owner now: its page first, then a red check, or open RELEASE_HOURS or longer; else null.
// The page comes before the check names, which a provider supplies: the owner's page is the first link of the line (cedarloom todo).
const RELEASE_HOURS = 12;
export function releaseCause(pr: Pick<Pr, 'checks' | 'createdAt' | 'url'>, now: number): string | null {
  const red = checkStates(pr.checks).filter((c) => c.state === 'red').map((c) => c.name).sort();
  const hours = Math.floor((now - Date.parse(pr.createdAt)) / 3_600_000);
  const causes = [...(red.length ? [`red: ${red.join(', ')}`] : []), ...(hours >= RELEASE_HOURS ? [`open ${hours} h`] : [])];
  return causes.length ? `release pull request ${pr.url}, ${causes.join(', ')}` : null;
}
