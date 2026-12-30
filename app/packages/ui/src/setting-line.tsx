import './setting-line.css';
import { Paper, Text } from '@mantine/core';
import { createContext, type ReactNode, use, useMemo, useState } from 'react';
import { FrameSlots } from './frame.tsx';
import { KeySlot } from './setting-name.tsx';

// Where the parts of a row put what a change came to: in the line that says where the value comes from.
const SaidSlot = createContext<(node: HTMLElement | null) => void>(() => undefined);

/** What a change in `children` came to and its Undo show in the line of the parts among them. */
export const SaidHere = ({ children }: { children: ReactNode }): ReactNode => {
  const [said, setSaid] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ note: said, undo: said }), [said]);
  return (
    <SaidSlot value={setSaid}>
      <FrameSlots value={slots}>{children}</FrameSlots>
    </SaidSlot>
  );
};

// The key, the origin, what shares the value and the way back; what a change came to lies over the first two.
const StateLine = ({
  state,
  share,
  back,
  keyAt,
}: {
  state: ReactNode;
  share: ReactNode;
  back: ReactNode;
  keyAt: (node: HTMLElement | null) => void;
}): ReactNode => {
  const said = use(SaidSlot);
  return (
    <div className="setting-line-state">
      <div className="setting-line-where">
        <div className="setting-line-origin">
          <div className="setting-line-key" ref={keyAt} />
          <div className="setting-line-from">{state}</div>
        </div>
        <div className="setting-line-said" ref={said} />
      </div>
      {share}
      {back}
    </div>
  );
};

/** A setting's parts: `name` and `about`, what it does; `beside` that, what another place says of it; its control; and in one line its key, `state`, where its value comes from, `share`, which gives it to the team, and `back`, the way back. */
export const SettingParts = ({
  name,
  about,
  beside,
  wide = false,
  state,
  share,
  back,
  question,
  children,
}: {
  name: ReactNode;
  about: ReactNode;
  beside?: ReactNode;
  /** Whether the control needs the row's width. */
  wide?: boolean;
  state: ReactNode;
  share?: ReactNode;
  back?: ReactNode;
  /** The question before a looser change, which floats below or above the parts. */
  question?: ReactNode;
  children: ReactNode;
}): ReactNode => {
  const [keyAt, setKeyAt] = useState<HTMLElement | null>(null);
  return (
    <div
      className="setting-line-parts asked-at"
      data-wide={wide || undefined}
      data-beside={Boolean(beside) || undefined}
    >
      <div className="setting-line-name">
        <KeySlot value={keyAt}>{name}</KeySlot>
        <Text component="div" size="xs" c="dimmed">
          {about}
        </Text>
      </div>
      {beside}
      <div className="setting-line-control" data-asked={Boolean(question) || undefined}>
        {children}
      </div>
      <StateLine state={state} share={share} back={back} keyAt={setKeyAt} />
      {question}
    </div>
  );
};

/**
 * The row of a setting, named by `label` or the elements `headedBy`; what a change in it came to and its Undo show in the
 * line of its parts. `current` marks the one the address names.
 */
export const SettingLine = ({
  label,
  headedBy,
  current = false,
  children,
}: {
  label?: string;
  headedBy?: string;
  current?: boolean;
  children: ReactNode;
}): ReactNode => (
  <div
    className="setting-line"
    role="group"
    aria-label={label}
    aria-labelledby={headedBy}
    aria-current={current || undefined}
  >
    <SaidHere>{children}</SaidHere>
  </div>
);

/** The rows of settings that belong together, in one box. */
export const SettingLines = ({ children }: { children: ReactNode }): ReactNode => (
  <Paper withBorder radius="md" p={0} className="setting-lines">
    {children}
  </Paper>
);
