import { Text } from '@mantine/core';
import { useLocation } from '@tanstack/react-router';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { InNote } from './frame.tsx';
import { text } from './message.ts';
import { Refused, useRequest } from './request.ts';
import { type Carried, CarryContext, RefusedLine, SavedLine } from './said.tsx';

// Undo of a carried change, and where it stands: whether it is asked about, refused or made.
const useUndo = (undo: Carried['undo']) => {
  const [asks, setAsks] = useState<'no' | 'yes' | 'cancelled'>('no');
  const undoing = useRequest(async (run: () => Promise<string | null>) => {
    const refused = await run();
    if (refused !== null) throw new Refused(refused);
    return true;
  });
  const undone = undoing.data === true;
  if (undo === null) return { undoing, asks, undone, start: null, question: null };
  const send = (): void => {
    setAsks('no');
    void undoing.send(undo.run);
  };
  return {
    undoing,
    asks,
    undone,
    start: undone ? null : () => (undo.ask === null ? send() : setAsks('yes')),
    question: asks === 'yes' && undo.ask !== null ? undo.ask(send, () => setAsks('cancelled')) : null,
  };
};

// The change with its Undo, which stays where it was refused.
const Line = ({ change: { name, words, findings = [], undo } }: { change: Carried }): ReactNode => {
  const { undoing, asks, undone, start, question } = useUndo(undo);
  if (undoing.sending) return null;
  if (question !== null)
    return (
      <InNote>
        <div className="page-said asked-at">
          <Text size="sm" c="dimmed">
            {words}
          </Text>
          {question}
        </div>
      </InNote>
    );
  return (
    <>
      <SavedLine
        key={String(undone)}
        name={name}
        undo={start}
        findings={undone ? [] : findings}
        focus={undone || asks === 'cancelled'}
      >
        {undone ? text('ui.settings.undone', { key: name }) : words}
      </SavedLine>
      {undoing.error !== null && <RefusedLine message={undoing.error} focus />}
    </>
  );
};

/** The pages, and in the line under their title the change made on the page before, until the next page. */
export const Carrying = ({ children }: { children: ReactNode }): ReactNode => {
  const page = useLocation({
    select: ({ pathname, search }) => `${pathname} ${'tab' in search ? String(search.tab) : ''}`,
  });
  const [carried, setCarried] = useState<{ change: Carried; page: string; count: number } | null>(null);
  if (carried !== null && carried.page !== page) setCarried(null);
  // The page as it stands once the one before is gone.
  const now = useRef(page);
  useLayoutEffect(() => {
    now.current = page;
  }, [page]);
  const [carry] = useState(
    () =>
      (change: Carried | null): void =>
        setCarried((last) => (change === null ? null : { change, page: now.current, count: (last?.count ?? 0) + 1 })),
  );
  return (
    <>
      <CarryContext value={carry}>{children}</CarryContext>
      {carried !== null &&
        (carried.change.failed === true ? (
          <RefusedLine key={carried.count} message={carried.change.words} focus={false} />
        ) : (
          <Line key={carried.count} change={carried.change} />
        ))}
    </>
  );
};
