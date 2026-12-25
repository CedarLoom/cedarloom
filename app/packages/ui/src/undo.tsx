import { Button, Group, Text } from '@mantine/core';
import { createContext, type ReactNode, use, useId, useState } from 'react';
import { focused } from './load.tsx';
import { text } from './message.ts';

// The page's last change: the control that made it and its setting.
interface Last {
  id: string;
  key: string;
}
const LastChange = createContext<readonly [Last | null, (last: Last) => void]>([null, () => undefined]);

/** A page whose settings save at once: only its last change shows Undo. */
export const OneUndo = ({ children }: { children: ReactNode }): ReactNode => (
  <LastChange value={useState<Last | null>(null)}>{children}</LastChange>
);

/** The setting the page changed last, null for none. */
export const useLastKey = (): string | null => use(LastChange)[0]?.key ?? null;

/** Whether the page's last change came from this component, and `mark`, which says that one of the setting `key` just did. */
export const useLastChange = (): { isLast: boolean; mark: (key: string) => void } => {
  const id = useId();
  const [last, setLast] = use(LastChange);
  return { isLast: last?.id === id, mark: (key) => setLast({ id, key }) };
};

/** The line that says a change of the setting `name` is made, with Undo unless `undo` is null; with `focus` it takes the focus as it appears, as where the button that had it is gone. */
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
}): ReactNode => {
  const [takesFocus] = useState(focus);
  return (
    <Group gap="xs">
      <Text size="sm" c="dimmed" role="status" tabIndex={-1} ref={takesFocus ? focused : undefined}>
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
};
