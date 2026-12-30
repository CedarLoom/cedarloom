import { Anchor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Empty } from './listing.tsx';
import { Shown } from './load.tsx';
import { latestLines } from './log-lines.ts';
import { LogRows, useLogLines } from './logs.tsx';
import { text } from './message.ts';
import { useInScope } from './repo-scope.tsx';
import { Section } from './section.tsx';

const AllLines = (): ReactNode => (
  <Anchor className="lone-link" renderRoot={(props) => <Link to="/health" search={{ tab: 'logs' }} {...props} />}>
    {text('ui.home.logs.all')}
  </Anchor>
);

/**
 * The Inbox's newest four warning and error lines of the last 24 hours, repeats folded, of the repositories the filter keeps
 * and the watcher's own: the Logs tab's first answer, and a link to it.
 */
export const LatestLogLines = ({ client }: { client: Api }): ReactNode => {
  const keep = useInScope();
  return (
    <Section id="inbox-logs" title={text('ui.home.logs')}>
      <Shown {...useLogLines(client, '24h', 'warn')} reads="logs">
        {({ lines, cut }) => {
          const kept = lines.filter(({ ref }) => ref === null || keep(ref));
          let filtered = lines.length > 0 ? 'yes' : 'no';
          // A read leaves out older lines only past its cap, so the filter hid all it held.
          if (cut) filtered = 'cut';
          return kept.length === 0 ? (
            <Empty below={<AllLines />}>{text('ui.home.logs.none', { filtered })}</Empty>
          ) : (
            <>
              <LogRows rows={latestLines(kept)} />
              <AllLines />
            </>
          );
        }}
      </Shown>
    </Section>
  );
};
