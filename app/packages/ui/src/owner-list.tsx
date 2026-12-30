import './owner-list.css';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useLinks } from './github-page.ts';
import { text } from './message.ts';

/** Tracks which owner sections are collapsed in a grouped repository list. */
export const useClosedOwners = (): { closed: ReadonlySet<string>; toggle: (owner: string) => void } => {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (owner: string): void =>
    setClosed((before) => new Set(before.has(owner) ? [...before].filter((one) => one !== owner) : [...before, owner]));
  return { closed, toggle };
};

/** Collapsible owner header with its count and a link icon to the organization or user page on GitHub. */
export const OwnerHeader = ({
  owner,
  count,
  open,
  onToggle,
}: {
  owner: string;
  count: number;
  open: boolean;
  onToggle: () => void;
}): ReactNode => {
  const label = text('ui.inbox.owner', { owner });
  const page = useLinks().owner(owner);
  return (
    <div className="owner-header">
      <button type="button" className="owner-fold" aria-expanded={open} onClick={onToggle}>
        <ChevronRight className="owner-chevron" size={14} aria-hidden />
        <span className="owner-name" title={owner}>
          {owner}
        </span>{' '}
        <span className="owner-count">{String(count)}</span>
      </button>
      {page !== null && (
        <a
          href={page}
          target="_blank"
          rel="noreferrer"
          className="owner-link owner-link-icon"
          aria-label={label}
          title={label}
        >
          <ExternalLink size={14} aria-hidden />
        </a>
      )}
    </div>
  );
};
