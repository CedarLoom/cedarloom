import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { dataOf, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';

/**
 * The count of the watcher's open local proposals as a link to them, or that they could not be read, where the tab shows
 * why. While none wait or the answer has not come, it is hidden and keeps its line, so the Inbox below it never moves.
 */
export const ProposalsWaiting = ({ client }: { client: Api }): ReactNode => {
  const { answered } = useAnswer(['proposals'], () => client.GET('/api/proposals'));
  const count = dataOf(answered)?.proposals.filter(({ status }) => status === 'open').length ?? 0;
  const failed = useFailureOf()(answered) !== null;
  return (
    <Anchor
      size="sm"
      className="inbox-proposals lone-link"
      data-none={(count === 0 && !failed) || undefined}
      renderRoot={(props) => <Link to="/kaizen" search={{ tab: 'proposals' }} {...props} />}
    >
      {failed ? text('ui.inbox.proposals-failed') : text('ui.inbox.proposals', { count })}
    </Anchor>
  );
};
