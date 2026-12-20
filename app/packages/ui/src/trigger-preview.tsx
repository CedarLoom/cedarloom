import { Anchor, Button, Group, Loader, Stack, Text } from '@mantine/core';
import { type ReactNode, useEffect, useState } from 'react';
import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { dataOf, Failed, failureOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { timeText } from './task-format.ts';
import { previewBody, type TriggerDraft, type TriggerPreview } from './trigger-draft.ts';

// The matches the panel lists; the rest it counts.
const SHOWN = 5;
// How long the draft holds still before the panel reads its matches again.
const SETTLE_MS = 800;

// value, once it has not changed for ms.
const useSettled = <T,>(value: T, ms: number): T => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
};

const Matches = ({ found }: { found: TriggerPreview }): ReactNode => {
  if (found.nextDue !== null)
    return <Text size="sm">{text('ui.triggers.preview.next', { at: timeText(found.nextDue) })}</Text>;
  if (found.mergesLeft !== null)
    return <Text size="sm">{text('ui.triggers.preview.merges', { count: found.mergesLeft })}</Text>;
  const count = found.matches.length;
  return (
    <Stack gap={2}>
      <Text size="sm">{text(found.state ? 'ui.triggers.preview.state' : 'ui.triggers.preview.since', { count })}</Text>
      {found.matches.slice(0, SHOWN).map((m) => (
        <Anchor key={m.key} href={m.subject.url} target="_blank" rel="noreferrer" size="sm">
          {[m.subject.number === null ? null : `#${String(m.subject.number)}`, m.subject.title ?? m.subject.url]
            .filter((part) => part !== null)
            .join(' ')}
        </Anchor>
      ))}
      {count > SHOWN && (
        <Text size="xs" c="dimmed">
          {text('ui.triggers.preview.more', { count: count - SHOWN })}
        </Text>
      )}
    </Stack>
  );
};

// The draft's preview answer: asked once the draft holds still, with a clone and a complete draft only.
const useDraftPreview = (client: Api, clone: string | undefined, body: string | null) => {
  const settled = useSettled(body, SETTLE_MS);
  const ask = clone === undefined ? null : settled;
  return useAnswer(
    ['triggers', 'preview', clone ?? null, ask],
    ask === null
      ? null
      : () => client.POST('/api/triggers/preview', { params: { query: cloneQuery(clone) }, body: JSON.parse(ask) }),
  );
};

const PreviewBody = ({ answered }: { answered: Parameters<typeof dataOf<TriggerPreview>>[0] }): ReactNode => {
  const failed = failureOf(answered);
  const found = dataOf(answered);
  if (failed !== null) return <Failed message={failed} focus={false} />;
  return found === null ? <Loader size="xs" /> : <Matches found={found} />;
};

/** What the draft would match in the clone now, as `cedarloom triggers preview` dry-runs it: read again once the draft holds still,
 * and by Test. */
export const TriggerPreviewPanel = ({
  client,
  clone,
  draft,
}: {
  client: Api;
  clone: string | undefined;
  draft: TriggerDraft;
}): ReactNode => {
  const body = previewBody(draft);
  const { answered, refresh } = useDraftPreview(client, clone, body === null ? null : JSON.stringify(body));
  if (draft.builtin || draft.scope === 'project') return null;
  if (clone === undefined || body === null) {
    return (
      <Text size="xs" c="dimmed">
        {text(clone === undefined ? 'ui.triggers.preview.clone' : 'ui.triggers.preview.incomplete')}
      </Text>
    );
  }
  return (
    <Stack gap={4}>
      <Group justify="space-between">
        <Text size="sm" fw={500}>
          {text('ui.triggers.preview.title')}
        </Text>
        <Button size="compact-xs" variant="default" onClick={() => refresh()}>
          {text('ui.triggers.action.test')}
        </Button>
      </Group>
      <PreviewBody answered={answered} />
    </Stack>
  );
};
