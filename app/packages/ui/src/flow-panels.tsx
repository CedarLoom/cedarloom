import './badge.css';
import { Drawer, Group, Paper, Stack, Text, Textarea } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { checksForStep, type FlowCheck, type FlowRun, type FlowStep, stepField, transitionsOf } from './flow-layout.ts';
import { InboxGates } from './inbox-gates.tsx';
import { type Answered, dataOf, Failed, refusalText } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';

type ListEntry = components['schemas']['FlowList']['templates'][number];
type ResolvedStep = NonNullable<components['schemas']['FlowShowResult']['resolvedSteps']>[number];
type ResolveError = components['schemas']['FlowShowResult']['resolveError'];
type RunList = components['schemas']['RunList'];

const LAYER_TONE: Record<ListEntry['layer'], string> = { project: 'ok', user: 'accent', builtin: 'neutral' };

const TemplateRow = ({
  entry,
  selected,
  onSelect,
}: {
  entry: ListEntry;
  selected: boolean;
  onSelect: (id: string) => void;
}): ReactNode =>
  'error' in entry ? (
    <div className="flows-item flows-item-invalid" role="listitem">
      <Stack gap={2} style={{ minWidth: 0 }}>
        <Text className="flows-item-name">{entry.id}</Text>
        <Text size="xs" c="red" lineClamp={2}>
          {entry.error}
        </Text>
      </Stack>
      <span className="badge" data-tone="bad" style={{ flexShrink: 0 }}>
        {text('ui.flows.invalid')}
      </span>
    </div>
  ) : (
    <div role="listitem">
      <button
        type="button"
        className="flows-item"
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(entry.id)}
      >
        <Stack gap={0} style={{ minWidth: 0 }}>
          <span className="flows-item-name">{entry.name}</span>
          <Text size="xs" c="dimmed" truncate>
            {entry.id}
          </Text>
        </Stack>
        <span className="badge" data-tone={LAYER_TONE[entry.layer]} style={{ flexShrink: 0 }}>
          {text('ui.flows.layer', { layer: entry.layer })}
        </span>
      </button>
    </div>
  );

