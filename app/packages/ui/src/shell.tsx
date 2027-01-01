import './views.css';
import { Burger, Drawer, Text, Title } from '@mantine/core';
import {
  createRootRouteWithContext,
  Link,
  Outlet,
  retainSearchParams,
  useLocation,
  useNavigate,
  useParams,
  useRouter,
} from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Bug, Cog, Heart, Puzzle, Sparkles } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { type Api, api, nothingWhile, staleCsrf } from './api.ts';
import { useAttentionCount } from './attention.tsx';
import { Carrying } from './carried-change.tsx';
import { CliCompatBanner } from './cli-compat.tsx';
import {
  FrameSlots,
  InCalm,
  InNote,
  LostContext,
  PageNote,
  StatusLine,
  unansweredLeft,
  useLostSince,
} from './frame.tsx';
import type { PaletteCommand } from './command-palette.ts';
import { CommandPalette } from './command-palette.tsx';
import { usePaletteActions } from './palette-actions.tsx';
import { usePaletteEntities } from './palette-entities.tsx';
import { CountBadge } from './count-badge.tsx';
import { reportMetrics } from './client-metrics.ts';
import { ClientContext, ReadOnlyContext } from './client-context.ts';
import {
  APP_REPO_URL,
  bugReportInfo,
  detectOs,
  issueUrl,
  LinksContext,
  linksOf,
  releaseNotesUrl,
} from './github-page.ts';
import { Outbox } from './outbox.tsx';
import { type Answer, dataOf, Shown, useAnswer } from './load.tsx';
import { NARROW, useMediaQuery } from './media-query.ts';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { type Page, PAGE_GROUPS, PAGES, PageTabs, PLACES, usePage } from './pages.tsx';
import { TOPICS } from './settings-topics.ts';
import { type Offer, type ScopeSearch, scopeOf, searchOf } from './repo-filter.ts';
import { OfferContext, RepoFilter } from './repo-scope.tsx';
import { useTheme, useThemeToggle } from './theme-switch.tsx';
import { Trying } from './try-change.tsx';
import { BrandMark } from './brand-mark.tsx';
import { AccountsToolbar } from './accounts-slot.tsx';
import { ProjectsToolbar } from './extension-slot.tsx';
import { TopBar } from './top-bar.tsx';
import { FreeColumn } from './free-now.tsx';
import { useWatcherLight } from './use-watcher.ts';
import { listedOf, useWatchedRepos, type WatchedRepos } from './watched-repos.ts';
import { WatcherEvents } from './watcher-events.tsx';
import { Clock } from './when.tsx';

// The CedarLoom site's page on giving money to the project.
const SUPPORT_URL = 'https://cedarloom.github.io/sponsor';

// The Inbox link with its count badge of fixed width.
const InboxLink = ({
  client,
  icon,
  picked,
}: {
  client: Api;
  icon: ReactNode;
  picked?: (() => void) | undefined;
}): ReactNode => {
  const count = useAttentionCount(client);
  return (
    <Link to="/inbox" onClick={picked}>
      {icon}
      {text('ui.view', { view: 'inbox' })} <CountBadge count={count} />
    </Link>
  );
};

/** A view of an approved extension, as the navigation links it. */
interface ExtensionLink {
  id: string;
  view: string;
}

// A page's link, marked as the current page on each of its tabs, Home's only on its own path. `picked` runs on a click.
const PageLink = ({
  client,
  page: { to, view, icon },
  picked,
}: {
  client: Api | null;
  page: Page;
  picked?: (() => void) | undefined;
}): ReactNode => {
  const { page } = usePage();
  if (view === 'inbox' && client !== null) return <InboxLink client={client} icon={icon} picked={picked} />;
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === '/' }}
      aria-current={page?.to === to ? 'page' : undefined}
      onClick={picked}
    >
      {icon}
      {text('ui.view', { view })}
    </Link>
  );
};

