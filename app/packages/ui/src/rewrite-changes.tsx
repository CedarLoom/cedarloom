import type { ConfigMigration } from '@cedarloom/core';
import { Box, Code, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** What the rewrite of the config changes and where the old files stay. */
export const RewriteChanges = ({ changes, backups }: Pick<ConfigMigration, 'changes' | 'backups'>): ReactNode => (
  // Its own full row, also in a banner that sets its parts side by side.
  <Box w="100%">
    <Text size="sm">{text('ui.migrate.changes')}</Text>
    <Code block style={{ whiteSpace: 'pre-wrap' }}>
      {changes.join('\n')}
    </Code>
    <Text size="sm">{text('ui.migrate.backups', { files: backups.join(', ') })}</Text>
  </Box>
);
