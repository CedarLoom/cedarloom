import { Paper, Stack } from '@mantine/core';
import type { ReactNode } from 'react';

/** A chart and its legend in one raised card. */
export const ChartCard = ({ children }: { children: ReactNode }): ReactNode => (
  <Paper withBorder radius="md" p="md">
    <Stack gap={4}>{children}</Stack>
  </Paper>
);
