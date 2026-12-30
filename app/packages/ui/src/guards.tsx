import './guards.css';
import { GuardRule, type GuardList } from '@cedarloom/core';
import { Alert, Button, Group, SegmentedControl, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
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
import { useListSwitches } from './guard-list-switch.tsx';
import { FoldSection } from './fold-section.tsx';
import { fixedBy, keyOf, RuleWords } from './guard-pane.tsx';
import { type OffAsked, OpenRule, RuleLink } from './guard-rule.tsx';
import { GuardTestBox } from './guard-test-box.tsx';
import type { Rule } from './guard-write.ts';
import { Empty, Listing, ListingSkeleton } from './listing.tsx';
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

const RuleCell = ({ rule, search, why }: { rule: Rule; search: GuardsSearch; why: string | null }): ReactNode => (
  <Stack gap={2}>
    <RuleLink rule={rule} search={search} />
    <RuleWords rule={rule}>{rule.description}</RuleWords>
    <Text size="sm" c="dimmed">
      {rule.match.flatMap(({ check }) => check ?? []).join(' ')}
    </Text>
    {why !== null && <Text size="sm">{why}</Text>}
  </Stack>
);

type RulesProps = { rules: readonly Rule[]; search: GuardsSearch };

// `stateOf` is what stands in the last column, `whyOf` why a rule cannot be changed where its group does not say it; without
// `counted`, what a rule refused is left out.
type TableProps = RulesProps & {
  counted: boolean;
  stateOf: (rule: Rule) => ReactNode;
  whyOf?: (rule: Rule) => string | null;
};

const RuleTable = ({ rules, search, counted, stateOf, whyOf = () => null }: TableProps): ReactNode => (
  <div className="guards-rows">
    <Listing
      columns={COLUMNS.filter((column) => counted || column !== 'refused_7')}
      numbers={['refused_7']}
      rows={rules.map((rule) => [
        keyOf(rule),
        <RuleCell key="rule" rule={rule} search={search} why={whyOf(rule)} />,
        text('ui.guards.action', { action: rule.action }),
        text('ui.guards.layer', { layer: rule.layer }),
        ...(counted ? [rule.refusals && String(rule.refusals.count)] : []),
        stateOf(rule),
      ])}
    />
  </div>
);

const badgeOf = ({ state }: Rule): ReactNode => (
  <StatusBadge kind="guard" status={state}>
    {text('ui.guards.state', { state })}
  </StatusBadge>
);

const FIRST = ['off', 'own', 'general', 'git', 'cedarloom', 'github'];

const rank = (group: string): number => {
  if (group === 'locked') return FIRST.length + 1;
  return FIRST.includes(group) ? FIRST.indexOf(group) : FIRST.length;
};

const groupName = (group: string): string => {
  if (group === 'off') return text('ui.guards.turned-off');
  return group === 'locked' ? text('ui.guards.protects') : (PROVIDERS.get(group) ?? group);
};

// The rules in groups that fold: those that are off as the list opened, then the own ones and each provider's, last those that
// protect the guard itself. A search or a filter holds each open.
const RuleGroups = ({ rules, ...shown }: TableProps): ReactNode => {
  const { rule: opened, provider, action, state, search = '' } = shown.search;
  // A rule switched here stays where it is until the list opens again.
  const [off] = useState(() => new Set(rules.filter((rule) => rule.state === 'off').map(keyOf)));
  const groupOf = (rule: Rule): string => {
    if (off.has(keyOf(rule))) return 'off';
    return rule.state === 'locked' ? 'locked' : rule.provider;
  };
  if (rules.length === 0) return <Empty>{text('ui.guards.none')}</Empty>;
  const isFiltered = search !== '' || [provider, action, state].some((filter) => filter !== undefined);
  return [...Map.groupBy(rules, groupOf)]
    .toSorted(([a], [b]) => rank(a) - rank(b))
    .map(([group, held]) => (
      <FoldSection
        key={group}
        id={`guards-${group}`}
        title={
          <Title order={3} size="h6" id={`guards-${group}`}>
            {groupName(group)}
          </Title>
        }
        note={text('ui.guards.count', { count: held.length })}
        startOpen={group === 'off' || group === 'own' || held.some(({ id }) => id === opened)}
        forceOpen={isFiltered}
      >
        {group === 'locked' && <Text size="sm">{text('ui.guards.fixed', { by: 'rule' })}</Text>}
        <RuleTable rules={held} {...shown} />
      </FoldSection>
    ));
};

// The rules of the user's own config, each with its switch.
const OwnRules = ({
  client,
  guard,
  asked,
  ...shown
}: RulesProps & { client: Api; guard: GuardList; asked: (rule: Rule) => void }): ReactNode => {
  const { switchOf, said } = useListSwitches(client, guard, shown.search, asked);
  const reasons = new Set(guard.rules.map((rule) => fixedBy(guard, rule)));
  const whyOf = (rule: Rule): string | null => {
    const by = fixedBy(guard, rule);
    return by === 'repository' || by === 'section' ? text('ui.guards.fixed', { by }) : null;
  };
  return (
    <>
      {said}
      {/* What locks the whole list is said once above it. */}
      {(['lock', 'config'] as const)
        .filter((by) => reasons.has(by))
        .map((by) => (
          <Text key={by} size="sm">
            {text('ui.guards.fixed', { by })}
          </Text>
        ))}
      <RuleGroups {...shown} counted stateOf={switchOf} whyOf={whyOf} />
    </>
  );
};

const AddRule = ({ search }: { search: GuardsSearch }): ReactNode => (
  <Button
    size="compact-xs"
    variant="default"
    renderRoot={(props) => (
      <Link
        to="."
        search={(previous) => ({ ...search, tab: previous.tab, rule: OWN_PREFIX, layer: undefined })}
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

type RuleListProps = PlaceProps & { guard: GuardList; asked: (rule: Rule) => void };

// The filtered list under what holds for all of it; `asked` is called with the rule a switch of the list would turn off.
const RuleList = ({ client, search, place, guard, asked }: RuleListProps): ReactNode => {
  const navigate = useNavigate();
  const visit = useVisit();
  const show = (change: GuardsSearch): void =>
    void navigate({
      to: '.',
      search: (previous) => ({ ...search, ...change, tab: previous.tab }),
      replace: true,
      resetScroll: false,
    });
  const shown = picked(guard.rules, search);
  return (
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
      {place === undefined ? (
        <OwnRules client={client} guard={guard} rules={shown} search={search} asked={asked} />
      ) : (
        <RuleGroups rules={shown} search={search} counted={false} stateOf={badgeOf} />
      )}
    </section>
  );
};

const Guards = ({ client, search, place, guard }: PlaceProps & { guard: GuardList }): ReactNode => {
  const [off, setOff] = useState<OffAsked>({ rule: null, count: 0, open: false });
  return (
    <div className="guards">
      {(place === undefined || 'clone' in place) && (
        <CloneContext value={place?.clone}>
          <GuardTestBox client={client} search={search} />
        </CloneContext>
      )}
      <RuleList
        client={client}
        guard={guard}
        search={search}
        place={place}
        asked={(rule) => setOff(({ count }) => ({ rule: keyOf(rule), count: count + 1, open: true }))}
      />
      <OpenRule
        client={client}
        guard={guard}
        search={search}
        elsewhere={place !== undefined}
        off={off}
        ended={() => setOff((last) => ({ ...last, open: false }))}
      />
    </div>
  );
};

const PARTS = ['rules', 'texts', 'branch'] as const;

// Which part of the tab shows: the rules, the rule texts or the branch rules.
const PartSwitch = ({ part }: { part: (typeof PARTS)[number] }): ReactNode => {
  const navigate = useNavigate();
  return (
    <SegmentedControl
      aria-label={text('ui.guards.parts')}
      className="switch guards-parts"
      size="xs"
      // A label fading between the two themes' colors is below text contrast on the way.
      transitionDuration={0}
      value={part}
      data={PARTS.map((one) => ({ value: one, label: text('ui.guards.parts.name', { part: one }) }))}
      onChange={(one) =>
        void navigate({
          to: '.',
          search: (previous) => ({ tab: previous.tab, part: one === 'rules' ? undefined : one }),
          resetScroll: false,
        })
      }
    />
  );
};

/**
 * The guard's rules as `cedarloom guard list --json` prints them: a box that tests a command or a path above the filtered list,
 * and the open rule with its controls or its form in the side column. The filters, the search and the open rule are in the
 * address. With `place`, the rules as they hold there, without controls, as only the user config loosens one, without the
 * refusals, which count for the whole machine, and without the test where no clone answers it. The rule texts and the branch
 * rules are parts of their own.
 */
export const GuardRules = ({ watched, ...props }: PlaceProps & { watched: WatchedRepos }): ReactNode => {
  const { client, place, search } = props;
  const part = search.part ?? 'rules';
  return (
    <Stack gap="md">
      <PartSwitch part={part} />
      {part === 'rules' && (
        <Load
          queryKey={['guard', place ?? null]}
          request={() => client.GET('/api/guard', { params: { query: place ?? {} } })}
          pending={<ListingSkeleton columns={COLUMNS} lines={3} />}
        >
          {(guard) => <Guards {...props} guard={guard} />}
        </Load>
      )}
      {part === 'texts' && <RuleTexts client={client} clone={place && 'clone' in place ? place.clone : undefined} />}
      {part === 'branch' && (
        <Shown {...watched} reads="repos">
          {({ repos }) => <BranchRules client={client} repos={repos.filter(({ repo }) => holds(place, repo))} />}
        </Shown>
      )}
    </Stack>
  );
};
