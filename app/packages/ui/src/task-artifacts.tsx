import { Anchor, Button, Code, Image, Modal } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Listing } from './listing.tsx';
import { type Answer, Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import { numberText } from './task-format.ts';

type Run = components['schemas']['TaskRuns']['runs'][number];
type Artifact = Run['artifacts'][number] & { run: string };

/**
 * How an opened artifact shows, by the content type the server checked: as plain text, as an image, or as a download;
 * worker-written bytes never render as markup.
 */
export type Opened = { text: string } | { image: true } | { download: true };

// The route that serves an artifact, which a page may load as an image or a download.
const urlOf = ({ run, id }: Artifact): string => `/api/artifact?${new URLSearchParams({ run, id }).toString()}`;

// How the page shows each content type the server checked; any other type downloads.
const SHOWN_AS: Readonly<Record<string, 'text' | 'image'>> = {
  'text/plain': 'text',
  'image/png': 'image',
  'image/webp': 'image',
};

/** The artifact as the server answered it: text it read, else what its content type allows, without reading the bytes. */
export const opened = async (client: Api, { run, id }: Artifact): Promise<Answer<Opened>> => {
  const answer = await client.GET('/api/artifact', { params: { query: { run, id } }, parseAs: 'stream' });
  if (answer.error !== undefined) return answer;
  const shown = SHOWN_AS[answer.response.headers.get('content-type')?.split(';')[0] ?? ''];
  if (shown === 'text') return { response: answer.response, data: { text: await answer.response.text() } };
  await answer.response.body?.cancel();
  return { response: answer.response, data: shown === 'image' ? { image: true } : { download: true } };
};

/** An opened artifact: its text in a code block, its checked image, or a link that downloads it. */
export const ArtifactBody = ({ artifact, shown }: { artifact: Artifact; shown: Opened }): ReactNode => {
  if ('text' in shown)
    return (
      <Code block style={{ whiteSpace: 'pre-wrap', maxHeight: '60vh', overflow: 'auto' }}>
        {shown.text}
      </Code>
    );
  if ('image' in shown) return <Image src={urlOf(artifact)} alt={artifact.name} fit="contain" h="60vh" />;
  return (
    <Anchor href={urlOf(artifact)} download={artifact.name}>
      {text('ui.artifacts.download', { name: artifact.name })}
    </Anchor>
  );
};

// The dialog of one artifact, which reads it once it opens.
const Dialog = ({ client, artifact, close }: { client: Api; artifact: Artifact; close: () => void }): ReactNode => (
  <Modal
    opened
    onClose={close}
    title={artifact.name}
    size="xl"
    closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
  >
    <Load queryKey={['artifact', artifact.run, artifact.id]} request={() => opened(client, artifact)}>
      {(shown) => <ArtifactBody artifact={artifact} shown={shown} />}
    </Load>
  </Modal>
);

// A size in bytes below 1 KiB, else in KiB.
const sizeText = (bytes: number): string =>
  bytes < 1024
    ? text('ui.artifacts.size', { unit: 'bytes', amount: numberText(bytes) })
    : text('ui.artifacts.size', { unit: 'kib', amount: numberText(bytes / 1024) });

/** The files the task's runs recorded, by name, kind, step and size, each opened in a dialog. */
export const TaskArtifacts = ({ runs, client }: { runs: readonly Run[]; client: Api }): ReactNode => {
  const [open, setOpen] = useState<Artifact | null>(null);
  const artifacts = runs.flatMap(({ runId, artifacts: recorded }) => recorded.map((one) => ({ ...one, run: runId })));
  return (
    <Section title={text('ui.tasks.section', { section: 'artifacts' })}>
      <Listing
        columns={['name', 'kind', 'step', 'size', 'action']}
        empty={text('ui.empty')}
        rows={artifacts.map((artifact): [string, ...ReactNode[]] => [
          `${artifact.run} ${artifact.id}`,
          artifact.name,
          artifact.kind,
          artifact.step ?? text('ui.tasks.none'),
          sizeText(artifact.bytes),
          <Button key="open" size="xs" variant="default" onClick={() => setOpen(artifact)}>
            {text('ui.artifacts.open')}
          </Button>,
        ])}
      />
      {open !== null && <Dialog client={client} artifact={open} close={() => setOpen(null)} />}
    </Section>
  );
};
