import {
  Button,
  Checkbox,
  Combobox,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
  useCombobox,
  VisuallyHidden,
} from '@mantine/core';
import { SCOPE_MAX } from '@cedarloom/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronsUpDown, Filter } from 'lucide-react';
import { createContext, type KeyboardEvent, type ReactNode, use, useEffect, useRef, useState } from 'react';
import { text } from './message.ts';
import {
  draftOf,
  hiddenOf,
  inScope,
  holds,
  isActive,
  measureQuery,
  type Offer,
  type Option,
  optionsFor,
  ownerOf,
  picked,
  type Scope,
  type ScopeSearch,
  scopeOf,
  searchOf,
  toggleOrg,
  toggleRepo,
  wholeOrgs,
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
  const { scope } = useScope();
  return scope.repos.length === 1 && wholeOrgs(scope).length === 0 ? scope.repos[0] : undefined;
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
// without a repository it hides, and Clear filter, one click from every filtered view.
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
        <Button size="compact-sm" variant="default" onClick={() => choose(EVERYTHING)}>
          {text('ui.filter.clear')}
        </Button>
      </Group>
    )
  );
};

/**
 * A view's items under the scope: `children` gets whether it keeps a reference and whether a filter is on, the filter its
 * options from `refs`, the references of every item, null for one without a repository, and a note above says what the
 * figures count while a filter is on, with the `always` items no filter hides; `refs` is null until the items arrive, while the note
 * names the scope alone.
 */
