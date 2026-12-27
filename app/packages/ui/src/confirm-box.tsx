import './confirm-box.css';
import { Box, Button, Group, Stack, Text } from '@mantine/core';
import { createContext, type ReactNode, use } from 'react';
import { createPortal } from 'react-dom';
import { focused, focusedInPlace } from './load.tsx';
import { text } from './message.ts';

/** The foot of the side column a question stands in, where its buttons go; null where it stands in the page. */
export const FootContext = createContext<HTMLElement | null>(null);

interface Question {
  label: string;
  prompt: string;
  sending: boolean;
  disabled?: boolean;
  /** The confirm button warns, as for an action that deletes. */
  danger?: boolean;
  /** Cancel stays off, as while what the confirm button started still runs. */
  locked?: boolean;
  /** The focus on the prompt scrolls nothing, as where the caller scrolls a pane of its own to the box. */
  inPlace?: boolean;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}

// A question's buttons: under it in the page, or in the foot of the side column it stands in, Cancel first there.
const Buttons = ({
  sending,
  disabled = false,
  danger = false,
  locked = false,
  confirmLabel,
  onConfirm,
  onCancel,
}: Omit<Question, 'label' | 'prompt' | 'inPlace' | 'children'>): ReactNode => {
  const foot = use(FootContext);
  const confirm = (
    <Button size="xs" loading={sending} disabled={disabled} color={danger ? 'red.9' : undefined} onClick={onConfirm}>
      {confirmLabel}
    </Button>
  );
  const cancel = (
    <Button size="xs" variant="default" disabled={sending || locked} onClick={onCancel}>
      {text('ui.feature.cancel')}
    </Button>
  );
  return foot === null ? (
    <Group gap="xs">
      {confirm}
      {cancel}
    </Group>
  ) : (
    createPortal(
      <>
        {cancel}
        {confirm}
      </>,
      foot,
    )
  );
};

/**
 * Inline confirmation banner: focuses `prompt`, renders `children` (command or change list), and offers confirm and cancel
 * buttons while locking Cancel during `sending`. In a side column, the buttons stand in its foot.
 */
export const ConfirmBox = ({ label, prompt, inPlace = false, children, ...buttons }: Question): ReactNode => (
  <Box className="confirm-box" role="group" aria-label={label}>
    <Stack gap="xs" align="flex-start">
      <Text size="sm" tabIndex={-1} ref={inPlace ? focusedInPlace : focused}>
        {prompt}
      </Text>
      {children}
      <Buttons {...buttons} />
    </Stack>
  </Box>
);
