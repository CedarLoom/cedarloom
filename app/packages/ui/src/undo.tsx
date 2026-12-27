import type { SettingField } from '@cedarloom/core';
import { Button, Group, Text } from '@mantine/core';
import { createContext, type ReactNode, use, useId, useState } from 'react';
import { InNote, InUndo } from './frame.tsx';
import { Failed, focused } from './load.tsx';
import { text } from './message.ts';

type Changed = Pick<SettingField, 'path' | 'scope'>;

// The page's last change: the control that made it and its setting.
interface Last extends Changed {
  id: string;
}
const LastChange = createContext<readonly [Last | null, (last: Last) => void]>([null, () => undefined]);

/** A page whose settings save at once: only its last change shows Undo. */
export const OneUndo = ({ children }: { children: ReactNode }): ReactNode => (
  <LastChange value={useState<Last | null>(null)}>{children}</LastChange>
);

/** Whether a setting is the one the page changed last: two scopes can have a key of the same name. */
export const useIsLast = (): ((field: Changed) => boolean) => {
  const [last] = use(LastChange);
  return ({ path, scope }) => last?.scope === scope && last?.path.join('.') === path.join('.');
};

/** Whether the page's last change came from this component, and `mark`, which says that one of the setting it is given just did. */
export const useLastChange = (): { isLast: boolean; mark: (field: Changed) => void } => {
  const id = useId();
  const [last, setLast] = use(LastChange);
  return { isLast: last?.id === id, mark: ({ path, scope }) => setLast({ id, path, scope }) };
};

/** The line that says a change of the setting `name` is made, with Undo in the status line unless `undo` is null; with `focus` it takes the focus as it appears, as where the button that had it is gone. */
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
        <InUndo>
          <Button
            size="compact-sm"
            variant="default"
            aria-label={text('ui.settings.undo', { key: name })}
            onClick={() => undo()}
          >
            {text('ui.settings.undo', { key: 'none' })}
          </Button>
        </InUndo>
      )}
    </Group>
  );
};

/** What the page's last change did, with its Undo; a new `id` for each. */
export interface Said {
  id: number;
  name: string;
  words: string;
  undo: (() => void) | null;
}

/** The page's last change, or why it `failed`, in the line under the title, so it moves nothing; without an Undo it takes the focus, which the used Undo had. */
export const SaidLine = ({ said, failed }: { said: Said | null; failed: string | null }): ReactNode =>
  (failed !== null || said !== null) && (
    <InNote>
      <div className="page-said">
        {failed !== null && <Failed message={failed} focus={false} />}
        {failed === null && said !== null && (
          <SavedLine key={said.id} name={said.name} undo={said.undo} focus={said.undo === null}>
            {said.words}
          </SavedLine>
        )}
      </div>
    </InNote>
  );
