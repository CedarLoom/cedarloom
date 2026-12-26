import { Modal } from '@mantine/core';
import { useBlocker } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { ConfirmBox } from './confirm-box.tsx';
import { text } from './message.ts';
import { type FlowsSearch, flowsSearch } from './view-search.ts';

interface Asked {
  names: string;
  answer: (discard: boolean) => void;
}

/**
 * Asks before unsaved flows, their `names`, are lost: `guard` before an action of the page, and a blocker before a navigation that
 * leaves the page or whose search `hides` one; closing the tab asks as the browser does. A yes runs `discard` first. The page's own
 * navigations pass with `ignoreBlocker`.
 */
export const useUnsaved = ({
  names,
  hides,
  discard,
}: {
  names: readonly string[];
  hides: (to: FlowsSearch) => boolean;
  discard: () => void;
}) => {
  const [asked, setAsked] = useState<Asked | null>(null);
  const ask = (): Promise<boolean> => {
    // The browser's Back can ask again under an open question, which then counts as a no.
    asked?.answer(false);
    return new Promise((answer) => setAsked({ names: names.join(', '), answer }));
  };
  useBlocker({
    disabled: names.length === 0,
    shouldBlockFn: async ({ current, next }) =>
      (next.routeId !== current.routeId || hides(flowsSearch({ ...next.search }))) && !(await ask()),
  });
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
        void ask().then((yes) => {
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
