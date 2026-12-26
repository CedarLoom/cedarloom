import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { FlowPreview, FlowUses } from './flow-draft.ts';
import { text } from './message.ts';

interface PreviewModalProps {
  opened: boolean;
  preview: FlowPreview | null;
  error: string | null;
  busy: boolean;
  onClose: () => void;
  onRetry: () => void;
  onSave: () => void;
}

const StepDiff = ({ label, items, tone }: { label: string; items: readonly string[]; tone: string }): ReactNode =>
  items.length === 0 ? null : (
    <Group gap="xs" wrap="wrap">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {items.map((id) => (
        <span key={id} className="badge" data-tone={tone}>
          {id}
        </span>
      ))}
    </Group>
  );

/** Inner body of the preview confirmation modal (diff badges and save/error controls). */
export const FlowPreviewBody = ({
  preview,
  error,
  busy,
  onClose,
  onRetry,
  onSave,
}: Omit<PreviewModalProps, 'opened'>): ReactNode => (
  <Stack gap="md">
    {preview !== null && (
      <Stack gap="xs">
        <Text size="sm" ff="monospace">
          {`${preview.id} · ${preview.previousPlanHash?.slice(0, 8) ?? 'none'} -> ${preview.nextPlanHash.slice(0, 8)}`}
        </Text>
        {!preview.changed && (
          <Text size="sm" c="dimmed">
            {text('ui.flows.edit.unchanged')}
          </Text>
        )}
        <StepDiff label={text('ui.flows.edit.added')} items={preview.stepsAdded} tone="ok" />
        <StepDiff label={text('ui.flows.edit.removed')} items={preview.stepsRemoved} tone="bad" />
        <StepDiff label={text('ui.flows.edit.changed')} items={preview.stepsChanged} tone="warn" />
      </Stack>
    )}
    <Text size="sm" c="var(--cl-danger-text)" role={error === null ? undefined : 'alert'} className="flows-error-slot">
      {error ?? ''}
    </Text>
    <Group justify="flex-end" gap="xs">
      <Button variant="default" onClick={onClose} disabled={busy}>
        {text('ui.feature.cancel')}
      </Button>
      {preview === null && error !== null ? (
        <Button onClick={onRetry} loading={busy}>
          {text('ui.again')}
        </Button>
      ) : (
        <Button onClick={onSave} loading={busy} disabled={preview === null}>
          {text('ui.flows.edit.save')}
        </Button>
      )}
    </Group>
  </Stack>
);

/** Confirmation modal displaying the `POST /api/flows/preview` diff and triggering atomic `planHash` save. */
export const FlowPreviewModal = ({ opened, ...rest }: PreviewModalProps): ReactNode => (
  <Modal
    opened={opened}
    onClose={rest.onClose}
    withCloseButton={!rest.busy}
    closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
    closeOnClickOutside={!rest.busy}
    closeOnEscape={!rest.busy}
    title={text('ui.flows.edit.preview-title')}
    size="md"
  >
    <FlowPreviewBody {...rest} />
  </Modal>
);

/** What a delete asks about: a shown user or project template, or a user's chain. */
export interface DeleteTarget {
  kind: 'template' | 'chain';
  id: string;
  layer: 'user' | 'project';
  planHash: string;
}

interface DeleteModalProps {
  /** Null while the modal is closed. */
  target: DeleteTarget | null;
  /** What uses the target, null until it is read: nothing is deleted before. */
  usedBy: FlowUses | null;
  error: string | null;
  busy: boolean;
  onClose: () => void;
  onDelete: () => void;
}

const USES = ['chains', 'triggers', 'defaults', 'unread'] as const;

// The chains, triggers and defaults that use the flow, or that none does.
const UsedBy = ({ usedBy }: { usedBy: FlowUses }): ReactNode => {
  const used = USES.filter((kind) => usedBy[kind].length > 0);
  if (used.length === 0) return <Text size="sm">{text('ui.flows.uses.none')}</Text>;
  const known = used.some((kind) => kind !== 'unread');
  return (
    <Stack gap="xs">
      {known && <Text size="sm">{text('ui.flows.uses.some')}</Text>}
      <dl className="flows-panel-rows">
        {used.map((kind) => (
          <div key={kind} className="flows-panel-row">
            <dt>{text('ui.flows.uses.kind', { kind })}</dt>
            <dd>{usedBy[kind].join(', ')}</dd>
          </div>
        ))}
      </dl>
    </Stack>
  );
};

/** Confirmation modal for `POST /api/flows/delete`: names the flow, its folder and what uses it, and shows a refusal (a stale `planHash`). */
export const FlowDeleteModal = ({ target, usedBy, error, busy, onClose, onDelete }: DeleteModalProps): ReactNode => (
  <Modal
    opened={target !== null}
    onClose={onClose}
    withCloseButton={!busy}
    closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
    closeOnClickOutside={!busy}
    closeOnEscape={!busy}
    title={text(target?.kind === 'chain' ? 'ui.flows.chain.delete-title' : 'ui.flows.edit.delete-title')}
    size="md"
  >
    {target !== null && (
      <Stack gap="md">
        <Text size="sm">
          {target.kind === 'chain'
            ? text('ui.flows.chain.delete-confirm', { id: target.id })
            : text('ui.flows.edit.delete-confirm', { id: target.id, scope: target.layer })}
        </Text>
        <div className="flows-uses" role="status">
          {usedBy !== null && <UsedBy usedBy={usedBy} />}
          {usedBy === null && error === null && <Text size="sm">{text('ui.flows.uses.reading')}</Text>}
        </div>
        <Text
          size="sm"
          c="var(--cl-danger-text)"
          role={error === null ? undefined : 'alert'}
          className="flows-error-slot"
        >
          {error ?? ''}
        </Text>
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose} disabled={busy}>
            {text('ui.feature.cancel')}
          </Button>
          <Button color="red.9" onClick={onDelete} loading={busy} disabled={usedBy === null}>
            {text('ui.flows.edit.delete')}
          </Button>
        </Group>
      </Stack>
    )}
  </Modal>
);
