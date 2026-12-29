import type { ReactNode } from 'react';

/** A reference `owner/repo#12` on two lines at most: the owner, then the name, each cut where too long, never the number. */
export const Reference = ({ item }: { item: string }): ReactNode => {
  const name = item.indexOf('/') + 1;
  const number = item.includes('#') ? item.lastIndexOf('#') : item.length;
  return (
    <span className="inbox-ref" title={item}>
      <span className="inbox-ref-part">{item.slice(0, name)}</span>
      <span className="inbox-ref-name">
        <span className="inbox-ref-part">{item.slice(name, number)}</span>
        <span className="inbox-ref-number">{item.slice(number)}</span>
      </span>
    </span>
  );
};
