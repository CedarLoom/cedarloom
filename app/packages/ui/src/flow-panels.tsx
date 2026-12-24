import './badge.css';
import { Button, Drawer, Group, Stack, Text, Textarea } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import type { FlowCheck } from './flow-layout.ts';
import { InboxGates } from './inbox-gates.tsx';
import type { Answered } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';

type ListEntry = components['schemas']['FlowList']['templates'][number];
type ChainEntry = NonNullable<components['schemas']['FlowList']['chains']>[number];
type RunList = components['schemas']['RunList'];

const LAYER_TONE: Record<ListEntry['layer'], string> = {
  project: 'ok',
  user: 'accent',
  extension: 'neutral',
  builtin: 'neutral',
};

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

// A flow chain: its name and id, and a button per flow it runs, in order, which opens that flow.
const ChainRow = ({
  entry,
  names,
  onSelect,
}: {
  entry: ChainEntry;
  names: ReadonlyMap<string, string>;
  onSelect: (id: string) => void;
}): ReactNode => (
  <div className="flows-item flows-chain" role="listitem">
    <Stack gap={2} style={{ minWidth: 0 }}>
      <span className="flows-item-name">{'error' in entry ? entry.id : entry.name}</span>
      {'error' in entry ? (
        <Text size="xs" c="red" lineClamp={2}>
          {entry.error}
        </Text>
      ) : (
        <Group gap={4} wrap="wrap" role="group" aria-label={text('ui.flows.chain-links', { chain: entry.name })}>
          {entry.chain.map((link, i) => (
            <Group key={link} gap={4} wrap="nowrap">
              {i > 0 && <span aria-hidden="true">→</span>}
              <Button size="compact-xs" variant="subtle" onClick={() => onSelect(link)}>
                {names.get(link) ?? link}
              </Button>
            </Group>
          ))}
        </Group>
      )}
    </Stack>
  </div>
);

/** Sidebar list of builtin, user, project, and invalid flow templates, then the flow chains, each with the flows it runs. */
export const TemplateList = ({
  templates,
  chains,
  selectedId,
  onSelect,
}: {
  templates: readonly ListEntry[];
  chains: readonly ChainEntry[];
  selectedId: string | undefined;
  onSelect: (id: string) => void;
}): ReactNode => {
  const names = new Map(templates.flatMap((t) => ('error' in t ? [] : [[t.id, t.name] as const])));
  return templates.length === 0 ? (
    <Text size="sm" c="dimmed">
      {text('ui.flows.empty')}
    </Text>
  ) : (
    <Stack gap="xs">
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
      {chains.length > 0 && (
        <div className="flows-list" role="list" aria-label={text('ui.flows.chains-label')}>
          {chains.map((entry) => (
            <ChainRow key={`${entry.layer}:${entry.id}`} entry={entry} names={names} onSelect={onSelect} />
          ))}
        </div>
      )}
    </Stack>
  );
};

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
      <InboxGates client={client} answered={answered} keep={() => true} templateId={templateId} />
    )}
  </Drawer>
);
