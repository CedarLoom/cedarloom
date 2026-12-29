import './setting-line.css';
import { Paper, Text } from '@mantine/core';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { FrameSlots } from './frame.tsx';

/** A setting's parts: `name` and `about`, what it does; `beside` that, what another place says of it; its control; and `state`, where its value comes from, beside `back`, the way back. */
export const SettingParts = ({
  name,
  about,
  beside,
  wide = false,
  state,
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
  back?: ReactNode;
  /** The question before a looser change, which floats below or above the parts. */
  question?: ReactNode;
  children: ReactNode;
}): ReactNode => (
  <div className="setting-line-parts asked-at" data-wide={wide || undefined} data-beside={Boolean(beside) || undefined}>
    <div className="setting-line-name">
      {name}
      <Text component="div" size="xs" c="dimmed">
        {about}
      </Text>
    </div>
    {beside}
    <div className="setting-line-control" data-asked={Boolean(question) || undefined}>
      {children}
    </div>
    <div className="setting-line-state">
      {state}
      {back}
    </div>
    {question}
  </div>
);

/**
 * The row of a setting, named by `label` or the elements `headedBy`; what a change in it came to and its Undo show at its
 * end. As it becomes `current`, the one the address names, it comes into view with the focus on its heading.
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
}): ReactNode => {
  const line = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState<HTMLDivElement | null>(null);
  const slots = useMemo(() => ({ note: said, undo: said }), [said]);
  useEffect(() => {
    if (!current) return;
    line.current?.scrollIntoView({ block: 'center' });
    line.current?.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
  }, [current]);
  return (
    <div
      ref={line}
      className="setting-line"
      role="group"
      aria-label={label}
      aria-labelledby={headedBy}
      aria-current={current || undefined}
    >
      <FrameSlots value={slots}>{children}</FrameSlots>
      <div className="setting-line-said" ref={setSaid} />
    </div>
  );
};

/** The rows of settings that belong together, in one box. */
export const SettingLines = ({ children }: { children: ReactNode }): ReactNode => (
  <Paper withBorder radius="md" p={0} className="setting-lines">
    {children}
  </Paper>
);
