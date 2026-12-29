import { EntrySetting, type ProjectSettings } from '@cedarloom/core';
import { Anchor, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { Listing } from './listing.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';

type Acts = ProjectSettings['acts'];
type Who = Acts['rows'][number]['build'];

// `children` as the link to the setting `key`: a trigger's on the Triggers page, the project's own where its page lists it,
// which without a local copy are those of its `watch` entry alone, else in Settings.
const Setting = ({
  repo,
  cloned,
  name,
  children,
}: {
  repo: string;
  cloned: boolean;
  name: string;
  children: ReactNode;
}): ReactNode => (
  <Anchor
    size="sm"
    renderRoot={(props) => {
      if (name.startsWith('flow.triggers.'))
        return <Link to="/triggers" search={{ clone: cloned ? repo : undefined }} {...props} />;
      if (!cloned && !EntrySetting.safeParse(name).success)
        return <Link to="/settings" search={{ key: name }} {...props} />;
      return (
        <Link
          to="/projects/$owner/$repo"
          params={{ owner: ownerOf(repo), repo: shortRepoOf(repo) }}
          search={{ tab: 'settings', key: name }}
          {...props}
        />
      );
    }}
  >
    {children}
  </Anchor>
);

const whoText = ({ agent, model }: Who): string => {
  if (model === null) return text('ui.acts.nobody');
  return agent === null ? model : `${agent} ${model}`;
};

/** What CedarLoom does alone with a ready ticket of `repo` per risk class, below a line for each thing that holds it. */
export const WhoActs = ({ repo, cloned, acts }: { repo: string; cloned: boolean; acts: Acts }): ReactNode => {
  const link = (name: string, children: ReactNode): ReactNode => (
    <Setting repo={repo} cloned={cloned} name={name}>
      {children}
    </Setting>
  );
  return (
    <Section title={text('ui.acts.title')}>
      {acts.holds.map(({ code, value, key }) => {
        const said = text('ui.acts.hold', {
          code,
          value: code === 'mode' ? text('ui.work-mode', { mode: value }) : value,
        });
        return (
          <Text key={`${code} ${value}`} size="sm">
            {key === null ? said : link(key, said)}
          </Text>
        );
      })}
      <Listing
        columns={['risk', 'starts', 'build', 'reviewer', 'merges']}
        rows={acts.rows.map(({ risk, start, build, review, merge }) => [
          risk,
          text('ui.choices.risk', { risk }),
          link(start.key, text('ui.acts.start', { auto: String(start.auto) })),
          link(build.key, whoText(build)),
          <Stack key="review" gap={0}>
            {link(review.key, whoText(review))}
            {review.varies && (
              <Text size="xs" c="dimmed">
                {text('ui.acts.varies')}
              </Text>
            )}
          </Stack>,
          link(merge.key, text('ui.acts.merge', { auto: String(merge.auto) })),
        ])}
      />
    </Section>
  );
};
