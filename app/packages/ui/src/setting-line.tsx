import './setting-line.css';
import { Paper, Text } from '@mantine/core';
import { type ReactNode, useEffect, useRef } from 'react';

/** A setting's three parts: `name` and `about`, what it does; its control; and `state`, where its value comes from, over `back`, the way back. */
export const SettingParts = ({
  name,
  about,
  wide = false,
  state,
  back,
  children,
}: {
  name: ReactNode;
  about: ReactNode;
  /** Whether the control needs the row's width. */
  wide?: boolean;
  state: ReactNode;
  back?: ReactNode;
  children: ReactNode;
}): ReactNode => (
  <div className="setting-line-parts" data-wide={wide || undefined}>
    <div className="setting-line-name">
      {name}
      <Text component="div" size="xs" c="dimmed">
        {about}
      </Text>
    </div>
    <div className="setting-line-control">{children}</div>
    <div className="setting-line-state">
      {state}
      <div className="setting-line-back">{back}</div>
    </div>
  </div>
);

/** The row of a setting, named by `label` or the elements `headedBy`. As it becomes `current`, the one the address names, it comes into view with the focus on its heading. */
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
      {children}
    </div>
  );
};

/** The rows of settings that belong together, in one box. */
export const SettingLines = ({ children }: { children: ReactNode }): ReactNode => (
  <Paper withBorder radius="md" p={0} className="setting-lines">
    {children}
  </Paper>
);
