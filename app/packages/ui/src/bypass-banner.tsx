import { Alert, Anchor, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';

// The config may change while the app is open; a minute keeps the banner current.
const REFRESH_MS = 60_000;

/** While ownerAsk is bypass, a banner that says the watcher asks the owner nothing, with a link to the choices it made. */
export const BypassBanner = ({ client }: { client: Api }): ReactNode =>
  dataOf(useAnswer(['bypass'], () => client.GET('/api/bypass'), REFRESH_MS).answered)?.bypass === true ? (
    <Alert color="yellow" role="status" mb="md">
      <Text span>{text('ui.bypass')} </Text>
      <Anchor renderRoot={(props) => <Link to="/kaizen" search={{ tab: 'choices' }} {...props} />}>
        {text('ui.bypass.choices')}
      </Anchor>
    </Alert>
  ) : null;
