import { BRANCH_RULES, type BranchRule, type BranchRulesRead } from '@cedarloom/core';
import { Anchor, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { ownerOf, shortRepoOf } from './github-page.ts';
import { Listing } from './listing.tsx';
import { dataOf, received, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { When } from './when.tsx';
import { settingAt } from './settings-topics.ts';

type Value = BranchRule['host'];
type BranchRead = NonNullable<BranchRulesRead['read']>;

const isEmpty = (value: Value): boolean =>
  value === null ||
  value === false ||
  value === 0 ||
  value === '' ||
  (typeof value === 'object' && Object.values(value).every(isEmpty));

// A rule's value under the names the setting branchRules uses for its parts.
const valueText = (value: Value): string => {
  if (isEmpty(value)) return text('ui.branch-rules.none');
  if (value === true) return text('ui.branch-rules.on');
  if (Array.isArray(value)) return value.map(valueText).join(', ');
  if (typeof value !== 'object' || value === null) return String(value);
  return Object.entries(value)
    .filter(([, part]) => !isEmpty(part))
    .map(([name, part]) => `${name}: ${valueText(part)}`)
    .join(', ');
};

// No merge method in common is a rule nothing meets, where null allows each method.
const shownValue = (name: BranchRule['name'], value: Value): string =>
  name === 'mergeMethods' && Array.isArray(value) && value.length === 0
    ? text('ui.branch-rules.no-method')
    : valueText(value);

// What the host has, or why that is not known: a rule not found may be in a source this login may not read.
const hostText = ({ name, support, host, differs }: BranchRule): string => {
  if (support === 'host') return text('ui.branch-rules.lacks');
  if (support === 'unbuilt' || (differs === null && isEmpty(host))) return text('ui.branch-rules.unread');
  return shownValue(name, host);
};

// What CedarLoom turns off or adds, and what the host named as it refused a merge.
const ownText = ({ name, off, added, learned }: BranchRule): string =>
  [
    ...(off ? [text('ui.branch-rules.off')] : []),
    ...(added === null ? [] : [shownValue(name, added)]),
    ...(learned === null ? [] : [text('ui.branch-rules.learned', { value: valueText(learned) })]),
  ].join('; ') || text('ui.branch-rules.none');

const rowOf = (name: BranchRule['name'], rule: BranchRule | undefined): [string, ...string[]] => {
  const label = text('ui.branch-rules.name', { name });
  if (rule === undefined) return [name, label, '–', '–', '–', '–'];
  const differs = text('ui.branch-rules.differs', { differs: String(rule.differs) });
  return [name, label, hostText(rule), ownText(rule), shownValue(name, rule.inForce), differs];
};

const LISTS = ['unread', 'other', 'changed'] as const;

// What the host's answer says beside its rules: its merge queue, what this login may not read, and what its rows leave open.
const Notes = ({ read }: { read: BranchRead }): ReactNode => (
  <Stack gap={4}>
    {read.queue !== null && <Text size="sm">{text('ui.branch-rules.queue')}</Text>}
    {LISTS.map((list) => {
      const names = read[list] ?? [];
      return (
        names.length > 0 && (
          <Text key={list} size="sm">
            {text('ui.branch-rules.list', { list, names: names.join(', ') })}
          </Text>
        )
      );
    })}
    {read.rules.flatMap(({ name, notes }) =>
      notes.map((note) => (
        <Text key={`${name} ${note}`} size="xs" c="dimmed">
          {text('ui.branch-rules.name', { name })}: {note}
        </Text>
      )),
    )}
  </Stack>
);

// When the rules were read and from where, as high before the first read; a read that failed leaves the last one, so its line too.
const ReadLine = ({ read, failed }: { read: BranchRead | null; failed: string | null }): ReactNode => (
  <Text size="sm" c="dimmed" aria-live="polite">
    {failed !== null && (
      <Text span inherit c="var(--cl-danger-text)">
        {failed}{' '}
      </Text>
    )}
    {failed === null && read === null && text('ui.branch-rules.never')}
    {read !== null && (
      <>
        {text('ui.branch-rules.read', { branch: read.branch })} <When time={read.at} />
        {read.page !== null && (
          <>
            {' '}
            <Anchor size="sm" href={read.page} target="_blank" rel="noreferrer">
              {text('ui.branch-rules.page')}
            </Anchor>
          </>
        )}
      </>
    )}
  </Text>
);

// Where the own additions are set: on the project's page, or in the user config for a project without a local copy.
const OwnLink = ({ repo, cloned }: { repo: string; cloned: boolean }): ReactNode => (
  <Anchor
    size="sm"
    renderRoot={(props) =>
      cloned ? (
        <Link
          to="/projects/$owner/$repo"
          params={{ owner: ownerOf(repo), repo: shortRepoOf(repo) }}
          search={{ tab: 'settings', key: 'branchRules' }}
          {...props}
        />
      ) : (
        <Link {...settingAt('branchRules')} {...props} />
      )
    }
  >
    {text('ui.branch-rules.setting')}
  </Anchor>
);

const Table = ({ client, repo, cloned }: { client: Api; repo: string; cloned: boolean }): ReactNode => {
  const queries = useQueryClient();
  const queryKey = ['branch-rules', repo];
  const { answered } = useAnswer(queryKey, () => client.GET('/api/branch-rules', { params: { query: { repo } } }));
  const { sending, error, send } = useRequest(async () => {
    const answer = await client.POST('/api/branch-rules', { body: { repo } });
    accepted(answer);
    // A first read still on its way would take the place of this one.
    await queries.cancelQueries({ queryKey, exact: true });
    queries.setQueryData(queryKey, received(answer));
  });
  const read = dataOf(answered)?.read ?? null;
  const failure = useFailureOf()(answered);
  return (
    <>
      <Group gap="md">
        <Button size="xs" variant="default" loading={sending} onClick={() => void send()}>
          {text('ui.branch-rules.ask')}
        </Button>
        <ReadLine read={read} failed={error ?? failure} />
        <OwnLink repo={repo} cloned={cloned} />
      </Group>
      <div className="branch-rules" tabIndex={0} role="group" aria-label={text('ui.branch-rules.table', { repo })}>
        <Listing
          columns={['rule', 'host', 'cedarloom', 'in_force', 'state']}
          rows={BRANCH_RULES.map((name) =>
            rowOf(
              name,
              read?.rules.find((rule) => rule.name === name),
            ),
          )}
        />
        {read !== null && <Notes read={read} />}
      </div>
    </>
  );
};

/**
 * The rules of a project's default branch at its host beside those CedarLoom turns off or adds, for one of `repos`. The host is asked
 * by the button alone; the rows are there before its answer, so nothing moves.
 */
export const BranchRules = ({
  client,
  repos,
}: {
  client: Api;
  repos: readonly { repo: string; clone: string | null }[];
}): ReactNode => {
  const [picked, setPicked] = useState<string>();
  const shown = repos.find(({ repo }) => repo === picked) ?? repos[0];
  if (shown === undefined) return null;
  return (
    <Stack component="section" gap="sm" aria-label={text('ui.branch-rules')}>
      <Title order={3} size="h5">
        {text('ui.branch-rules')}
      </Title>
      <Text size="sm">{text('ui.branch-rules.about')}</Text>
      {repos.length > 1 && (
        <Choice
          name={text('ui.branch-rules.project')}
          value={shown.repo}
          values={repos.map(({ repo }) => repo)}
          label={(repo) => repo}
          choose={setPicked}
        />
      )}
      <Table key={shown.repo} client={client} repo={shown.repo} cloned={shown.clone !== null} />
    </Stack>
  );
};
