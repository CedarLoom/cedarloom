import './setting-name.css';
import { Code, CopyButton, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { createContext, type ReactNode, use } from 'react';
import { createPortal } from 'react-dom';
import { text } from './message.ts';
import { useJump } from './setting-jump.ts';

/** Where the key of the name goes; it stays beside the title until that place is there, as in a server render. */
export const KeySlot = createContext<HTMLElement | null | undefined>(undefined);

/** The ids that name a control after the heading and the key of `SettingName` with `id`. */
export const namedBy = (id: string): string => `${id}-title ${id}-key`;

/** The key as a small label that copies itself, named `id`-key; its "Copied" floats, so nothing moves. */
export const KeyLabel = ({ id, name }: { id?: string; name: string }): ReactNode => (
  <CopyButton value={name}>
    {({ copied, copy }) => (
      <Tooltip label={text('ui.copy', { copied })} opened={copied} withArrow>
        <UnstyledButton className="setting-key" onClick={copy} aria-label={text('ui.copy-key', { copied, key: name })}>
          <Code id={id === undefined ? undefined : `${id}-key`}>{name}</Code>
        </UnstyledButton>
      </Tooltip>
    )}
  </CopyButton>
);

/**
 * A setting's title as its heading, its key beside it, below it where there is no room, and `children` after them. A setting
 * without a title has its key as the heading too, and one without a key shows no label.
 */
export const SettingName = ({
  id,
  title,
  settingKey,
  jumpKey = settingKey,
  children,
}: {
  id: string;
  title: string | undefined;
  settingKey: string | null;
  /** The key the address names this row by, for one that shows none. */
  jumpKey?: string | null;
  children?: ReactNode;
}): ReactNode => {
  const heading = useJump(jumpKey);
  const keyAt = use(KeySlot);
  const label = settingKey !== null && <KeyLabel id={id} name={settingKey} />;
  return (
    <div className="setting-name">
      <div className="setting-name-line">
        <Title ref={heading} order={3} size="sm" id={`${id}-title`} tabIndex={-1}>
          {title ?? settingKey}
        </Title>
        {keyAt ? createPortal(label, keyAt) : label}
        {children}
      </div>
    </div>
  );
};