export const Scoped = ({
  refs,
  always = 0,
  children,
}: {
  refs: readonly (string | null)[] | null;
  always?: number;
  children: (keep: (ref: string | null) => boolean, filtered: boolean) => ReactNode;
}): ReactNode => {
  const { scope } = useScope();
  useOffer({ refs, names: [] });
  const keep = (ref: string | null): boolean => inScope(scope, ref);
  const kept = (refs ?? []).filter(keep).length + always;
  const names = namesOf(scope);
  const cover =
    refs === null
      ? text('ui.filter.narrowed', { names })
      : text('ui.filter.shown', { names, kept, total: refs.length + always });
  return (
    <>
      <FilterNote cover={refs !== null && kept === 0 ? null : cover} hidden={hiddenOf(scope, refs ?? [])} />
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

// The scope in a few words: all, one organization with its known repositories, one repository, or how many.
const labelOf = (scope: Scope, known: readonly string[]): string => {
  const { orgs, repos } = scope;
  const [org] = orgs;
  const [repo] = repos;
  const whole = wholeOrgs(scope);
  if (repo !== undefined && whole.length > 0) {
    const inWhole = known.filter((one) => holds(whole, ownerOf(one))).length;
    return text('ui.filter.repos', { count: repos.length + inWhole });
  }
  if (repo !== undefined) return repos.length === 1 ? repo : text('ui.filter.repos', { count: repos.length });
  if (org === undefined) return text('ui.filter.all');
  return orgs.length === 1
    ? text('ui.filter.org', { org, count: known.filter((one) => holds([org], ownerOf(one))).length })
    : text('ui.filter.orgs', { count: orgs.length });
};

/** Whether the watched repositories, the filter's list beside the view's own, are loading, failed or read. */
export type Listed = 'loading' | 'failed' | 'read';

// An option's check box, a picture only: the option itself is what a pick or a screen reader acts on.
const Mark = ({ checked, indeterminate = false }: { checked: boolean; indeterminate?: boolean }): ReactNode => (
  <Checkbox.Indicator checked={checked} indeterminate={indeterminate} size="xs" aria-hidden />
);

// The view's items of an option, after a space so a screen reader parts them from its name.
const Count = ({ count }: { count: number | null }): ReactNode =>
  count !== null && (
    <>
      {' '}
      <Text span size="xs" c="dimmed" className="filter-count">
        {text('ui.filter.count', { count })}
      </Text>
    </>
  );

// The panel's line while it has no option to show: loading, failed, none yet, or none matching the search.
const Empty = ({ listed, searched }: { listed: Listed; searched: boolean }): ReactNode => {
  if (searched) return <Combobox.Empty>{text('ui.filter.no-match')}</Combobox.Empty>;
  if (listed === 'loading') {
    return (
      <Combobox.Empty>
        <Group gap="xs" justify="center" role="status">
          <Loader size="xs" />
          {text('ui.filter.loading')}
        </Group>
      </Combobox.Empty>
    );
  }
  return <Combobox.Empty>{text('ui.filter.empty')}</Combobox.Empty>;
};

// An organization's option, which picks it whole, checked part way while some of its repositories are picked.
const OrgOption = ({ org, count, draft }: { org: string; count: number | null; draft: Scope }): ReactNode => {
  const whole = holds(draft.orgs, org);
  return (
    <Combobox.Option value={`org:${org}`} aria-selected={whole} className="filter-org">
      <Mark checked={whole} indeterminate={!whole && draft.repos.some((repo) => holds([org], ownerOf(repo)))} />
      <span className="filter-name">{org}</span>
      <Count count={count} />
      <VisuallyHidden component="span">, {text('ui.filter.whole')}</VisuallyHidden>
    </Combobox.Option>
  );
};

// A repository's option under its organization, with Only, which a click sets before the option's own pick.
const RepoOption = ({ option, draft, only }: { option: Option; draft: Scope; only: () => void }): ReactNode => {
  const checked = picked(draft, option.value);
  const org = ownerOf(option.value);
  return (
    <Combobox.Option value={`repo:${option.value}`} aria-selected={checked} className="filter-repo">
      <Mark checked={checked} />
      {/* The organization's part of the name goes unseen under its heading, but a screen reader says it. */}
      <span className="filter-name">
        <VisuallyHidden component="span">{org}/</VisuallyHidden>
        {option.value.slice(org.length + 1)}
      </span>
      <Count count={option.count} />
      <span className="filter-only" aria-hidden onClick={only}>
        {text('ui.filter.only')}
      </span>
    </Combobox.Option>
  );
};

// The panel's list: each organization's option with those of its repositories `search` matches by name or
// organization, else a line why it has none.
const FilterList = ({
  orgs,
  repos,
  search,
  draft,
  only,
  listed,
}: {
  orgs: readonly Option[];
  repos: readonly Option[];
  search: string;
  draft: Scope;
  only: () => void;
  listed: Listed;
}): ReactNode => {
  const rows = orgs.flatMap(({ value: org, count }) => {
    const all = repos.filter(({ value }) => holds([org], ownerOf(value)));
    const named = org.toLowerCase().includes(search);
    const shown = named ? all : all.filter(({ value }) => value.toLowerCase().includes(search));
    if (!named && shown.length === 0) return [];
    const head = <OrgOption key={`org:${org}`} org={org} count={count} draft={draft} />;
    return [head].concat(
      shown.map((option) => <RepoOption key={`repo:${option.value}`} option={option} draft={draft} only={only} />),
    );
  });
  return (
    <Combobox.Options aria-label={text('ui.filter.by')} aria-multiselectable>
      <ScrollArea.Autosize mah="min(50dvh, 22rem)" type="auto" offsetScrollbars>
        {rows.length > 0 ? rows : <Empty listed={listed} searched={search !== ''} />}
      </ScrollArea.Autosize>
    </Combobox.Options>
  );
};

// The button that opens the panel, with the chosen scope in a few words.
const FilterButton = ({ label, active, toggle }: { label: string; active: boolean; toggle: () => void }): ReactNode => (
  <Combobox.Target targetType="button">
    <Button
      className="filter-trigger"
      variant={active ? 'light' : 'default'}
      fullWidth
      justify="space-between"
      leftSection={<Filter size={14} aria-hidden />}
      rightSection={<ChevronsUpDown size={14} aria-hidden />}
      onClick={toggle}
      title={label}
    >
      <span className="filter-label">{label}</span>
    </Button>
  </Combobox.Target>
);

// The panel's foot: the items without a repository, the keys or the limit, Clear and Apply.
const PanelFoot = ({
  unknown,
  tooMany,
  clear,
  apply,
}: {
  unknown: number;
  tooMany: boolean;
  clear: () => void;
  apply: () => void;
}): ReactNode => (
  <Combobox.Footer>
    <Stack gap="xs">
      {unknown > 0 && (
        <Text size="xs" c="dimmed">
          {text('ui.filter.unknown', { count: unknown })}
        </Text>
      )}
      <Text size="xs" c={tooMany ? 'red' : 'dimmed'}>
        {tooMany ? text('ui.filter.most', { count: SCOPE_MAX }) : text('ui.filter.hint')}
      </Text>
      <Group justify="flex-end" gap="xs">
        <Button size="compact-sm" variant="default" onClick={clear}>
          {text('ui.filter.reset')}
        </Button>
        <Button size="compact-sm" disabled={tooMany} onClick={apply}>
          {text('ui.filter.apply')}
        </Button>
      </Group>
    </Stack>
  </Combobox.Footer>
);

// The panel's notes above its list: the view does not honor the filter, or the watched repositories did not load.
const PanelNotes = ({ applies, listed }: { applies: boolean; listed: Listed }): ReactNode => (
  <>
    {!applies && (
      <Text size="xs" c="dimmed" className="filter-unused">
        {text('ui.filter.unused')}
      </Text>
    )}
    {listed === 'failed' && (
      <Text size="xs" c="dimmed" className="filter-unused">
        {text('ui.filter.failed')}
      </Text>
    )}
  </>
);

// The panel's state: the store, the draft it opens on from `scope`, the search, whether the next pick is Only, and the
// pick of an option among the `known` repositories.
const usePanel = (scope: Scope, known: readonly string[]) => {
  const [draft, setDraft] = useState(scope);
  const [query, setQuery] = useState('');
  // Set by Shift+Enter or a click on Only, read by the pick that follows.
  const only = useRef(false);
  const store = useCombobox({
    onDropdownOpen: () => {
      setDraft(draftOf(scope));
      setQuery('');
      store.focusSearchInput();
    },
    onDropdownClose: (source) => {
      store.resetSelectedOption();
      if (source === 'keyboard') store.focusTarget();
    },
  });
  const pick = (value: string): void => {
    const [kind, name = ''] = value.split(/:(.*)/);
    if (only.current) setDraft(kind === 'org' ? { orgs: [name], repos: [] } : { orgs: [], repos: [name] });
    else setDraft(kind === 'org' ? toggleOrg(draft, name) : toggleRepo(draft, name, known));
    only.current = false;
  };
  // Shift+Enter on a highlighted option makes its pick Only; any other key leaves the next pick plain.
  const onKey = (event: KeyboardEvent): void => {
    only.current = event.key === 'Enter' && event.shiftKey && store.getSelectedOptionIndex() >= 0;
  };
  return { store, draft, setDraft, query, setQuery, only, pick, onKey };
};

// Beside the sidebar, the panel opens to the right of its button and shifts to fit the window; in the phone's drawer,
// below it, as wide.
const placementOf = (narrow: boolean) =>
  ({
    position: narrow ? 'bottom-start' : 'right-start',
    offset: narrow ? 4 : 12,
    width: narrow ? 'target' : 340,
    withinPortal: !narrow,
    floatingStrategy: 'fixed',
    middlewares: { flip: true, shift: { padding: 8 } },
    shadow: 'md',
  }) as const;

// The panel's search, which has the focus while it is open; `onKey` sees each key before the search moves or picks.
const PanelSearch = ({
  query,
  setQuery,
  onKey,
}: {
  query: string;
  setQuery: (query: string) => void;
  onKey: (event: KeyboardEvent) => void;
}): ReactNode => (
  <Combobox.Search
    value={query}
    onChange={(event) => setQuery(event.currentTarget.value)}
    onKeyDownCapture={onKey}
    placeholder={text('ui.filter.search')}
    aria-label={text('ui.filter.search')}
  />
);

/**
 * The organization and repository filter of every view: a button with the chosen scope opens a panel that searches the
 * organizations and repositories `offer` names and counts, picks whole organizations or single repositories, and applies
 * them; `applies` says whether the active view honors it, `listed` how the watched repositories' read went, and `narrow`
 * that the panel opens in the phone's drawer.
 */
export const RepoFilter = ({
  offer,
  applies,
  listed,
  narrow,
}: {
  offer: Offer;
  applies: boolean;
  listed: Listed;
  narrow: boolean;
}): ReactNode => {
  const { scope, choose } = useScope();
  const options = optionsFor(offer, scope);
  const known = options.repos.map(({ value }) => value);
  const { store, draft, setDraft, query, setQuery, only, pick, onKey } = usePanel(scope, known);
  const search = query.trim().toLowerCase();
  return (
    <div className="filter" role="group" aria-labelledby="filter-label">
      <span id="filter-label" className="nav-label">
        {text('ui.filter')}
      </span>
      <Combobox store={store} onOptionSubmit={pick} {...placementOf(narrow)}>
        <FilterButton label={labelOf(scope, known)} active={isActive(scope)} toggle={() => store.toggleDropdown()} />
        <Combobox.Dropdown className="filter-panel">
          <PanelSearch query={query} setQuery={setQuery} onKey={onKey} />
          <PanelNotes applies={applies} listed={listed} />
          <FilterList
            orgs={options.orgs}
            repos={options.repos}
            search={search}
            draft={draft}
            only={() => (only.current = true)}
            listed={listed}
          />
          <PanelFoot
            unknown={options.unknown}
            tooMany={draft.repos.length > SCOPE_MAX || draft.orgs.length > SCOPE_MAX}
            clear={() => setDraft(EVERYTHING)}
            apply={() => {
              choose(draft);
              store.closeDropdown();
              store.focusTarget();
            }}
          />
        </Combobox.Dropdown>
      </Combobox>
    </div>
  );
};
