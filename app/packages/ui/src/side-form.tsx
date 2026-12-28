import { Button, Stack } from '@mantine/core';
import { type ReactNode, useId } from 'react';
import { SidePane } from './frame.tsx';

/** A form in the side column whose button, at its foot, sends it; `off` while it cannot be sent. */
export const SideForm = ({
  title,
  confirm,
  sending,
  off,
  send,
  close,
  children,
}: {
  title: string;
  confirm: string;
  sending: boolean;
  off: boolean;
  send: () => void;
  close: () => void;
  children: ReactNode;
}): ReactNode => {
  const form = useId();
  return (
    <SidePane
      title={title}
      onClose={close}
      foot={
        <Button type="submit" form={form} size="xs" loading={sending} disabled={off}>
          {confirm}
        </Button>
      }
    >
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!off) send();
        }}
      >
        <Stack gap="md">{children}</Stack>
      </form>
    </SidePane>
  );
};
