import { Group, Stack, Title } from '@mantine/core';
import type { ReactNode } from 'react';

/** A part of a view under its heading, with `aside` in the heading's row; `id` lets a link lead to it. */
export const Section = ({
  title,
  id,
  aside,
  children,
}: {
  title: string;
  id?: string;
  aside?: ReactNode;
  children: ReactNode;
}): ReactNode => (
  // Full width also in a stack that shrinks its parts, else a list's box has no width and it stands as cards.
  <Stack gap="xs" id={id} w="100%">
    <Group justify="space-between" gap="xs">
      <Title order={2} size="h4">
        {title}
      </Title>
      {aside}
    </Group>
    {children}
  </Stack>
);
