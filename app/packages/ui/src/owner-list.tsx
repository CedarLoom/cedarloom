import './owner-list.css';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { ownerOf, ownerPage, pageOf, shortRepoOf } from './github-page.ts';
import { text } from './message.ts';

/** Tracks which owner sections are collapsed in a grouped repository list. */
export const useClosedOwners = (): { closed: ReadonlySet<string>; toggle: (owner: string) => void } => {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (owner: string): void =>
    setClosed((before) => new Set(before.has(owner) ? [...before].filter((one) => one !== owner) : [...before, owner]));
  return { closed, toggle };
};

/** Collapsible owner header with its count and an external link to the organization or user page on GitHub. */
export const OwnerHeader = ({
  owner,
  count,
  open,
  onToggle,
  compact = false,
  aside,
}: {
  owner: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  compact?: boolean;
  /** Beside the link to GitHub, such as a link of the view's own. */
  aside?: ReactNode;
}): ReactNode => {
  const label = text('ui.inbox.owner', { owner });
  return (
    <div className="owner-header">
      <button type="button" className="owner-fold" aria-expanded={open} onClick={onToggle}>
        <ChevronRight className="owner-chevron" size={14} aria-hidden />
        <span className="owner-name" title={owner}>
          {owner}
        </span>{' '}
        <span className="owner-count">{String(count)}</span>
      </button>
      {aside !== undefined && <span className="owner-aside">{aside}</span>}
      <a
        href={ownerPage(owner)}
        target="_blank"
        rel="noreferrer"
        className={compact ? 'owner-link owner-link-icon' : 'owner-link'}
        aria-label={compact ? label : undefined}
        title={compact ? label : undefined}
      >
        {compact ? <ExternalLink size={14} aria-hidden /> : label}
      </a>
    </div>
  );
};

/** Repositories under each owner's header, which folds them away, with `aside` in it; `children` renders one owner's repositories. */
export const OwnerSections = <T extends { repo: string }>({
  repos,
  aside,
  children,
}: {
  repos: readonly T[];
  aside?: (owner: string) => ReactNode;
  children: (own: T[]) => ReactNode;
}): ReactNode => {
  const { closed, toggle } = useClosedOwners();
  return [...new Set(repos.map(({ repo }) => ownerOf(repo)))].toSorted().map((owner) => {
    const own = repos.filter(({ repo }) => ownerOf(repo) === owner);
    const open = !closed.has(owner);
    return (
      <section key={owner} aria-label={owner}>
        <OwnerHeader
          owner={owner}
          count={own.length}
          open={open}
          onToggle={() => toggle(owner)}
          aside={aside?.(owner)}
        />
        {open && children(own)}
      </section>
    );
  });
};

/** One owner group in a repository list: owner name, total item count and repositories with their own counts. */
export interface OwnerRepoGroup {
  owner: string;
  count: number;
  repos: readonly { repo: string; count: number }[];
}

/** Collapsible list of repositories grouped by owner, each linking externally to GitHub. */
export const OwnerRepoList = ({
  owners,
  label = text('ui.filter.by'),
}: {
  owners: readonly OwnerRepoGroup[];
  label?: string;
}): ReactNode => {
  const { closed, toggle } = useClosedOwners();
  if (owners.length === 0) return null;
  return (
    <nav className="owner-repo-list" aria-label={label}>
      <span className="nav-label">{label}</span>
      {owners.map(({ owner, count, repos }) => {
        const open = !closed.has(owner);
        return (
          <div key={owner} className="owner-repo-group">
            <OwnerHeader owner={owner} count={count} open={open} onToggle={() => toggle(owner)} compact />
            {open && (
              <ul>
                {repos.map(({ repo, count: repoCount }) => (
                  <li key={repo}>
                    <a href={pageOf(repo, null)} target="_blank" rel="noreferrer" className="rail-link">
                      <span className="owner-repo-name" title={repo}>
                        {shortRepoOf(repo)}
                      </span>{' '}
                      <span className="owner-count">{String(repoCount)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
};
