import { Group, Paper, Stack, Text, UnstyledButton } from '@mantine/core';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';

/** A part of a view that folds away under its heading, with `note` at the heading's end; `forceOpen` holds it open, as while a search runs. */
export const FoldSection = ({
  id,
  title,
  note,
  startOpen = true,
  forceOpen,
  children,
}: {
  id: string;
  title: ReactNode;
  note: string;
  startOpen?: boolean;
  forceOpen: boolean;
  children: ReactNode;
}): ReactNode => {
  const [open, setOpen] = useState(startOpen);
  const expanded = forceOpen || open;
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={id}>
      <Stack gap="sm">
        <UnstyledButton
          className="fold-head"
          aria-expanded={expanded}
          aria-controls={`${id}-panel`}
          onClick={() => setOpen((now) => !now)}
          w="100%"
        >
          <Group gap="sm" justify="space-between" wrap="wrap">
            <Group gap="xs">
              {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
              {title}
            </Group>
            {/* From a fixed start, so another count moves nothing. */}
            <Text size="xs" c="dimmed" miw="6.5rem">
              {note}
            </Text>
          </Group>
        </UnstyledButton>
        {expanded && (
          <Stack gap="md" id={`${id}-panel`}>
            {children}
          </Stack>
        )}
      </Stack>
    </Paper>
  );
};
