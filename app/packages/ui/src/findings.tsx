import type { Finding } from '@cedarloom/core';
import { List, Stack, Title } from '@mantine/core';
import { type ReactNode, use } from 'react';
import { RefusalAction, ReportLink } from './cli-update.tsx';
import { LoginSaid } from './load.tsx';
import { text } from './message.ts';

/** An answer's content, then its findings as their messages when there are any. */
export const WithFindings = ({
  findings,
  children,
}: {
  findings: readonly Finding[];
  children: ReactNode;
}): ReactNode => {
  const said = use(LoginSaid);
  const listed = said ? findings.filter(({ code }) => code !== 'login.missing') : findings;
  return (
    // Full width, as a section: the runs' tables stand in it.
    <Stack w="100%">
      {children}
      {listed.length > 0 && (
        <>
          <Title order={2} size="h4">
            {text('ui.findings')}
          </Title>
          <List>
            {listed.map((finding, index) => (
              // Findings carry no id, and an answer may hold the same finding twice.
              <List.Item key={index}>
                {text(finding.code, finding.params)}{' '}
                {finding.code === 'command.shape' && <ReportLink params={finding.params} />}
                {finding.code === 'login.missing' && <RefusalAction refusal={finding} />}
              </List.Item>
            ))}
          </List>
        </>
      )}
    </Stack>
  );
};
