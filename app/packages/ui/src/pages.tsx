import { Tabs } from '@mantine/core';
import { useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import {
  ChartColumn,
  Cog,
  FlaskConical,
  FolderGit2,
  Gauge,
  GitPullRequest,
  HeartPulse,
  House,
  Inbox,
  SquareKanban,
  TrendingUp,
  Workflow,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { text } from './message.ts';
import type { CostSearch, SettingsSearch } from './view-search.ts';

// Whether the repository filter applies: always, or in the view's own tabs named so.
type Filtered = true | readonly string[];

/** A tab of a page: a view with an address of its own, `tab` its `?tab=` where the path has more than one. */
export interface PageTab {
  view: string;
  to:
    | '/tasks'
    | '/history'
    | '/flows'
    | '/flows/runs'
    | '/triggers'
    | '/metrics'
    | '/cost'
    | '/settings'
    | '/accounts'
    | '/plugins';
  tab?: CostSearch['tab'] | SettingsSearch['tab'];
  filtered?: Filtered;
}

/** The groups of the navigation, in the order they show. */
export const PAGE_GROUPS = ['work', 'automate', 'improve', 'system'] as const;

/** Each page of the navigation in its group; one with `tabs` holds a view per tab, the first at the page's own address. */
export interface Page {
  view: string;
  to: '/' | '/inbox' | '/board' | '/pulls' | '/projects' | '/kaizen' | '/bench' | '/health' | PageTab['to'];
  group: (typeof PAGE_GROUPS)[number];
  icon: ReactNode;
  filtered?: Filtered;
  tabs?: readonly PageTab[];
}

export const PAGES: readonly Page[] = [
  { to: '/', view: 'home', group: 'work', filtered: true, icon: <House size={16} aria-hidden /> },
  { to: '/inbox', view: 'inbox', group: 'work', filtered: true, icon: <Inbox size={16} aria-hidden /> },
  { to: '/board', view: 'board', group: 'work', filtered: true, icon: <SquareKanban size={16} aria-hidden /> },
  { to: '/pulls', view: 'pulls', group: 'work', filtered: true, icon: <GitPullRequest size={16} aria-hidden /> },
  {
    to: '/tasks',
    view: 'tasks',
    group: 'work',
    icon: <Gauge size={16} aria-hidden />,
    tabs: [
      { view: 'tasks', to: '/tasks', filtered: true },
      { view: 'history', to: '/history', filtered: true },
    ],
  },
  { to: '/projects', view: 'projects', group: 'work', filtered: true, icon: <FolderGit2 size={16} aria-hidden /> },
  {
    to: '/flows',
    view: 'flows',
    group: 'automate',
    icon: <Workflow size={16} aria-hidden />,
    tabs: [
      { view: 'flows', to: '/flows' },
      { view: 'triggers', to: '/triggers' },
      { view: 'runs', to: '/flows/runs', filtered: true },
    ],
  },
  { to: '/kaizen', view: 'kaizen', group: 'improve', filtered: true, icon: <TrendingUp size={16} aria-hidden /> },
  { to: '/bench', view: 'bench', group: 'improve', filtered: true, icon: <FlaskConical size={16} aria-hidden /> },
  {
    to: '/metrics',
    view: 'measures',
    group: 'improve',
    icon: <ChartColumn size={16} aria-hidden />,
    tabs: [
      { view: 'metrics', to: '/metrics', filtered: true },
      { view: 'cost', to: '/cost', filtered: true },
      { view: 'usage', to: '/cost', tab: 'usage', filtered: true },
      { view: 'groups', to: '/cost', tab: 'groups', filtered: true },
    ],
  },
  { to: '/health', view: 'health', group: 'system', filtered: ['logs'], icon: <HeartPulse size={16} aria-hidden /> },
  {
    to: '/settings',
    view: 'settings',
    group: 'system',
    icon: <Cog size={16} aria-hidden />,
    tabs: [
      { view: 'all', to: '/settings' },
      { view: 'features', to: '/settings', tab: 'features' },
      { view: 'agents', to: '/settings', tab: 'agents' },
      { view: 'guards', to: '/settings', tab: 'guards' },
      { view: 'config', to: '/settings', tab: 'config' },
      { view: 'extensions', to: '/settings', tab: 'extensions' },
      { view: 'accounts', to: '/accounts' },
      { view: 'plugins', to: '/plugins' },
      { view: 'display', to: '/settings', tab: 'display' },
    ],
  },
];

/** Every page, and each tab but the first, which opens with its page: where it leads, its name and icon. */
export const PLACES: readonly (Pick<Page, 'view' | 'to' | 'icon'> & Pick<PageTab, 'tab'>)[] = PAGES.flatMap(
  ({ view, to, icon, tabs = [] }) => [
    { view, to, icon },
    ...tabs.slice(1).map((one) => ({ view: one.view, to: one.to, tab: one.tab, icon })),
  ],
);

// The tab of `tabs` whose own address it is; the last that fits, as a path's tab without ?tab= stands before those with one.
const tabAt = (tabs: readonly PageTab[], pathname: string, tab: string | undefined): PageTab | undefined =>
  tabs.findLast((one) => one.to === pathname && (one.tab === undefined || one.tab === tab));

/** The page the address shows, its open tab where the address is a tab's own, and whether the repository filter applies. */
export const usePage = (): { top: string; page: Page | undefined; open: PageTab | undefined; filtered: boolean } => {
  const pathname = useLocation({ select: (location) => location.pathname });
  const tab = useSearch({ strict: false, select: (search) => search.tab });
  const top = `/${pathname.split('/')[1] ?? ''}`;
  const page = PAGES.find(({ to, tabs = [] }) => [to, ...tabs.map((one) => one.to)].some((path) => path === top));
  const tabs = page?.tabs ?? [];
  const open = tabAt(tabs, pathname, tab);
  // A page of one item, as a task's, falls under the tab of its path.
  const filtered = (open ?? tabAt(tabs, top, tab) ?? page)?.filtered ?? [];
  return { top, page, open, filtered: filtered === true || filtered.some((one) => one === tab) };
};

/** The open view under the tabs of its page; the view alone where its page has none. */
export const PageTabs = ({ children }: { children: ReactNode }): ReactNode => {
  const { page, open } = usePage();
  const navigate = useNavigate();
  if (page?.tabs === undefined || open === undefined) return children;
  const { tabs } = page;
  return (
    // The title stands closer to its tabs, so a page keeps its height on one screen.
    <Tabs
      mt={-12}
      value={open.view}
      onChange={(value) => {
        const picked = tabs.find(({ view }) => view === value);
        if (picked !== undefined) void navigate({ to: picked.to, search: { tab: picked.tab } });
      }}
    >
      <Tabs.List mb="lg">
        {tabs.map(({ view }) => (
          <Tabs.Tab key={view} value={view}>
            {text('ui.view', { view })}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      <Tabs.Panel value={open.view}>{children}</Tabs.Panel>
    </Tabs>
  );
};
