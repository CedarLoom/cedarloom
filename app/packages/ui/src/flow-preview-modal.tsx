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

/** Confirmation modal displaying the `POST /api/flows/preview` diff and triggering atomic `planHash` save. */
export const FlowPreviewModal = ({ opened, preview, error, busy, onClose, onSave }: PreviewModalProps): ReactNode => (
  <Modal opened={opened} onClose={onClose} title={text('ui.flows.edit.preview-title')} size="md">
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
      {error !== null && (
        <Text size="sm" c="red" role="alert">
          {error}
        </Text>
      )}
      <Group justify="flex-end" gap="xs">
        <Button variant="default" onClick={onClose} disabled={busy}>
          {text('ui.feature.cancel')}
        </Button>
        <Button onClick={onSave} loading={busy} disabled={preview === null}>
          {text('ui.flows.edit.save')}
        </Button>
      </Group>
    </Stack>
  </Modal>
);