// The pages by group, then the extensions' views in their own.
const Nav = ({
  client,
  extensions,
  picked,
}: {
  client: Api | null;
  extensions: readonly ExtensionLink[];
  picked?: (() => void) | undefined;
}): ReactNode => {
  const groups: { group: string; links: ReactNode }[] = PAGE_GROUPS.map((group) => ({
    group,
    links: PAGES.filter((page) => page.group === group).map((page) => (
      <li key={page.to}>
        <PageLink client={client} page={page} picked={picked} />
      </li>
    )),
  }));
  if (extensions.length > 0)
    groups.push({
      group: 'extensions',
      links: extensions.map(({ id, view }) => (
        <li key={`${id}/${view}`}>
          <Link to="/x/$id/$view" params={{ id, view }} onClick={picked}>
            <Puzzle size={16} aria-hidden />
            {view} <span className="nav-extension">{id}</span>
          </Link>
        </li>
      )),
    });
  return (
    <nav className="nav" aria-label={text('ui.nav')}>
      {groups.map(({ group, links }) => (
        <div key={group} className="nav-group" role="group" aria-labelledby={`nav-${group}`}>
          <span id={`nav-${group}`} className="nav-label">
            {text('ui.nav.group', { group })}
          </span>
          <ul>{links}</ul>
        </div>
      ))}
    </nav>
  );
};

// The views of the approved extensions without a slot. A list that fails, as with a CLI without `ext`, shows no group: the app reads
// CLIs without extensions too, and an extension's view by its address shows the refusal.
const useExtensionLinks = (client: Api | null): ExtensionLink[] => {
  const listed = dataOf(
    useAnswer(['extensions'], client === null ? null : () => client.GET('/api/extensions')).answered,
  );
  return (listed ?? [])
    .filter(({ approved }) => approved)
    .flatMap(({ id, views }) => views.filter(({ slot }) => slot === undefined).map(({ name }) => ({ id, view: name })));
};

export type Session = () => Promise<Answer<{ csrf: string; readOnly: boolean }>>;

const WatchedContext = createContext<WatchedRepos | null>(null);
export const useWatched = (): WatchedRepos => {
  const watched = use(WatchedContext);
  if (watched === null) throw new Error('A view renders only in an open session.');
  return watched;
};

// The session, the client that reaches the server with its CSRF value once it opens, and the watched repositories and
// their names.
const useSession = (session: Session) => {
  const queries = useQueryClient();
  // Set once the server refused the CSRF value: from then on the session is read again for the cookie, while the views
  // keep their state and the refused write can be sent again.
  const renewing = useRef(false);
  const opened = useAnswer(['session'], () => (renewing.current ? api().GET('/api/session') : session()));
  const csrf = dataOf(opened.answered)?.csrf;
  const renew = useCallback(() => {
    renewing.current = true;
    void queries.invalidateQueries({ queryKey: ['session'] });
  }, [queries]);
  const client = useMemo(() => {
    if (csrf === undefined) return null;
    const made = api({ 'x-cedarloom-csrf': csrf });
    made.use(
      staleCsrf(renew),
      nothingWhile(() => unansweredLeft(queries)),
    );
    return made;
  }, [csrf, renew, queries]);
  const router = useRouter();
  useEffect(() => (client === null ? undefined : reportMetrics(client, router)), [client, router]);
  const watched = useWatchedRepos(client);
  return { opened, client, watched, repos: dataOf(watched.answered)?.repos.map(({ repo }) => repo) ?? [] };
};

// The top bar, only its menu button until the session opens.
const SessionTopBar = ({
  session: { client, watched },
  palette,
  menu,
}: {
  session: ReturnType<typeof useSession>;
  palette: { opened: boolean; open: () => void };
  menu: (node: HTMLElement | null) => void;
}): ReactNode => (
  <TopBar client={client} watched={watched} menu={menu} paletteOpen={palette.opened} onOpenPalette={palette.open} />
);

// The toolbar of the view that has one, once the session opens.
const PageToolbar = ({
  session: { client },
  Toolbar,
}: {
  session: ReturnType<typeof useSession>;
  Toolbar: (typeof TOOLBARS)[string];
}): ReactNode => Toolbar !== undefined && client !== null && <Toolbar client={client} />;

// The views of an open session, which share its client and the watched repositories.
const Views = ({ opened, client, watched }: ReturnType<typeof useSession>): ReactNode => (
  <Shown {...opened}>
    {({ readOnly }) => (
      <ClientContext value={client}>
        <WatchedContext value={watched}>
          {client !== null && (
            <InNote>
              <CliCompatBanner client={client} />
            </InNote>
          )}
          {readOnly && (
            <InCalm>
              <Text size="sm" c="dimmed">
                {text('ui.read-only')}
              </Text>
            </InCalm>
          )}
          {client !== null && (
            <Trying client={client}>
              <PageTabs>
                <Outlet />
              </PageTabs>
            </Trying>
          )}
        </WatchedContext>
      </ClientContext>
    )}
  </Shown>
);

