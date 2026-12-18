import { Button, CheckIcon, Group, MultiSelect, Stack, Text } from '@mantine/core';
import { SCOPE_MAX } from '@cedarloom/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Filter } from 'lucide-react';
import { createContext, type ReactNode, use, useEffect } from 'react';
import { text } from './message.ts';
import {
  hiddenOf,
  inScope,
  isActive,
  measureQuery,
  type Offer,
  type Option,
  optionsFor,
  type Scope,
  type ScopeSearch,
  scopeOf,
  searchOf,
  withOrgs,
} from './repo-filter.ts';

// The last chosen scope as a query string, the default of a page opened without one.
const STORED = 'cedarloom.scope';

/** Puts the last chosen scope into an address that names none, before the router reads it. */
export const restoreScope = (location: Location, history: History, storage: Storage): void => {
  const url = new URL(location.href);
  const stored = new URLSearchParams(storage.getItem(STORED) ?? '');
  if (url.searchParams.has('org') || url.searchParams.has('repo') || stored.size === 0) return;
  for (const [key, value] of stored) url.searchParams.set(key, value);
  history.replaceState(history.state, '', url);
};

/** The scope of the address, and its change, which the address and the next page's default keep. */
const useScope = (): { scope: Scope; choose: (scope: Scope) => void } => {
  const scope = scopeOf(useSearch({ strict: false }));
  const navigate = useNavigate();
  const choose = (next: Scope): void => {
    const search = searchOf(next);
    localStorage.setItem(
      STORED,
      new URLSearchParams(
        Object.entries(search).filter((entry): entry is [string, string] => entry[1] !== undefined),
      ).toString(),
    );
    void navigate({ to: '.', search: (prev: ScopeSearch) => ({ ...prev, ...search }) });
  };
  return { scope, choose };
};

/** Whether the scope keeps a reference, for a part of a view outside its `Scoped`. */
export const useInScope = (): ((ref: string) => boolean) => {
  const { scope } = useScope();
  return (ref) => inScope(scope, ref);
};

/** The one repository the scope keeps, where it keeps exactly one and no organization. */
export const useScopedRepo = (): string | undefined => {
  const { repos } = useScope().scope;
  // The scope's repositories already lie within its organizations, and both narrow, so one repository is all it keeps.
  return repos.length === 1 ? repos[0] : undefined;
};

/** The scope as the query of the server's measures. */
export const useMeasureQuery = (): ReturnType<typeof measureQuery> => measureQuery(useScope().scope);

const EVERYTHING: Scope = { orgs: [], repos: [] };

/** Where a view offers the references of its items, so the filter offers their organizations and repositories. */
export const OfferContext = createContext<(offer: Offer | null) => void>(() => undefined);

// A list of names kept as one string, so an effect sees a new answer with the same names as no change.
const listOf = (key: string): string[] => (key === '' ? [] : key.split(' '));

// Offers `refs` and `names` while the view shows; the references without a repository go as their number, as the
// options only count them.
const useOffer = ({ refs, names }: Offer): void => {
  const set = use(OfferContext);
  const known = refs?.filter((ref) => ref !== null) ?? null;
  const refsKey = known?.join(' ') ?? null;
  const unknown = (refs?.length ?? 0) - (known?.length ?? 0);
  const namesKey = names.join(' ');
  useEffect(() => {
    const offered = refsKey === null ? null : [...listOf(refsKey), ...Array.from({ length: unknown }, () => null)];
    set({ refs: offered, names: listOf(namesKey) });
    return () => set(null);
  }, [set, refsKey, unknown, namesKey]);
};

// While a filter is on, the note above a view: what its figures `cover`, or with null that nothing matches, how many items
// without a repository it hides, and Clear filter.
const FilterNote = ({ cover, hidden }: { cover: string | null; hidden: number }): ReactNode => {
  const { scope, choose } = useScope();
  return (
    isActive(scope) && (
      <Group className="filter-note" gap="xs" mb="md" wrap="nowrap">
        <Filter size={14} aria-hidden />
        <Text size="sm">
          {cover ?? text('ui.filter.none')}
          {hidden > 0 && ` ${text('ui.filter.hidden', { count: hidden })}`}
        </Text>
        {cover === null && (
          <Button size="compact-sm" variant="default" onClick={() => choose(EVERYTHING)}>
            {text('ui.filter.clear')}
          </Button>
        )}
      </Group>
    )
  );
};

/**
 * A view's items under the scope: `children` gets whether it keeps a reference and whether a filter is on, the filter its
 * options from `refs`, the references of every item, null for one without a repository, and a note above says what the
 * figures count while a filter is on, with the `always` items no filter hides.
 */
export const Scoped = ({
  refs,
  always = 0,
  children,
}: {
  refs: readonly (string | null)[];
  always?: number;
  children: (keep: (ref: string | null) => boolean, filtered: boolean) => ReactNode;
}): ReactNode => {
  const { scope } = useScope();
  useOffer({ refs, names: [] });
  const keep = (ref: string | null): boolean => inScope(scope, ref);
  const kept = refs.filter(keep).length + always;
  return (
    <>
      <FilterNote
        cover={
          kept === 0 ? null : text('ui.filter.shown', { names: namesOf(scope), kept, total: refs.length + always })
        }
        hidden={hiddenOf(scope, refs)}
      />
      {children(keep, isActive(scope))}
    </>
  );
};

