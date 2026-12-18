import { Box, Button } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { focused } from './load.tsx';
import { text } from './message.ts';

/**
 * The first `count` of `items` through `children`, then a Show all button while more stay hidden; the list takes the
 * focus when the rest shows, as the button is gone.
 */
export const ShowAll = <Item,>({
  items,
  count,
  children,
}: {
  items: readonly Item[];
  count: number;
  children: (shown: readonly Item[]) => ReactNode;
}): ReactNode => {
  const [all, setAll] = useState(false);
  const hidden = !all && items.length > count;
  return (
    <>
      <Box tabIndex={-1} ref={all ? focused : undefined}>
        {children(hidden ? items.slice(0, count) : items)}
      </Box>
      {hidden && (
        <Button variant="default" size="compact-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setAll(true)}>
          {text('ui.show-all', { count: items.length })}
        </Button>
      )}
    </>
  );
};
