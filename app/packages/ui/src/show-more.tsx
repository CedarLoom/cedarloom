import { Box, Button } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { focusedInPlace } from './load.tsx';
import { text } from './message.ts';

// How many rows one press adds.
const STEP = 60;

/**
 * The first `count` of `items` through `children`, then a button that adds more below while some stay hidden; the list
 * takes the focus when the last show, as the button is gone.
 */
export const ShowMore = <Item,>({
  items,
  count,
  children,
}: {
  items: readonly Item[];
  count: number;
  children: (shown: readonly Item[]) => ReactNode;
}): ReactNode => {
  const [added, setAdded] = useState(0);
  const hidden = items.length - count - added;
  return (
    <>
      <Box tabIndex={-1} ref={added > 0 && hidden <= 0 ? focusedInPlace : undefined}>
        {children(hidden > 0 ? items.slice(0, count + added) : items)}
      </Box>
      {hidden > 0 && (
        <Button
          variant="default"
          size="compact-sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => setAdded(added + STEP)}
        >
          {text('ui.show-more', { step: Math.min(hidden, STEP), count: items.length })}
        </Button>
      )}
    </>
  );
};