/**
 * A view whose figures the server narrows to the scope: the filter offers the repositories it `names`, counted by
 * `refs`, the references of its items, or null where it has none per repository; with a filter on, the server sends
 * only the scope's items, so the options go without counts and the note says the figures cover the scope.
 */
export const ServerScoped = ({
  names,
  refs,
  matched,
  children,
}: {
  names: readonly string[];
  refs: readonly string[] | null;
  matched?: boolean | undefined;
  children: ReactNode;
}): ReactNode => {
  const { scope } = useScope();
  useOffer({ refs: isActive(scope) ? null : refs, names });
  const hasMatch = matched ?? names.some((name) => inScope(scope, name));
  return (
    <>
      <FilterNote cover={hasMatch ? text('ui.filter.narrowed', { names: namesOf(scope) }) : null} hidden={0} />
      {children}
    </>
  );
};

const namesOf = ({ orgs, repos }: Scope): string => [...orgs, ...repos].join(', ');

interface Choosing {
  filter: 'org' | 'repo';
  options: Option[];
  value: string[];
  choose: (value: string[]) => void;
}

const Picker = ({ filter, options, value, choose }: Choosing): ReactNode => {
  const counts = new Map(options.map((option) => [option.value, option.count]));
  return (
    <MultiSelect
      label={text('ui.filter.by', { filter })}
      placeholder={value.length === 0 ? text('ui.filter.all', { filter }) : undefined}
      data={options.map((option) => option.value)}
      value={value}
      onChange={choose}
      searchable
      size="sm"
      maxValues={SCOPE_MAX}
      description={value.length >= SCOPE_MAX ? text('ui.filter.most', { count: SCOPE_MAX }) : undefined}
      comboboxProps={{ width: 'max-content', position: 'bottom-start' }}
      renderOption={({ option, checked = false }) => {
        const count = counts.get(option.value) ?? null;
        return (
          <Group gap="xs" wrap="nowrap" w="100%">
            {checked ? <CheckIcon size={10} /> : <span className="filter-check" />}
            <span className="filter-name">{option.label}</span>
            {count !== null && (
              <Text span size="xs" c="dimmed">
                {text('ui.filter.count', { count })}
              </Text>
            )}
          </Group>
        );
      }}
    />
  );
};

// A filter the data leaves one value of, as text: there is nothing to choose.
const Fixed = ({ filter, value }: { filter: 'org' | 'repo'; value: string }): ReactNode => (
  <Stack gap={0}>
    <Text size="sm" fw={500}>
      {text('ui.filter.by', { filter })}
    </Text>
    <Text size="sm" c="dimmed">
      {value}
    </Text>
  </Stack>
);

// A picker while there is a choice or a chosen value; one value as text; none without data.
const FilterOf = ({ filter, options, value, choose }: Choosing): ReactNode => {
  if (options.length > 1 || value.length > 0) {
    return <Picker filter={filter} options={options} value={value} choose={choose} />;
  }
  const [only] = options;
  return only !== undefined && filter === 'repo' ? <Fixed filter={filter} value={only.value} /> : null;
};

/**
 * The organization and repository filter of every view: its options are those `offer` names and counts; on a view it
 * does not apply to, it shows the chosen scope as text.
 */
export const RepoFilter = ({ offer, applies }: { offer: Offer; applies: boolean }): ReactNode => {
  const { scope, choose } = useScope();
  const options = optionsFor(offer, scope);
  return (
    <div className="filter" role="group" aria-labelledby="filter-label">
      <span id="filter-label" className="nav-label">
        {text('ui.filter')}
      </span>
      <Stack className="filter-fields" gap="xs">
        {applies ? (
          <>
            <FilterOf
              filter="org"
              options={options.orgs}
              value={scope.orgs}
              choose={(orgs) => choose(withOrgs(scope, orgs))}
            />
            <FilterOf
              filter="repo"
              options={options.repos}
              value={scope.repos}
              choose={(repos) => choose({ ...scope, repos })}
            />
            {options.repos.length === 0 && !isActive(scope) && (
              <Text size="sm" c="dimmed">
                {text('ui.filter.all', { filter: 'repo' })}
              </Text>
            )}
            {options.unknown > 0 && (
              <Text size="sm" c="dimmed">
                {text('ui.filter.unknown', { count: options.unknown })}
              </Text>
            )}
          </>
        ) : (
          <Text size="sm" c={isActive(scope) ? 'var(--cl-ink)' : 'dimmed'}>
            {isActive(scope) ? namesOf(scope) : text('ui.filter.all', { filter: 'repo' })}
          </Text>
        )}
        {isActive(scope) && (
          <Button size="compact-sm" variant="default" onClick={() => choose(EVERYTHING)}>
            {text('ui.filter.clear')}
          </Button>
        )}
      </Stack>
    </div>
  );
};