// The first stop of Tab, which moves the focus to `main`.
const Skip = ({ main }: { main: RefObject<HTMLElement | null> }): ReactNode => (
  <a
    className="skip"
    href="#main"
    onClick={(event) => {
      event.preventDefault();
      main.current?.focus();
    }}
  >
    {text('ui.skip')}
  </a>
);

// On a phone, the button in the top bar's `slot` that opens `side` in a drawer, inside the shell so its styles hold and
// outside the bar, which would confine it. A pick moves the focus to `main`, a close back to the button.
const PhoneMenu = ({
  slot,
  side,
  main,
}: {
  slot: HTMLElement | null;
  side: (picked: () => void) => ReactNode;
  main: RefObject<HTMLElement | null>;
}): ReactNode => {
  const [drawn, setDrawn] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  return (
    <>
      {slot !== null &&
        createPortal(
          <Burger
            ref={menu}
            className="menu"
            opened={drawn}
            onClick={() => setDrawn(true)}
            aria-label={text('ui.nav.open')}
            aria-expanded={drawn}
          />,
          slot,
        )}
      <Drawer
        opened={drawn}
        onClose={() => {
          setDrawn(false);
          menu.current?.focus();
        }}
        title={text('ui.title')}
        size="xs"
        withinPortal={false}
        returnFocus={false}
        closeButtonProps={{ 'aria-label': text('ui.nav.close') }}
      >
        <div className="drawer-side">
          {side(() => {
            setDrawn(false);
            main.current?.focus();
          })}
        </div>
      </Drawer>
    </>
  );
};

// The mark and the name atop the navigation.
const Brand = (): ReactNode => (
  <Text className="brand">
    <BrandMark />
    {text('ui.title')}
  </Text>
);

// The toolbar slot of each view that has one, by its path.
const TOOLBARS: Partial<Record<string, (props: { client: Api }) => ReactNode>> = {
  '/projects': ProjectsToolbar,
  '/accounts': AccountsToolbar,
};

// The view's heading, and the toolbar of the view where it has one.
const PageHeader = ({ title, toolbar }: { title: string; toolbar: ReactNode }): ReactNode => (
  <div className="page-header">
    <Title order={1} size="h2">
      {title}
    </Title>
    {toolbar}
  </div>
);

const GitHubMark = (): ReactNode => (
  <svg width={16} height={16} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>
);

// Sidebar footer links: the GitHub repo, supporting the project, installed version next to What's new, and Report a bug.
const SideLinks = ({
  version,
  notesUrl,
  bugUrl,
}: {
  version: string | null;
  notesUrl: string;
  bugUrl: string;
}): ReactNode => (
  <nav className="side-links" aria-label={text('ui.nav.group', { group: 'links' })}>
    <a href={APP_REPO_URL} target="_blank" rel="noreferrer" className="side-link">
      <GitHubMark />
      {text('ui.sidebar.link', { link: 'repo' })}
    </a>
    <a href={SUPPORT_URL} target="_blank" rel="noreferrer" className="side-link">
      <Heart size={16} aria-hidden />
      {text('ui.sidebar.link', { link: 'support' })}
    </a>
    <div className="side-version">
      <span className="side-version-num">{version === null ? '\u00a0' : `v${version.replace(/^v/, '')}`}</span>
      <a href={notesUrl} target="_blank" rel="noreferrer" className="side-whats-new">
        <Sparkles size={14} aria-hidden />
        {text('ui.sidebar.link', { link: 'releases' })}
      </a>
    </div>
    <a href={bugUrl} target="_blank" rel="noreferrer" className="side-action">
      <Bug size={16} aria-hidden />
      {text('ui.sidebar.link', { link: 'bug' })}
    </a>
  </nav>
);

