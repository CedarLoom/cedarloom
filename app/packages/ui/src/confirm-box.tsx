import './confirm-box.css';
import { Box, Button, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { focused, focusedInPlace } from './load.tsx';
import { text } from './message.ts';

/**
 * Inline confirmation banner: focuses `prompt`, renders `children` (command or change list), and offers confirm and cancel
 * buttons while locking Cancel during `sending`.
 */
export const ConfirmBox = ({
  label,
  prompt,
  sending,
  disabled = false,
  danger = false,
  locked = false,
  inPlace = false,
  confirmLabel,
  onConfirm,
  onCancel,
  children,
}: {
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
}): ReactNode => (
  <Box className="confirm-box" role="group" aria-label={label}>
    <Stack gap="xs" align="flex-start">
      <Text size="sm" tabIndex={-1} ref={inPlace ? focusedInPlace : focused}>
        {prompt}
      </Text>
      {children}
      <Group gap="xs">
        <Button
          size="xs"
          loading={sending}
          disabled={disabled}
          color={danger ? 'red.9' : undefined}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
        <Button size="xs" variant="default" disabled={sending || locked} onClick={onCancel}>
          {text('ui.feature.cancel')}
        </Button>
      </Group>
    </Stack>
  </Box>
);
