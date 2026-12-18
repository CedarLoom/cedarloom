import './flows.css';
import { Badge, Box, Button, Group, Stack, Text } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { cloneQuery } from './config-clone.ts';
import { FlowDiagram } from './flow-diagram.tsx';
import { openGateCount, runsByStep } from './flow-layout.ts';
import { DefinitionPanel, ExtensionChecks, NeedsYouDrawer, StepSelection, TemplateList } from './flow-panels.tsx';
import { type Answered, dataOf, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { FLOWS_TABS, type FlowsSearch } from './view-search.ts';
import { ViewTabs } from './view-tabs.tsx';
import type { WatchedRepos } from './watched-repos.ts';

type RunList = components['schemas']['RunList'];
type FlowShowResult = components['schemas']['FlowShowResult'];
type FlowList = components['schemas']['FlowList'];

const REFRESH_MS = 60_000;

const CloneSelect = ({ watched, clone }: { watched: WatchedRepos; clone: string | undefined }): ReactNode => {
  const navigate = useNavigate();
  const names = (dataOf(watched.answered)?.repos ?? []).filter((r) => r.clone !== null).map((r) => r.repo);
  const current = names.find((r) => r.toLowerCase() === clone?.toLowerCase()) ?? clone ?? '';
  const options = ['', ...(current === '' || names.includes(current) ? names : [current, ...names])];
  return (
    <Box maw={320}>
      <Choice
        name={text('ui.settings.clone')}
        value={current}
        values={options}
        label={(repo) => repo || text('ui.settings.clone-none')}
        choose={(repo) =>
          void navigate({
            to: '/flows',
            search: (prev: FlowsSearch) => ({ ...prev, clone: repo || undefined, id: undefined, step: undefined }),
          })
        }
      />
    </Box>
  );
};

interface ShownProps {
  shown: FlowShowResult;
  tab: FlowsSearch['tab'];
  stepId: string | undefined;
  runs: RunList['runs'];
  onPickStep: (step: string) => void;
}

const FlowTabs = ({ shown, tab, stepId, runs, onPickStep }: ShownProps): ReactNode => {
  const { template, extensionChecks, resolvedSteps, resolveError } = shown;
  const selected = template.steps.find((s) => s.id === stepId) ?? template.steps.find((s) => s.id === template.entry);
  const runsMap = runsByStep(runs, shown.id);
  const resolved = selected === undefined ? undefined : resolvedSteps?.find((r) => r.step === selected.id);
  const activeRuns = selected === undefined ? [] : (runsMap.get(selected.id) ?? []);
  return (
    <Stack gap="md">
      <Stack gap={4}>
        <Text fw={600} size="lg">
          {template.name}
        </Text>
        <Text size="sm" c="dimmed">
          {template.description}
        </Text>
        <ExtensionChecks checks={extensionChecks} />
      </Stack>
      <ViewTabs
        tabs={FLOWS_TABS}
        tab={tab}
        name={(one) => text('ui.flows.tab', { tab: one })}
        panels={{
          diagram: (
            <FlowDiagram
              name={template.name}
              steps={template.steps}
              entry={template.entry}
              selectedId={selected?.id}
              checks={extensionChecks}
              runsMap={runsMap}
              onSelect={onPickStep}
            />
          ),
          definition: <DefinitionPanel template={template} />,
          selection: (
            <StepSelection
              step={selected}
              resolved={resolved}
              resolveError={resolveError}
              checks={extensionChecks}
              runs={activeRuns}
            />
          ),
        }}
      />
    </Stack>
  );
};

interface BodyProps {
  client: Api;
  watched: WatchedRepos;
  search: FlowsSearch;
  templates: FlowList['templates'];
  journal: Answered<RunList>;
  onUpdate: (patch: Partial<FlowsSearch>) => void;
}

const FlowsToolbar = ({
  watched,
  clone,
  gateCount,
  disabled,
  onOpenDrawer,
}: {
  watched: WatchedRepos;
  clone: string | undefined;
  gateCount: number;
  disabled: boolean;
  onOpenDrawer: () => void;
}): ReactNode => (
  <Group justify="space-between" align="flex-end" wrap="wrap">
    <CloneSelect watched={watched} clone={clone} />
    <Button
      variant={gateCount > 0 ? 'filled' : 'default'}
      className="flows-needs-btn"
      disabled={disabled}
      onClick={onOpenDrawer}
      rightSection={
        <Badge size="xs" circle className="flows-count" variant={gateCount > 0 ? 'white' : 'light'}>
          {gateCount}
        </Badge>
      }
    >
      {text('ui.flows.needs-you')}
    </Button>
  </Group>
);

interface StageProps {
  client: Api;
  clone: string | undefined;
  activeId: string | undefined;
  tab: FlowsSearch['tab'];
  step: string | undefined;
  runs: RunList['runs'];
  onPickStep: (step: string) => void;
}

const FlowStage = ({ client, clone, activeId, tab, step, runs, onPickStep }: StageProps): ReactNode => (
  <div className="flows-stage">
    {activeId === undefined ? (
      <Text size="sm" c="dimmed">
        {text('ui.flows.empty')}
      </Text>
    ) : (
      <Load
        queryKey={['flows', 'show', clone ?? null, activeId]}
        request={() => client.GET('/api/flows/show', { params: { query: { id: activeId, ...cloneQuery(clone) } } })}
      >
        {(shown) => <FlowTabs shown={shown} tab={tab} stepId={step} runs={runs} onPickStep={onPickStep} />}
      </Load>
    )}
  </div>
);

const FlowsBody = ({ client, watched, search, templates, journal, onUpdate }: BodyProps): ReactNode => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { clone, id, tab, step } = search;
  const runs = dataOf(journal)?.runs ?? [];
  const valid = templates.filter((entry) => !('error' in entry));
  const activeId = valid.some((entry) => entry.id === id) ? id : valid[0]?.id;
  const gateCount = activeId === undefined ? 0 : openGateCount(runs, activeId);
  return (
    <>
      <FlowsToolbar
        watched={watched}
        clone={clone}
        gateCount={gateCount}
        disabled={activeId === undefined}
        onOpenDrawer={() => setDrawerOpen(true)}
      />
      <div className="flows-shell">
        <TemplateList
          templates={templates}
          selectedId={activeId}
          onSelect={(next) => onUpdate({ id: next, step: undefined })}
        />
        <FlowStage
          client={client}
          clone={clone}
          activeId={activeId}
          tab={tab}
          step={step}
          runs={runs}
          onPickStep={(next) => onUpdate({ step: next, tab: 'selection' })}
        />
      </div>
      <NeedsYouDrawer
        client={client}
        opened={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        templateId={activeId}
        answered={journal}
      />
    </>
  );
};

/**
 * The `/flows` viewer: lists builtin, user, project, and invalid templates, shows an accessible SVG DAG diagram with
 * extension check badges and live run tiles (refreshed on `run.changed` SSE via the `journal` query), and provides a
 * `Needs you` drawer for open owner gates on runs of the selected template.
 */
export const FlowsView = ({
  client,
  watched,
  search,
}: {
  client: Api;
  watched: WatchedRepos;
  search: FlowsSearch;
}): ReactNode => {
  const navigate = useNavigate();
  const journal = useAnswer(['journal'], () => client.GET('/api/journal'), REFRESH_MS).answered;
  const onUpdate = (patch: Partial<FlowsSearch>): void =>
    void navigate({ to: '/flows', search: (prev: FlowsSearch) => ({ ...prev, ...patch }), replace: true });
  return (
    <Stack gap="md">
      <Load
        queryKey={['flows', 'list', search.clone ?? null]}
        request={() => client.GET('/api/flows', { params: { query: cloneQuery(search.clone) } })}
      >
        {({ templates }) => (
          <FlowsBody
            client={client}
            watched={watched}
            search={search}
            templates={templates}
            journal={journal}
            onUpdate={onUpdate}
          />
        )}
      </Load>
    </Stack>
  );
};
