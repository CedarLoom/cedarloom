import { Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** What a risk class means, by the worst outcome of a wrong change, with one example. */
export const RiskMeaning = ({ risk }: { risk: string }): ReactNode => (
  <Text size="sm" c="dimmed">
    {text('ui.risk.means', { risk })}
  </Text>
);