const isPaletteKey = (event: KeyboardEvent, mac: boolean): boolean => {
  if (event.isComposing || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return false;
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
};

// Global Cmd+K (macOS) / Ctrl+K (other) shortcut to toggle the command palette without stacking over open modals.
const usePaletteShortcut = (opened: boolean, toggle: () => void): void => {
  useEffect(() => {
    const mac = detectOs() === 'macOS';
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isPaletteKey(event, mac)) return;
      if (!opened && document.querySelector('[aria-modal="true"]') !== null) return;
      event.preventDefault();
      toggle();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [opened, toggle]);
};

// After a view change, moves focus to the main landmark so the next Tab starts there.
const useMainFocus = (shownView: string): RefObject<HTMLElement | null> => {
  const main = useRef<HTMLElement>(null);
  const shown = useRef(shownView);
  useEffect(() => {
    if (shown.current === shownView) return;
    shown.current = shownView;
    main.current?.focus();
  }, [shownView]);
  return main;
};

const linkCommands = (bugUrl: string, notesUrl: string): PaletteCommand[] => {
  const group = text('ui.palette.group', { group: 'links' });
  return [
    {
      id: 'action:bug',
      label: text('ui.sidebar.link', { link: 'bug' }),
      group,
      kind: 'action',
      keywords: text('ui.palette.keywords', { link: 'bug' }),
      icon: <Bug size={16} aria-hidden />,
      href: bugUrl,
    },
    {
      id: 'action:releases',
      label: text('ui.sidebar.link', { link: 'releases' }),
      group,
      kind: 'view',
      keywords: text('ui.palette.keywords', { link: 'releases' }),
      icon: <Sparkles size={16} aria-hidden />,
      href: notesUrl,
    },
    {
      id: 'action:repo',
      label: text('ui.sidebar.link', { link: 'repo' }),
      group,
      kind: 'view',
      keywords: text('ui.palette.keywords', { link: 'repo' }),
      icon: <GitHubMark />,
      href: APP_REPO_URL,
    },
    {
      id: 'action:support',
      label: text('ui.sidebar.link', { link: 'support' }),
      group,
      kind: 'view',
      keywords: text('ui.palette.keywords', { link: 'support' }),
      icon: <Heart size={16} aria-hidden />,
      href: SUPPORT_URL,
    },
  ];
};

// The views and the topics of Settings, as the command palette opens them.
const viewCommands = (navigate: ReturnType<typeof useNavigate>): PaletteCommand[] => {
  const viewGroup = text('ui.palette.group', { group: 'views' });
  return [
    ...PLACES.map(({ to, tab, view, icon }) => ({
      id: `view:${to}${tab === undefined ? '' : `?tab=${tab}`}`,
      label: text('ui.view', { view }),
      group: viewGroup,
      kind: 'view' as const,
      icon,
      navigates: true,
      run: () => void navigate({ to, search: { tab } }),
    })),
    ...TOPICS.map((topic) => ({
      id: `view:/settings/${topic}`,
      label: text('ui.settings.topic', { topic }),
      group: viewGroup,
      kind: 'view' as const,
      keywords: topic === 'computer' ? text('ui.palette.keywords', { link: 'display' }) : undefined,
      icon: <Cog size={16} aria-hidden />,
      navigates: true,
      run: () => void navigate({ to: '/settings/$topic', params: { topic } }),
    })),
  ];
};

// Navigation, actions and external link commands shown in the command palette.
const usePaletteCommands = (
  extensions: readonly ExtensionLink[],
  bugUrl: string,
  notesUrl: string,
): PaletteCommand[] => {
  const navigate = useNavigate();
  const theme = useThemeToggle();
  return useMemo(() => {
    const extGroup = text('ui.nav.group', { group: 'extensions' });
    return [
      ...viewCommands(navigate),
      ...extensions.map(({ id, view }) => ({
        id: `ext:${id}/${view}`,
        label: `${view} (${id})`,
        group: extGroup,
        kind: 'view' as const,
        icon: <Puzzle size={16} aria-hidden />,
        navigates: true,
        run: () => void navigate({ to: '/x/$id/$view', params: { id, view } }),
      })),
      {
        id: 'action:theme',
        label: text('ui.theme', { scheme: theme.other }),
        group: text('ui.palette.group', { group: 'actions' }),
        kind: 'action',
        keywords: text('ui.palette.keywords', { link: 'theme' }),
        icon: theme.icon,
        shortcut: 't',
        run: theme.toggle,
      },
      ...linkCommands(bugUrl, notesUrl),
    ];
  }, [bugUrl, extensions, navigate, notesUrl, theme]);
};

const useFooterLinks = (watched: WatchedRepos): { version: string | null; notesUrl: string; bugUrl: string } => {
  const compat = dataOf(useAnswer<components['schemas']['CliCompat']>(['cli-compat'], null).answered);
  return {
    version: compat?.app ?? null,
    notesUrl: releaseNotesUrl(compat?.app),
    bugUrl: issueUrl(bugReportInfo(compat, useWatcherLight(watched, Date.now()) ?? 'unknown')),
  };
};

// A project's page heads itself with the project's name, under its way back, so the shell gives it no heading.
const headingOf = (page: Page | undefined, repo: string | undefined, title: string): string | null =>
  page?.to === '/projects' && repo !== undefined ? null : title;

const useShellRoute = () => {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { top, page, open, filtered } = usePage();
  const { view, owner, repo, number } = useParams({ strict: false });
  // A page's tabs keep the focus as they switch.
  const main = useMainFocus(page?.to ?? pathname);
  const title =
    page === undefined ? (view ?? text('ui.view.missing', { part: 'title' })) : text('ui.view', { view: page.view });
  // A page's first tab opens with the page, so it goes by the page's name.
  const tab =
    page === undefined || open === undefined || open === page.tabs?.[0] ? title : text('ui.view', { view: open.view });
  const project = [owner, repo].filter((part) => part !== undefined).join('/');
  const item = number === undefined ? project : `${project}#${number}`;
  const tabTitle = [item, tab, text('ui.title')].filter((part) => part !== '').join(' · ');
  useEffect(() => {
    document.title = tabTitle;
  }, [tabTitle]);
  return { filtered, main, title: headingOf(page, repo, title), Toolbar: TOOLBARS[top] };
};

const usePaletteControl = (extensions: readonly ExtensionLink[], footer: { bugUrl: string; notesUrl: string }) => {
  const [opened, setOpened] = useState(false);
  const toggle = useCallback(() => setOpened((current) => !current), []);
  usePaletteShortcut(opened, toggle);
  const commands = usePaletteCommands(extensions, footer.bugUrl, footer.notesUrl);
  return { opened, open: () => setOpened(true), close: () => setOpened(false), commands };
};

type PaletteControl = ReturnType<typeof usePaletteControl>;

// The palette with the actions and items of the open session; what needs the owner and what fits the view come first.
const SessionPalette = ({
  client,
  watched,
  palette,
}: {
  client: Api;
  watched: WatchedRepos;
  palette: PaletteControl;
}): ReactNode => {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { actions, fitting } = usePaletteActions(client, watched, palette.opened, pathname);
  const { projects, entities, needed } = usePaletteEntities(client, watched, palette.opened);
  return (
    <CommandPalette
      opened={palette.opened}
      onClose={palette.close}
      // Projects precede actions so a repository query wins matchScore ties over "Pause <repo>"; each group caps at 4 rows.
      commands={[...palette.commands, ...projects, ...actions, ...entities]}
      fitting={[...needed, ...fitting]}
    />
  );
};

// The palette of views and links alone until a session opens.
const ShellPalette = ({
  session: { client, watched },
  palette,
}: {
  session: ReturnType<typeof useSession>;
  palette: PaletteControl;
}): ReactNode =>
  client === null ? (
    <CommandPalette opened={palette.opened} onClose={palette.close} commands={palette.commands} fitting={[]} />
  ) : (
    <SessionPalette client={client} watched={watched} palette={palette} />
  );

// The sidebar: desktop renders a pinned brand and filter, scrollable nav and pinned footer; a phone has a drawer alone,
// which the top bar's button opens.
const Sidebar = ({
  narrow,
  slot,
  nav,
  filter,
  footer,
  main,
}: {
  narrow: boolean;
  slot: HTMLElement | null;
  nav: (picked?: () => void) => ReactNode;
  filter: ReactNode;
  footer: { version: string | null; notesUrl: string; bugUrl: string };
  main: RefObject<HTMLElement | null>;
}): ReactNode => {
  const links = <SideLinks {...footer} />;
  if (narrow) {
    return (
      <PhoneMenu
        slot={slot}
        side={(picked) => (
          <>
            {filter}
            {nav(picked)}
            <div className="drawer-footer">{links}</div>
          </>
        )}
        main={main}
      />
    );
  }
  return (
    <header className="side">
      <Brand />
      <div className="side-filter">{filter}</div>
      <div className="side-scroll">{nav()}</div>
      <div className="side-footer">{links}</div>
    </header>
  );
};

// The view under its title and fixed line, and the status line at the end of the window.
const Content = ({
  main,
  title,
  Toolbar,
  offer,
  opened,
  lost,
}: {
  main: RefObject<HTMLElement | null>;
  title: string | null;
  Toolbar: (typeof TOOLBARS)[string];
  offer: (next: Offer | null) => void;
  opened: ReturnType<typeof useSession>;
  /** Since when the app does not answer. */
  lost: number | null;
}): ReactNode => {
  const [note, setNote] = useState<HTMLElement | null>(null);
  const [undo, setUndo] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ note, undo }), [note, undo]);
  // A flow's drawing keeps the window's width.
  const drawing = useLocation({ select: ({ pathname }) => pathname === '/flows' });
  return (
    <FrameSlots value={slots}>
      <main id="main" tabIndex={-1} ref={main} data-drawing={drawing || undefined}>
        {title !== null && <PageHeader title={title} toolbar={<PageToolbar session={opened} Toolbar={Toolbar} />} />}
        <PageNote since={lost} ref={setNote} />
        <OfferContext value={offer}>
          <Carrying>
            <Views {...opened} />
          </Carrying>
        </OfferContext>
      </main>
      <StatusLine undoRef={setUndo} outbox={<Outbox client={opened.client} lost={lost !== null} />} />
    </FrameSlots>
  );
};

