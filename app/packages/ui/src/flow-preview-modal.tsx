import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { FlowPreview } from './flow-draft.ts';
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
    <Text size="sm" c="red" role={error === null ? undefined : 'alert'} className="flows-error-slot">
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
    closeOnClickOutside={!rest.busy}
    closeOnEscape={!rest.busy}
    title={text('ui.flows.edit.preview-title')}
    size="md"
  >
    <FlowPreviewBody {...rest} />
  </Modal>
);

interface DeleteModalProps {
  /** The template to delete, or null while the modal is closed. */
  target: { id: string; layer: 'user' | 'project' } | null;
  error: string | null;
  busy: boolean;
  onClose: () => void;
  onDelete: () => void;
}

/** Confirmation modal for `POST /api/flows/delete`: names the template and its folder, and shows a refusal (a stale `planHash`). */
export const FlowDeleteModal = ({ target, error, busy, onClose, onDelete }: DeleteModalProps): ReactNode => (
  <Modal
    opened={target !== null}
    onClose={onClose}
    withCloseButton={!busy}
    closeOnClickOutside={!busy}
    closeOnEscape={!busy}
    title={text('ui.flows.edit.delete-title')}
    size="md"
  >
    <Stack gap="md">
      <Text size="sm">
        {target === null ? '' : text('ui.flows.edit.delete-confirm', { id: target.id, scope: target.layer })}
      </Text>
      <Text size="sm" c="red" role={error === null ? undefined : 'alert'} className="flows-error-slot">
        {error ?? ''}
      </Text>
      <Group justify="flex-end" gap="xs">
        <Button variant="default" onClick={onClose} disabled={busy}>
          {text('ui.feature.cancel')}
        </Button>
        <Button color="red" onClick={onDelete} loading={busy}>
          {text('ui.flows.edit.delete')}
        </Button>
      </Group>
    </Stack>
  </Modal>
);