/** Sidebar list of builtin, user, project, and invalid flow templates. */
export const TemplateList = ({
  templates,
  selectedId,
  onSelect,
}: {
  templates: readonly ListEntry[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
}): ReactNode =>
  templates.length === 0 ? (
    <Text size="sm" c="dimmed">
      {text('ui.flows.empty')}
    </Text>
  ) : (
    <div className="flows-list" role="list" aria-label={text('ui.flows.list-label')}>
      {templates.map((entry) => (
        <TemplateRow
          key={`${entry.layer}:${entry.id}`}
          entry={entry}
          selected={!('error' in entry) && entry.id === selectedId}
          onSelect={onSelect}
        />
      ))}
    </div>
  );

/** Extension check badges attached at `flow.points`. */
export const ExtensionChecks = ({ checks }: { checks: readonly FlowCheck[] }): ReactNode =>
  checks.length === 0 ? null : (
    <Group gap="xs" wrap="wrap" aria-label={text('ui.flows.checks-label')}>
      {checks.map((check) => (
        <span
          key={`${check.point}:${check.extension}:${check.check}`}
          className="badge"
          data-tone={check.attached ? 'ok' : 'neutral'}
          title={check.why ?? undefined}
        >
          {`${check.point} · ${check.extension}/${check.check}`}
        </span>
      ))}
    </Group>
  );

const detailRows = (step: FlowStep): [string, string][] => {
  const keys = [
    'role',
    'modelRole',
    'agent',
    'model',
    'effort',
    'skill',
    'scriptId',
    'gateKind',
    'outcome',
    'from',
    'strategy',
  ];
  const rows: [string, string][] = [
    ['id', step.id],
    ['kind', step.kind],
    ['writeAccess', step.writeAccess],
  ];
  for (const key of keys) {
    const value = stepField(step, key);
    if (value !== undefined) rows.push([key, value]);
  }
  return rows;
};

const StepFields = ({ step }: { step: FlowStep }): ReactNode => (
  <Paper withBorder p="md" radius="md">
    <Stack gap="xs">
      {detailRows(step).map(([label, value]) => (
        <Group key={label} justify="space-between" gap="md">
          <Text size="xs" c="dimmed">
            {label}
          </Text>
          <Text size="sm" ff="monospace">
            {value}
          </Text>
        </Group>
      ))}
    </Stack>
  </Paper>
);

const StepMeta = ({
  transitions,
  runs,
}: {
  transitions: readonly [string, string][];
  runs: readonly FlowRun[];
}): ReactNode => (
  <>
    {transitions.length > 0 && (
      <Section title={text('ui.flows.transitions')}>
        <Stack gap={4}>
          {transitions.map(([outcome, target]) => (
            <Text key={`${outcome}:${target}`} size="sm" ff="monospace">{`${outcome} -> ${target}`}</Text>
          ))}
        </Stack>
      </Section>
    )}
    {runs.length > 0 && (
      <Section title={text('ui.flows.active-runs')}>
        <Stack gap={4}>
          {runs.map((run) => (
            <Text key={run.runId} size="sm" ff="monospace">
              {`${run.repo ?? text('ui.flows.local')}${run.pr === null ? '' : `#${String(run.pr)}`} · ${run.runId}`}
            </Text>
          ))}
        </Stack>
      </Section>
    )}
  </>
);

interface SelectionProps {
  step: FlowStep | undefined;
  resolved: ResolvedStep | undefined;
  resolveError: ResolveError;
  checks: readonly FlowCheck[];
  runs: readonly FlowRun[];
}

/** Details of the selected step: fields, resolved skill, transitions, live runs, and extension checks. */
export const StepSelection = ({ step, resolved, resolveError, checks, runs }: SelectionProps): ReactNode => {
  if (step === undefined) {
    return (
      <div className="flows-selection">
        <Text size="sm" c="dimmed">
          {text('ui.flows.select-prompt')}
        </Text>
      </div>
    );
  }
  return (
    <Stack gap="md" className="flows-selection">
      <StepFields step={step} />
      {resolved !== undefined && (
        <Section title={text('ui.flows.resolved-skill')}>
          <Text
            size="xs"
            ff="monospace"
          >{`${resolved.skill} (${resolved.layer}) · ${resolved.sha256.slice(0, 12)}`}</Text>
        </Section>
      )}
      {resolveError !== null && <Failed message={refusalText(resolveError)} focus={false} />}
      <StepMeta transitions={transitionsOf(step)} runs={runs} />
      <ExtensionChecks checks={checksForStep(checks, step)} />
    </Stack>
  );
};

type ApplyResult = { ok: true; formatted: string } | { ok: false; error: string };

const DefinitionEditor = ({
  formatted,
  onApply,
}: {
  formatted: string;
  onApply: (raw: string) => ApplyResult;
}): ReactNode => {
  const [raw, setRaw] = useState(formatted);
  const [lastExternal, setLastExternal] = useState(formatted);
  const [lastApplied, setLastApplied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (formatted !== lastExternal) {
    setLastExternal(formatted);
    if (formatted !== lastApplied) {
      setRaw(formatted);
      setError(null);
    }
    setLastApplied(null);
  }
  return (
    <Stack gap="xs">
      <Textarea
        classNames={{ input: 'flows-json-edit' }}
        aria-label={text('ui.flows.tab', { tab: 'definition' })}
        value={raw}
        autosize={false}
        onChange={(e) => {
          const next = e.currentTarget.value;
          setRaw(next);
          const result = onApply(next);
          setLastApplied(result.ok ? result.formatted : null);
          setError(result.ok ? null : result.error);
        }}
      />
      <Text size="xs" c="red" role={error === null ? undefined : 'alert'} className="flows-error-slot">
        {error ?? ''}
      </Text>
    </Stack>
  );
};

/** Formatted JSON definition of the selected flow template; editable when `onApply` is supplied and not read-only. */
export const DefinitionPanel = ({
  template,
  readOnly = true,
  onApply,
}: {
  template: unknown;
  readOnly?: boolean;
  onApply?: (raw: string) => ApplyResult;
}): ReactNode => {
  const formatted = JSON.stringify(template, null, 2);
  if (readOnly || onApply === undefined) {
    return (
      <Stack gap="xs">
        <pre className="flows-json">{formatted}</pre>
        <span className="flows-error-slot" aria-hidden />
      </Stack>
    );
  }
  return <DefinitionEditor formatted={formatted} onApply={onApply} />;
};

/** Filters a cached journal answer to runs of `templateId` for the template's `Needs you` drawer. */
export const filteredAnswer = (answered: Answered<RunList>, templateId: string): Answered<RunList> => {
  const data = dataOf(answered);
  if (data === null || answered === null || answered === 'unreachable' || 'error' in answered.answer) return answered;
  return {
    ...answered,
    answer: { ...answered.answer, data: { ...data, runs: data.runs.filter((run) => run.template === templateId) } },
  };
};

interface DrawerProps {
  client: Api;
  opened: boolean;
  onClose: () => void;
  templateId: string | undefined;
  answered: Answered<RunList>;
}

/** Slide-over drawer showing open owner gates on runs of the selected template. */
export const NeedsYouDrawer = ({ client, opened, onClose, templateId, answered }: DrawerProps): ReactNode => (
  <Drawer opened={opened} onClose={onClose} position="right" size="lg" title={text('ui.flows.needs-you')}>
    {templateId === undefined ? null : (
      <InboxGates client={client} answered={filteredAnswer(answered, templateId)} keep={() => true} />
    )}
  </Drawer>
);
