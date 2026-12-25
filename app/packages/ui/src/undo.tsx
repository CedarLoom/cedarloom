import { Button, Group, Text } from '@mantine/core';
import { createContext, type ReactNode, use, useId, useState } from 'react';
import { focused } from './load.tsx';
import { text } from './message.ts';

// The control that made the page's last change, and how one says it did.
const LastChange = createContext<readonly [string | null, (id: string) => void]>([null, () => undefined]);

/** A page whose settings save at once: only its last change shows Undo. */
export const OneUndo = ({ children }: { children: ReactNode }): ReactNode => (
  <LastChange value={useState<string | null>(null)}>{children}</LastChange>
);

/** Whether the page's last change came from this component, and `mark`, which says that one just did. */
export const useLastChange = (): { isLast: boolean; mark: () => void } => {
  const id = useId();
  const [last, setLast] = use(LastChange);
  return { isLast: last === id, mark: () => setLast(id) };
};

/** The line that says a change of the setting `name` is made, with Undo unless `undo` is null; with `focus` it takes the focus, as where the button that had it is gone. */
export const SavedLine = ({
  name,
  undo,
  focus,
  children,
}: {
  name: string;
  undo: (() => void) | null;
  focus: boolean;
  children: ReactNode;
}): ReactNode => (
  <Group gap="xs">
    <Text size="sm" c="dimmed" role="status" tabIndex={-1} ref={focus ? focused : undefined}>
      {children}
    </Text>
    {undo !== null && (
      <Button
        size="compact-xs"
        variant="default"
        aria-label={text('ui.settings.undo', { key: name })}
        onClick={() => undo()}
      >
        {text('ui.settings.undo', { key: 'none' })}
      </Button>
    )}
  </Group>
);
