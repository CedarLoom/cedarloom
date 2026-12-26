import './guards.css';
import { GuardRule, type GuardList } from '@cedarloom/core';
import { Alert, Button, Group, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { BranchRules } from './branch-rules.tsx';
import { Choice } from './choice.tsx';
import { CloneContext } from './config-clone.ts';
import { CopyLine } from './copy-line.tsx';
import { ownerOf } from './github-page.ts';
import { OWN_PREFIX } from './guard-draft.ts';
import { keyOf, OpenRule, RuleLink, RuleWords } from './guard-rule.tsx';
import { GuardTestBox } from './guard-test-box.tsx';
import type { Rule } from './guard-write.ts';
import { Listing } from './listing.tsx';
import { Load, Shown } from './load.tsx';
import { text } from './message.ts';
import { RuleTexts } from './rule-texts.tsx';
import { useVisit } from './use-visit.ts';
import type { GuardsSearch } from './view-search.ts';
import type { WatchedRepos } from './watched-repos.ts';

const COLUMNS = ['rule', 'action', 'layer', 'refused_7', 'state'] as const;

/** What a list of the rules holds for, where it is not the user config: a project by its clone, or one without a clone or an owner by name. */
type GuardPlace = { clone: string } | { repo: string } | { owner: string };

// The providers' own names, the same in every language; one this app does not know shows its id.
const PROVIDERS = new Map([
  ['', text('ui.tasks.all', { filter: 'rules' })],
  ['general', text('ui.guards.general')],
  ['git', 'Git'],
  ['cedarloom', 'CedarLoom'],
  ['github', 'GitHub'],
  ['gitlab', 'GitLab'],
  ['gitea', 'Gitea'],
  ['azure', 'Azure DevOps'],
  ['jira', 'Jira'],
  ['linear', 'Linear'],
  ['own', text('ui.guards.own')],
]);

const wordsOf = ({ id, description, match }: Rule): string =>
  [id, description, ...match.flatMap((fields) => Object.values(fields))].join('\n').toLowerCase();

const picked = (rules: readonly Rule[], { search = '', provider, action, state }: GuardsSearch): Rule[] =>
  rules.filter(
    (rule) =>
      (provider === undefined || rule.provider === provider) &&
      (action === undefined || rule.action === action) &&
      (state === undefined || rule.state === state) &&
      wordsOf(rule).includes(search.toLowerCase()),
  );

// Whether the guard is on and locked for each agent, with what is wrong with a lock, and the command that prints how to lock it.
const LockLine = ({ guard: { on, lock } }: { guard: GuardList }): ReactNode => (
  <Stack gap={4}>
    <Text size="sm">
      {[
        text('ui.guards.on', { on: String(on) }),
        ...lock.map(({ agent, state, problems }) => [text('ui.guards.lock', { agent, state }), ...problems].join(' ')),
      ].join(' ')}
    </Text>
    {lock.some(({ state }) => state !== 'locked') && (
      <>
        <Text size="sm" c="dimmed">
          {text('ui.guards.lock-how')}
        </Text>
        <CopyLine line="cedarloom guard lock" />
      </>
    )}
  </Stack>
);

// The config files the guard leaves out, each with its error as the command words it, and what that means for the rules below.
const LeftOut = ({ warnings }: { warnings: GuardList['warnings'] }): ReactNode =>
  warnings.length > 0 && (
    <Alert color="yellow" title={text('ui.guards.left-out')}>
      {warnings.map((warning) => (
        <Text key={warning} size="sm">
          {warning}
        </Text>
      ))}
    </Alert>
  );

type FilterProps = { rules: readonly Rule[]; search: GuardsSearch; show: (change: GuardsSearch) => void };

const Filters = ({ rules, search, show }: FilterProps): ReactNode => {
  // The address follows the field, which keeps what is typed.
  const [typed, setTyped] = useState(search.search ?? '');
  const { provider = '', action = '', state = '' } = search;
  // A provider of the address that no rule has stays, as its select shows it.
  const providers = new Set(['', ...rules.map((rule) => rule.provider), provider]);
  const all = text('ui.tasks.all', { filter: 'rules' });
  return (
    <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
      <TextInput
        type="search"
        label={text('ui.tasks.filter', { filter: 'search' })}
        value={typed}
        onChange={({ currentTarget: { value } }) => {
          setTyped(value);
          show({ search: value.trim() || undefined });
        }}
      />
      <Choice
        name={text('ui.guards.providers')}
        value={provider}
        values={[...providers]}
        label={(value) => PROVIDERS.get(value) ?? value}
        choose={(value) => show({ provider: value || undefined })}
      />
      <Choice
        name={text('ui.column', { column: 'action' })}
        value={action}
        values={['', ...GuardRule.shape.action.options]}
        label={(value) => (value === '' ? all : text('ui.guards.action', { action: value }))}
        choose={(value) => show({ action: value || undefined })}
      />
      <Choice
        name={text('ui.column', { column: 'state' })}
        value={state}
        values={['', ...GuardRule.shape.state.options]}
        label={(value) => (value === '' ? all : text('ui.guards.state', { state: value }))}
        choose={(value) => show({ state: value || undefined })}
      />
    </SimpleGrid>
  );
};

const RuleCell = ({ rule, search }: { rule: Rule; search: GuardsSearch }): ReactNode => (
  <Stack gap={2}>
    <RuleLink rule={rule} search={search} />
    <RuleWords rule={rule}>{rule.description}</RuleWords>
    <Text size="xs" c="dimmed">
      {rule.match.flatMap(({ check }) => check ?? []).join(' ')}
    </Text>
  </Stack>
);

const Rules = ({
  rules,
  search,
  counted,
}: {
  rules: readonly Rule[];
  search: GuardsSearch;
  counted: boolean;
}): ReactNode => (
  <div className="guards-rows">
    <Listing
      cards
      columns={COLUMNS.filter((column) => counted || column !== 'refused_7')}
      numbers={['refused_7']}
      empty={text('ui.guards.none')}
      rows={rules.map((rule) => [
        keyOf(rule),
        <RuleCell key="rule" rule={rule} search={search} />,
        text('ui.guards.action', { action: rule.action }),
        text('ui.guards.layer', { layer: rule.layer }),
        ...(counted ? [rule.refusals && String(rule.refusals.count)] : []),
        <StatusBadge key="state" kind="guard" status={rule.state}>
          {text('ui.guards.state', { state: rule.state })}
        </StatusBadge>,
      ])}
    />
  </div>
);

const AddRule = ({ search }: { search: GuardsSearch }): ReactNode => (
  <Button
    size="compact-xs"
    variant="default"
    renderRoot={(props) => (
      <Link
        to="."
        search={{ ...search, tab: 'guards', rule: OWN_PREFIX, layer: undefined }}
        resetScroll={false}
        {...props}
      />
    )}
  >
    {text('ui.guards.add')}
  </Button>
);

// Whether a list for `place` shows the branch rules of `repo`; the user's own shows those of every project.
const holds = (place: GuardPlace | undefined, repo: string): boolean => {
  if (place === undefined) return true;
  if ('owner' in place) return ownerOf(repo).toLowerCase() === place.owner.toLowerCase();
  return repo === ('clone' in place ? place.clone : place.repo);
};

type PlaceProps = { client: Api; search: GuardsSearch; place?: GuardPlace | undefined };

const Guards = ({ client, search, place, guard }: PlaceProps & { guard: GuardList }): ReactNode => {
  const navigate = useNavigate();
  const visit = useVisit();
  const show = (change: GuardsSearch): void =>
    void navigate({
      to: '.',
      search: { ...search, ...change, tab: 'guards' },
      replace: true,
      resetScroll: false,
    });
  const shown = picked(guard.rules, search);
  const tested = place === undefined || 'clone' in place;
  return (
    <div className="guards" data-untested={!tested || undefined}>
      {tested && (
        <CloneContext value={place?.clone}>
          <GuardTestBox client={client} search={search} />
        </CloneContext>
      )}
      <section className="guards-list" aria-label={text('ui.guards.rules')}>
        <LeftOut warnings={guard.warnings} />
        <LockLine guard={guard} />
        {place === undefined && guard.refusals.problem !== null && (
          <Text size="sm">{text('ui.guards.uncounted', { problem: guard.refusals.problem })}</Text>
        )}
        {/* Another history entry starts from its address, not from what was typed. */}
        <Filters key={visit} rules={guard.rules} search={search} show={show} />
        <Group justify="space-between">
          {/* No status role, which marks a view that still loads. */}
          <Text aria-live="polite" size="sm" c="dimmed">
            {text('ui.guards.shown', { shown: shown.length, all: guard.rules.length })}
          </Text>
          {place === undefined && <AddRule search={search} />}
        </Group>
        <Rules rules={shown} search={search} counted={place === undefined} />
      </section>
      <OpenRule client={client} guard={guard} search={search} elsewhere={place !== undefined} />
    </div>
  );
};

/**
 * The guard's rules as `cedarloom guard list --json` prints them: the filtered list beside a box that tests a command or a path,
 * and the open rule with its controls or its form below it. The filters, the search and the open rule are in the address. With
 * `place`, the rules as they hold there, without controls, as only the user config loosens one, without the refusals, which count for the
 * whole machine, and without the test where no clone answers it. Below them the rule texts and the branch rules.
 */
export const GuardRules = ({ watched, ...props }: PlaceProps & { watched: WatchedRepos }): ReactNode => (
  <Stack gap="xl">
    <Load
      queryKey={['guard', props.place ?? null]}
      request={() => props.client.GET('/api/guard', { params: { query: props.place ?? {} } })}
    >
      {(guard) => <Guards {...props} guard={guard} />}
    </Load>
    <RuleTexts client={props.client} clone={props.place && 'clone' in props.place ? props.place.clone : undefined} />
    <Shown {...watched} reads="repos">
      {({ repos }) => (
        <BranchRules client={props.client} repos={repos.filter(({ repo }) => holds(props.place, repo))} />
      )}
    </Shown>
  </Stack>
);
