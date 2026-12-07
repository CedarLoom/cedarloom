import { AppShell, Title } from '@mantine/core';
import { RouterProvider } from '@tanstack/react-router';
import { api } from './api.ts';
import { type ReactNode, useState } from 'react';
import { text } from './message.ts';
import { type Answer, Load } from './load.tsx';
import { routerFor } from './views.tsx';

// One router per session: its views reach the server with the session's CSRF value.
const Routed = ({ csrf }: { csrf: string }): ReactNode => {
  const [router] = useState(() => routerFor(api({ 'x-cedarloom-csrf': csrf })));
  return <RouterProvider router={router} />;
};

/** The shell: the title, then the view the URL names once `session` opens the session, or why it did not. */
export const App = ({ session }: { session: () => Promise<Answer<{ csrf: string }>> }): ReactNode => (
  <AppShell header={{ height: 56 }} padding="md">
    <AppShell.Header px="md" display="flex" style={{ alignItems: 'center' }}>
      <Title order={1} size="h3">
        {text('ui.title')}
      </Title>
    </AppShell.Header>
    <AppShell.Main>
      <Load request={session}>{({ csrf }) => <Routed csrf={csrf} />}</Load>
    </AppShell.Main>
  </AppShell>
);
