import type { ReactNode } from 'react';

/** A reference `owner/repo#12` in a narrow column, which breaks after the owner before it breaks inside a name. */
export const Reference = ({ item }: { item: string }): ReactNode => {
  const name = item.indexOf('/') + 1;
  return (
    <span className="inbox-ref">
      {item.slice(0, name)}
      <wbr />
      {item.slice(name)}
    </span>
  );
};
