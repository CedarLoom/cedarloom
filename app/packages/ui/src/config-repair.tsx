import { Button, Code, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { RewriteChanges } from './rewrite-changes.tsx';

/**
 * Beside a refused config: what `cedarloom config migrate` would change, which it writes only after the button's yes, else
 * what is refused that no rewrite mends. Nothing where neither is so.
 */
export const ConfigRepair = ({ client }: { client: Api }): ReactNode => {
  const queries = useQueryClient();
  const readOnly = useReadOnly();
  const migration = useAnswer(['config-migration'], () => client.GET('/api/config/migration'));
  const rewrite = useRequest(async () => {
    accepted(await client.POST('/api/config/migrate'));
    await queries.invalidateQueries();
  });
  return (
    <Shown {...migration} reads="checks" pending={null}>
      {({ changes, backups, refused }) => (
        <Stack gap="xs" align="flex-start">
          {changes.length > 0 && <RewriteChanges changes={changes} backups={backups} />}
          {changes.length > 0 && !readOnly && (
            <Button size="xs" variant="default" loading={rewrite.sending} onClick={() => void rewrite.send()}>
              {text('ui.migrate.yes')}
            </Button>
          )}
          {refused.length > 0 && (
            <>
              <Text size="sm">{text('ui.migrate.refused')}</Text>
              <Code block style={{ whiteSpace: 'pre-wrap' }}>
                {refused.join('\n')}
              </Code>
            </>
          )}
          {rewrite.error !== null && (
            <Text size="sm" c="var(--cl-danger-text)" role="alert">
              {rewrite.error}
            </Text>
          )}
        </Stack>
      )}
    </Shown>
  );
};
