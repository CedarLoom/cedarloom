import { compatRefusal } from '@cedarloom/core';
import { Alert, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { RefusalAction } from './cli-update.tsx';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';

/** When the installed `cedarloom` command's JSON contract does not fit this app, a banner with both contracts and the update or releases action. */
export const CliCompatBanner = ({ client }: { client: Api }): ReactNode => {
  const compat = dataOf(useAnswer(['cli-compat'], () => client.GET('/api/cli/compat')).answered);
  const refusal = compat === null ? null : compatRefusal(compat);
  if (refusal === null) return null;
  return (
    <Alert color="yellow" role="alert" mb="md">
      <Stack gap="xs" align="flex-start">
        <Text size="sm">{text(refusal.code, refusal.params)}</Text>
        <RefusalAction refusal={refusal} />
      </Stack>
    </Alert>
  );
};
