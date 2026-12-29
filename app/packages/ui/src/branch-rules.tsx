import './branch-rules.css';
import { type BranchRule, type BranchRulesRead } from '@cedarloom/core';
import { Anchor, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useId, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { FoldSection } from './fold-section.tsx';
import { dataOf, received, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';
import { When } from './when.tsx';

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

// What holds of a rule once CedarLoom's own is set beside the host's, and what the host named as it refused a merge.
const holdsText = ({ name, learned, inForce, differs }: BranchRule): string =>
  [
    text('ui.branch-rules.holds', { value: shownValue(name, inForce), differs: String(differs) }),
    ...(learned === null ? [] : [text('ui.branch-rules.learned', { value: valueText(learned) })]),
  ].join(' ');

// The rules as last read from the host, null before the first read; undefined where no project's are shown.
const HostRules = createContext<readonly BranchRule[] | null | undefined>(undefined);

const RULE = /^branchRules\.(\w+)/;

/** What the host requires for the branch rule the setting `settingKey` is about, for the middle of its row; nothing for any other setting. */
export const useHostRule = (settingKey: string): ReactNode => {
  const rules = use(HostRules);
  const name = RULE.exec(settingKey)?.[1];
  if (rules === undefined || name === undefined) return null;
  const rule = rules?.find((one) => one.name === name);
  return (
    <div className="branch-rules-host">
      <span className="branch-rules-label">{text('ui.branch-rules.column', { column: 'host' })}</span>
      <div>{rule === undefined ? '–' : hostText(rule)}</div>
      {rule !== undefined && (
        <Text size="xs" c="dimmed">
          {holdsText(rule)}
        </Text>
      )}
    </div>
  );
};

const LISTS = ['unread', 'other', 'changed'] as const;

// What the host's answer says beside its rules: its merge queue, what this login may not read, and what its rows leave open.
const notesOf = (read: BranchRead): string[] => [
  ...(read.queue === null ? [] : [text('ui.branch-rules.queue')]),
  ...LISTS.flatMap((list) => {
    const names = read[list] ?? [];
    return names.length === 0 ? [] : [text('ui.branch-rules.list', { list, names: names.join(', ') })];
  }),
  ...read.rules.flatMap(({ name, notes }) => notes.map((note) => `${text('ui.branch-rules.name', { name })}: ${note}`)),
];

// Folded away and there before the first read, so a read moves nothing below.
const Notes = ({ read }: { read: BranchRead | null }): ReactNode => {
  const id = useId();
  const notes = read === null ? [] : notesOf(read);
  return (
    <FoldSection
      id={id}
      title={
        <Title order={3} size="h5" id={id}>
          {text('ui.branch-rules.notes')}
        </Title>
      }
      note={read === null ? '–' : String(notes.length)}
      startOpen={false}
      forceOpen={false}
    >
      {notes.length === 0 && (
        <Text size="sm">{read === null ? text('ui.branch-rules.never') : text('ui.branch-rules.none')}</Text>
      )}
      {notes.map((note) => (
        <Text key={note} size="sm">
          {note}
        </Text>
      ))}
    </FoldSection>
  );
};

// When the rules were read and from where, as high before the first read; a read that failed leaves the last one, so its line too.
const ReadLine = ({ read, failed }: { read: BranchRead | null; failed: string | null }): ReactNode => (
  <Text size="sm" c="dimmed" aria-live="polite" className="branch-rules-read">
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

// The rules of one project, read again by the button alone, above the rows that set CedarLoom's own.
const Table = ({ client, repo, children }: { client: Api; repo: string; children: ReactNode }): ReactNode => {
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
      </Group>
      <div className="branch-rules" role="group" aria-label={text('ui.branch-rules.table', { repo })}>
        {/* Each row says it again to a screen reader, and on a phone to everyone. */}
        <div className="branch-rules-columns" aria-hidden>
          {(['rule', 'host', 'cedarloom'] as const).map((column) => (
            <span key={column}>{text('ui.branch-rules.column', { column })}</span>
          ))}
        </div>
        <HostRules value={read?.rules ?? null}>{children}</HostRules>
      </div>
      <Notes read={read} />
    </>
  );
};

/**
 * The branch rules as one table: `children`, the rows that set what CedarLoom checks, each with what the host of one of `repos` requires
 * for its default branch. The host is asked by the button alone. Without a project, the rows alone.
 */
export const BranchRules = ({
  client,
  repos,
  children,
}: {
  client: Api;
  repos: readonly string[];
  children: ReactNode;
}): ReactNode => {
  const [picked, setPicked] = useState<string>();
  const shown = repos.find((repo) => repo === picked) ?? repos[0];
  if (shown === undefined) return children;
  return (
    <Stack component="section" gap="sm" aria-label={text('ui.branch-rules')}>
      <Text size="sm">{text('ui.branch-rules.about')}</Text>
      {repos.length > 1 && (
        <Choice
          name={text('ui.branch-rules.project')}
          value={shown}
          values={repos}
          label={(repo) => repo}
          choose={setPicked}
        />
      )}
      {/* The rows stay as another project is picked, with what is typed in them. */}
      <Table client={client} repo={shown}>
        {children}
      </Table>
    </Stack>
  );
};
