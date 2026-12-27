import { Modal } from '@mantine/core';
import { useBlocker } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { ConfirmBox } from './confirm-box.tsx';
import { text } from './message.ts';

interface Asked {
  names: string;
  answer: (discard: boolean) => void;
}

/**
 * Asks before an action drops unsaved flows, their `names`: `guard` runs it at once where there are none. A change of page
 * asks nothing, as the drafts are kept; closing the tab asks as the browser does where the browser could not keep them.
 */
export const useUnsaved = ({
  names,
  lossy,
  discard,
}: {
  names: readonly string[];
  /** Whether closing the tab loses a draft, any and not only those of `names`. */
  lossy: boolean;
  discard: () => void;
}) => {
  const [asked, setAsked] = useState<Asked | null>(null);
  useBlocker({ disabled: !lossy, shouldBlockFn: () => false, enableBeforeUnload: true });
  return {
    asked,
    answer: (yes: boolean): void => {
      setAsked(null);
      if (yes) discard();
      asked?.answer(yes);
    },
    guard: (run: () => void): void => {
      if (names.length === 0) run();
      else
        void new Promise<boolean>((answer) => setAsked({ names: names.join(', '), answer })).then((yes) => {
          if (yes) run();
        });
    },
  };
};

/** The question of `useUnsaved`, over the page, so nothing on it moves. */
export const UnsavedModal = ({ asked, answer }: Pick<ReturnType<typeof useUnsaved>, 'asked' | 'answer'>): ReactNode => (
  <Modal
    opened={asked !== null}
    onClose={() => answer(false)}
    closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
    title={text('ui.flows.unsaved.title')}
    size="md"
  >
    {asked !== null && (
      <ConfirmBox
        label={text('ui.flows.unsaved.title')}
        prompt={text('ui.flows.unsaved.prompt', { names: asked.names })}
        sending={false}
        danger
        confirmLabel={text('ui.flows.unsaved.discard')}
        onConfirm={() => answer(true)}
        onCancel={() => answer(false)}
      >
        {null}
      </ConfirmBox>
    )}
  </Modal>
);
