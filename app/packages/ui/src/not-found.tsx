import { Anchor, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** What an address without a page shows, in the shell. */
export const NotFound = (): ReactNode => (
  <Stack gap="xs" align="flex-start">
    <Text>{text('ui.view.missing', { part: 'about' })}</Text>
    <Anchor className="lone-link" renderRoot={(props) => <Link to="/" {...props} />}>
      {text('ui.view.missing', { part: 'home' })}
    </Anchor>
  </Stack>
);