// The shell: the sidebar with views, filter and footer links, the top bar, command palette, and the active view.
const Shell = (): ReactNode => {
  useTheme();
  const opened = useSession(root.useRouteContext({ select: (context) => context.session }));
  const { filtered, main, title, Toolbar } = useShellRoute();
  const [offer, setOffer] = useState<Offer | null>(null);
  const narrow = useMediaQuery(NARROW);
  const [menuSlot, setMenuSlot] = useState<HTMLElement | null>(null);
  const lost = useLostSince();
  const extensions = useExtensionLinks(opened.client);
  const footer = useFooterLinks(opened.watched);
  const palette = usePaletteControl(extensions, footer);
  const pages = dataOf(opened.watched.answered)?.pages;
  const links = useMemo(() => linksOf(pages ?? {}), [pages]);
  const sideNav = (picked?: () => void): ReactNode => (
    <Nav client={opened.client} extensions={extensions} picked={picked} />
  );
  const filter = (
    <RepoFilter
      offer={{ refs: offer?.refs ?? null, names: [...opened.repos, ...(offer?.names ?? [])] }}
      applies={filtered}
      listed={listedOf(opened.watched)}
      narrow={narrow}
    />
  );
  return (
    <Clock now={Date.now}>
      <ReadOnlyContext value={dataOf(opened.opened.answered)?.readOnly ?? true}>
        <LinksContext value={links}>
          <div className="shell">
            <Skip main={main} />
            <Sidebar narrow={narrow} slot={menuSlot} nav={sideNav} filter={filter} footer={footer} main={main} />
            <LostContext value={lost !== null}>
              <div className="column">
                {opened.client !== null && <WatcherEvents />}
                <SessionTopBar session={opened} palette={palette} menu={setMenuSlot} />
                {opened.client !== null && <FreeColumn client={opened.client} watched={opened.watched} />}
                <Content main={main} title={title} Toolbar={Toolbar} offer={setOffer} opened={opened} lost={lost} />
              </div>
            </LostContext>
            <ShellPalette session={opened} palette={palette} />
          </div>
        </LinksContext>
      </ReadOnlyContext>
    </Clock>
  );
};

// The filter's scope stays in the address from view to view, so a link to a view shares it.
export const root = createRootRouteWithContext<{ session: Session }>()({
  component: Shell,
  validateSearch: (search: Record<string, unknown>): ScopeSearch => searchOf(scopeOf(search)),
  search: { middlewares: [retainSearchParams(['org', 'repo'])] },
});
