import { Stack, Title } from '@mantine/core';
import type { ReactNode } from 'react';

/** A part of a view under its heading. */
export const Section = ({ title, children }: { title: string; children: ReactNode }): ReactNode => (
  <Stack gap="xs">
    <Title order={2} size="h4">
      {title}
    </Title>
    {children}
  </Stack>
);
