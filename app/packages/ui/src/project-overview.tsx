import { Anchor, Group, Stack } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { WithFindings } from './findings.tsx';
import { Listing } from './listing.tsx';
import { type Answered, dataOf, FailedAnswer, Pending, type Renewed, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { InProgress, pullCells, PullRequests } from './open-work.tsx';
import type { components } from './openapi.d.ts';
import { StepList } from './owner-steps.tsx';
import { ProjectFacts } from './project-facts.tsx';
import { useProjectReads } from './project-reads.ts';
import { type ProjectWork, workOf } from './project-work.ts';
import { Section } from './section.tsx';
import { START_COLUMNS, startCells } from './starts.tsx';
import { WhoActs } from './who-acts.tsx';

type Schemas = components['schemas'];

// What waits for the owner: the steps, then the pull requests that wait without one.
const Needs = ({ client, repo, work }: { client: Api; repo: string; work: ProjectWork }): ReactNode => (
  <Section title={text('ui.project.part', { part: 'needs' })}>
    {(work.steps.length > 0 || work.waiting.length === 0) && (
      <StepList client={client} repo={repo} steps={work.steps} />
    )}
    {work.waiting.length > 0 && (
      <Listing
        columns={['what', 'title', 'note']}
        rows={work.waiting.map((pull) => [...pullCells(pull), pull.needsOwner])}
      />
    )}
  </Section>
);

// What needs the owner stands first on the page while it has a row, else before the other work.
const placedNeeds = (client: Api, repo: string, work: ProjectWork): { first: ReactNode; later: ReactNode } => {
  const needs = <Needs client={client} repo={repo} work={work} />;
  return work.steps.length + work.waiting.length > 0 ? { first: needs, later: null } : { first: null, later: needs };
};

// The project's other work: what runs, what waits and its open pull requests.
const Work = ({ client, work }: { client: Api; work: ProjectWork }): ReactNode => (
  <>
    <InProgress jobs={work.running} />
    <Section title={text('ui.project.part', { part: 'queued' })}>
      <Listing
        columns={START_COLUMNS}
        numbers={['position']}
        empty={text('ui.project.empty', { list: 'queued' })}
        rows={work.queued.map((start, index) => [String(index), ...startCells(start, index, true)])}
      />
    </Section>
    <PullRequests pulls={work.pulls} client={client} />
  </>
);

// The median cost per merged pull request in the newest week that has one, null without any; undefined while it is read,
// which the page does not wait for, as the report may take long.
const costOf = (answered: Answered<Schemas['MergeCosts']>): number | null | undefined =>
  answered === null
    ? undefined
    : (dataOf(answered)?.weeks.findLast(({ sizes }) => sizes.all.usd.median !== null)?.sizes.all.usd.median ?? null);

/** What CedarLoom does alone in the watched repository `repo`, then what happens in it: its main branch, release, cost and local copy at `path`, its History and Cost, then its open work, what needs the owner first of all. */
export const ProjectOverview = ({
  client,
  repo,
  path,
}: {
  client: Api;
  repo: string;
  path: string | null;
}): ReactNode => {
  const { overview, states, steps, queue } = useProjectReads(client);
  const costs = useAnswer(['cost', { repo }], () => client.GET('/api/cost', { params: { query: { repo } } }));
  const settings = useAnswer(['project', repo], () =>
    client.GET('/api/projects/settings', { params: { query: { repo } } }),
  );
  const read: Renewed<unknown>[] = [settings, overview, states, steps, queue];
  // One loader until every read answered, so nothing moves as they arrive.
  if (read.some(({ answered }) => answered === null)) return <Pending reads="repos" />;
  const own = dataOf(settings.answered);
  const shown = dataOf(overview.answered);
  const listed = dataOf(states.answered);
  const work = workOf(repo, { overview: shown, steps: dataOf(steps.answered), queue: dataOf(queue.answered) });
  const state = listed?.projects.find((one) => one.repo.toLowerCase() === repo.toLowerCase());
  const needs = placedNeeds(client, repo, work);
  return (
    <WithFindings findings={[...(shown?.findings ?? []), ...(listed?.findings ?? [])]}>
      <Stack gap="lg">
        {read.map(({ answered, again }, index) => (
          <FailedAnswer key={String(index)} answered={answered} again={again} />
        ))}
        {needs.first}
        {own !== null && <WhoActs repo={repo} cloned={path !== null} acts={own.acts} />}
        {state !== undefined && <ProjectFacts state={state} path={path} cost={costOf(costs.answered)} />}
        <Group gap="md">
          <Anchor renderRoot={(props) => <Link to="/history" search={{ repo }} {...props} />}>
            {text('ui.view', { view: 'history' })}
          </Anchor>
          <Anchor renderRoot={(props) => <Link to="/cost" search={{ repo }} {...props} />}>
            {text('ui.view', { view: 'cost' })}
          </Anchor>
        </Group>
        {needs.later}
        <Work client={client} work={work} />
        <FailedAnswer {...costs} />
      </Stack>
    </WithFindings>
  );
};
