import { Anchor, Button, Code, Image, Modal } from '@mantine/core';
import { type ReactNode, useEffect, useState } from 'react';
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
export type Opened = { text: string } | { image: Blob } | { download: Blob };

// An address for `bytes` while the component shows: an image or a link would ask the server without the session's key.
const useUrlOf = (bytes: Blob): string | undefined => {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(bytes);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [bytes]);
  return url;
};

// How the page shows each content type the server checked; any other type downloads.
const SHOWN_AS: Readonly<Record<string, 'text' | 'image'>> = {
  'text/plain': 'text',
  'image/png': 'image',
  'image/webp': 'image',
};

/** The artifact as the server answered it: its text, else its bytes as what the content type allows. */
export const opened = async (client: Api, { run, id }: Artifact): Promise<Answer<Opened>> => {
  const answer = await client.GET('/api/artifact', { params: { query: { run, id } }, parseAs: 'stream' });
  if (answer.error !== undefined) return answer;
  const shown = SHOWN_AS[answer.response.headers.get('content-type')?.split(';')[0] ?? ''];
  if (shown === 'text') return { response: answer.response, data: { text: await answer.response.text() } };
  const bytes = await answer.response.blob();
  return { response: answer.response, data: shown === 'image' ? { image: bytes } : { download: bytes } };
};

const ImageBody = ({ name, bytes }: { name: string; bytes: Blob }): ReactNode => (
  <Image src={useUrlOf(bytes)} alt={name} fit="contain" h="60vh" />
);

const DownloadBody = ({ name, bytes }: { name: string; bytes: Blob }): ReactNode => (
  <Anchor href={useUrlOf(bytes)} download={name}>
    {text('ui.artifacts.download', { name })}
  </Anchor>
);

/** An opened artifact: its text in a code block, its checked image, or a link that downloads it. */
export const ArtifactBody = ({ artifact, shown }: { artifact: Artifact; shown: Opened }): ReactNode => {
  if ('text' in shown)
    return (
      <Code block style={{ whiteSpace: 'pre-wrap', maxHeight: '60vh', overflow: 'auto' }}>
        {shown.text}
      </Code>
    );
  if ('image' in shown) return <ImageBody name={artifact.name} bytes={shown.image} />;
  return <DownloadBody name={artifact.name} bytes={shown.download} />;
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
