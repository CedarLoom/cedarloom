import { Tabs } from '@mantine/core';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  useLocation,
  useNavigate,
} from '@tanstack/react-router';
import { History, ListTodo, SlidersHorizontal, Stethoscope, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { Config } from './config.tsx';
import { Doctor } from './doctor.tsx';
import { text } from './message.ts';
import { OwnerSteps } from './owner-steps.tsx';
import { Run, Runs } from './runs.tsx';
import { Shortcuts } from './shortcuts.tsx';

// Each tab's path; a run's path falls under its view's tab.
const TABS = [
  { to: '/', view: 'doctor', icon: <Stethoscope size={16} /> },
  { to: '/runs', view: 'runs', icon: <History size={16} /> },
  { to: '/config', view: 'config', icon: <SlidersHorizontal size={16} /> },
  { to: '/steps', view: 'steps', icon: <ListTodo size={16} /> },
  { to: '/shortcuts', view: 'shortcuts', icon: <Zap size={16} /> },
] as const;

const Views = (): ReactNode => {
  const navigate = useNavigate();
  const top = useLocation({ select: ({ pathname }) => `/${pathname.split('/')[1]}` });
  const active = TABS.find(({ to }) => to === top);
  return (
    // Arrow keys move between the tabs without opening each one: a view opened is a history entry and a request.
    <Tabs
      activateTabWithKeyboard={false}
      value={active?.to ?? null}
      onChange={(value) => {
        const tab = TABS.find(({ to }) => to === value);
        if (tab !== undefined) void navigate({ to: tab.to });
      }}
    >
      <Tabs.List>
        {TABS.map(({ to, view, icon }) => (
          <Tabs.Tab key={to} value={to} leftSection={icon}>
            {text('ui.view', { view })}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {active !== undefined && (
        <Tabs.Panel value={active.to} pt="md">
          <Outlet />
        </Tabs.Panel>
      )}
    </Tabs>
  );
};

const root = createRootRouteWithContext<{ client: Api }>()({ component: Views });
const useClient = (): Api => root.useRouteContext({ select: ({ client }) => client });

const runRoute = createRoute({
  getParentRoute: () => root,
  path: '/runs/$id',
  component: () => {
    const { id } = runRoute.useParams();
    return <Run key={id} client={useClient()} id={id} />;
  },
});

const routeTree = root.addChildren([
  createRoute({ getParentRoute: () => root, path: '/', component: () => <Doctor client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/runs', component: () => <Runs client={useClient()} /> }),
  runRoute,
  createRoute({ getParentRoute: () => root, path: '/config', component: () => <Config client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/steps', component: () => <OwnerSteps client={useClient()} /> }),
  createRoute({ getParentRoute: () => root, path: '/shortcuts', component: () => <Shortcuts client={useClient()} /> }),
]);

/** The views by URL, in the browser's history, for the session's `client`; `cedarloom-app` answers each path with the UI. */
export const routerFor = (client: Api) => createRouter({ routeTree, context: { client } });

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof routerFor>;
  }
}
