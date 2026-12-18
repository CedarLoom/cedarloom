import { Stack, Title } from '@mantine/core';
import type { ReactNode } from 'react';

/** A part of a view under its heading; `id` lets a link lead to it. */
export const Section = ({ title, id, children }: { title: string; id?: string; children: ReactNode }): ReactNode => (
  <Stack gap="xs" id={id}>
    <Title order={2} size="h4">
      {title}
    </Title>
    {children}
  </Stack>
);
