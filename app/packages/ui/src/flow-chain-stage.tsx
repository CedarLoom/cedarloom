import { Anchor, Button, Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import { reorderCandidates } from '@cedarloom/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useRef, useState } from 'react';
import { type ChainDocument, type ChainPage, MAX_LINKS } from './flow-chain.ts';
import { CHECK_LABEL } from './flow-controls.tsx';
import { kindLabel } from './flow-draft.ts';
import { Field, Select } from './flow-fields.tsx';
import { ReadOnlyNote, Row } from './flow-inspector.tsx';
import type { ChainableFlow } from './flow-panels.tsx';
import { FlowHeader, StaleNotice } from './flow-workspace.tsx';
import { Shown } from './load.tsx';
import { text } from './message.ts';

// A button that stays focusable while it does nothing, so a move to either end or the last add keeps the focus.
const SoftButton = ({
  off,
  name,
  label,
  onClick,
}: {
  off: boolean;
  name?: string;
  label: string;
  onClick: () => void;
}): ReactNode => (
  <Button
    size="xs"
    variant="default"
    aria-label={name}
    aria-disabled={off}
    {...(off ? { 'data-disabled': true } : { onClick })}
  >
    {label}
  </Button>
);

interface LinkProps {
  link: string;
  at: number;
  total: number;
  busy: boolean;
  flow: ChainableFlow | undefined;
  clone: string | undefined;
  /** Undefined on a read-only chain. */
  onMove: ((to: number) => void) | undefined;
  onRemove: () => void;
}

// A flow's place and name, a link to its editor; a flow that is gone or invalid is named by its id.
const LinkTitle = ({ link, at, flow, clone }: Pick<LinkProps, 'link' | 'at' | 'flow' | 'clone'>): ReactNode => (
  <Group gap="xs">
    <span className="flows-count">{at + 1}</span>
    {flow === undefined ? (
      <>
        <Text size="sm" fw={600}>
          {link}
        </Text>
        <span className="badge" data-tone="bad">
          {text('ui.flows.chain.missing')}
        </span>
      </>
    ) : (
      <>
        <Anchor
          size="sm"
          fw={600}
          renderRoot={(linkProps) => (
            <Link to="/flows" search={{ id: link, ...(clone === undefined ? {} : { clone }) }} {...linkProps} />
          )}
        >
          {flow.name}
        </Anchor>
        <Text size="xs" c="dimmed">
          {link}
        </Text>
      </>
    )}
  </Group>
);

const LinkButtons = ({
  name,
  at,
  total,
  busy,
  onMove,
  onRemove,
}: {
  name: string;
  at: number;
  total: number;
  busy: boolean;
  onMove: (to: number) => void;
  onRemove: () => void;
}): ReactNode => (
  <Group gap={4}>
    <SoftButton
      off={busy || at === 0}
      name={`${text('ui.agents.move-up')} ${name}`}
      label={text('ui.agents.move-up')}
      onClick={() => onMove(at - 1)}
    />
    <SoftButton
      off={busy || at === total - 1}
      name={`${text('ui.agents.move-down')} ${name}`}
      label={text('ui.agents.move-down')}
      onClick={() => onMove(at + 1)}
    />
    <SoftButton
      off={busy}
      name={`${text('ui.agents.remove-agent')} ${name}`}
      label={text('ui.agents.remove-agent')}
      onClick={onRemove}
    />
  </Group>
);

// One flow of the chain: its place, a link to its editor, its steps, and what starts the next flow.
const ChainLink = ({ link, at, total, busy, flow, clone, onMove, onRemove }: LinkProps): ReactNode => {
  const name = flow?.name ?? link;
  return (
    <li>
      <div className="flows-chain-box">
        <Group justify="space-between" gap="xs">
          <LinkTitle link={link} at={at} flow={flow} clone={clone} />
          {onMove !== undefined && (
            <LinkButtons name={name} at={at} total={total} busy={busy} onMove={onMove} onRemove={onRemove} />
          )}
        </Group>
        {flow !== undefined && (
          <ol className="flows-chain-steps" aria-label={text('ui.flows.chain.steps', { flow: name })}>
            {flow.steps.map((step) => (
              <li key={step.id}>
                <span>{step.id}</span>
                <span className="flows-chain-kind">{kindLabel(step.kind)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
      {at < total - 1 && (
        <Text size="xs" c="dimmed" className="flows-chain-next">
          {text('ui.flows.chain.next', { flow: name })}
        </Text>
      )}
    </li>
  );
};

const AddLink = ({
  free,
  off,
  onAdd,
}: {
  free: readonly ChainableFlow[];
  off: boolean;
  onAdd: (id: string) => void;
}): ReactNode => {
  const [picked, setPicked] = useState('');
  const id = free.some((flow) => flow.id === picked) ? picked : (free[0]?.id ?? '');
  return (
    <Group gap="xs" align="flex-end" className="flows-chain-add">
      <Select
        label={text('ui.flows.chain.add-label')}
        value={id}
        options={free.map((flow) => flow.id)}
        labels={Object.fromEntries(free.map((flow) => [flow.id, `${flow.name} (${flow.id})`]))}
        onChange={setPicked}
      />
      <SoftButton off={off || id === ''} label={text('ui.flows.chain.add')} onClick={() => onAdd(id)} />
      <Text size="xs" c="dimmed">
        {text('ui.flows.chain.limit')}
      </Text>
    </Group>
  );
};

// Moves and removes a chain's flows; `moved` says where the last one went, `list` takes the focus of a removed flow's button.
const useLinkEdits = (
  chain: readonly string[],
  nameOf: (link: string) => string,
  onChange: (chain: string[]) => void,
) => {
  const list = useRef<HTMLOListElement>(null);
  const [moved, setMoved] = useState('');
  return {
    list,
    moved,
    move: (link: string, to: number): void => {
      onChange(reorderCandidates(chain, chain.indexOf(link), to));
      setMoved(text('ui.flows.chain.moved', { flow: nameOf(link), at: to + 1, total: chain.length }));
    },
    remove: (link: string): void => {
      onChange(chain.filter((id) => id !== link));
      list.current?.focus();
    },
  };
};

interface LinksProps {
  template: ChainDocument;
  readOnly: boolean;
  /** Whether a save runs, which takes no change. */
  busy: boolean;
  flows: readonly ChainableFlow[];
  clone: string | undefined;
  onChange: (chain: string[]) => void;
}

const ChainLinks = ({ template, readOnly, busy, flows, clone, onChange }: LinksProps): ReactNode => {
  const flowOf = (id: string): ChainableFlow | undefined => flows.find((flow) => flow.id === id);
  const { chain } = template;
  const edits = useLinkEdits(chain, (id) => flowOf(id)?.name ?? id, onChange);
  return (
    <Stack gap="md">
      <ol
        ref={edits.list}
        tabIndex={-1}
        className="flows-chain"
        aria-label={text('ui.flows.chain-links', { chain: template.name })}
      >
        {chain.map((link, at) => (
          <ChainLink
            key={link}
            link={link}
            at={at}
            total={chain.length}
            busy={busy}
            flow={flowOf(link)}
            clone={clone}
            onMove={readOnly ? undefined : (to) => edits.move(link, to)}
            onRemove={() => edits.remove(link)}
          />
        ))}
      </ol>
      {!readOnly && (
        <AddLink
          free={flows.filter((flow) => !chain.includes(flow.id))}
          off={busy || chain.length >= MAX_LINKS}
          onAdd={(id) => onChange([...chain, id])}
        />
      )}
      <VisuallyHidden role="status">{edits.moved}</VisuallyHidden>
    </Stack>
  );
};

// The check of the draft, else why the saved chain cannot run: last in the panel, so its text moves nothing.
const ChainCheck = ({ check, shown }: Pick<ChainPage, 'check' | 'shown'>): ReactNode => {
  const saved = check.state === 'idle' ? (shown?.error ?? null) : null;
  const invalid = check.state === 'invalid' ? check.message : saved;
  return (
    <Text size="xs" role="status" {...(invalid !== null && { className: 'flows-panel-error' })}>
      {invalid ?? text(CHECK_LABEL[check.state], { count: 1 })}
    </Text>
  );
};

const ChainPanel = ({ page, draft }: { page: ChainPage; draft: NonNullable<ChainPage['draft']> }): ReactNode => {
  const { template, readOnly } = draft;
  return (
    // Focusable so the keyboard scrolls it when a read-only chain leaves no field to tab to.
    <aside className="flows-inspector" aria-label={text('ui.flows.chain.settings')} tabIndex={0}>
      <Stack gap="sm">
        {readOnly && <ReadOnlyNote note={text('ui.flows.chain.readonly')} onDuplicate={page.onDuplicate} />}
        <Text fw={600}>{text('ui.flows.chain.settings')}</Text>
        {readOnly ? (
          <dl className="flows-panel-rows">
            <Row label={text('ui.flows.edit.name')} value={template.name} />
            <Row label={text('ui.flows.chain.id')} value={template.id} />
            <Row label={text('ui.flows.edit.description')} value={template.description} />
          </dl>
        ) : (
          <>
            <Field
              label={text('ui.flows.chain.id')}
              value={template.id}
              disabled={page.saving || draft.expect !== 'none'}
              onChange={(id) => page.change({ id })}
            />
            <Field
              label={text('ui.flows.edit.name')}
              value={template.name}
              disabled={page.saving}
              onChange={(name) => page.change({ name })}
            />
            <Field
              label={text('ui.flows.edit.description')}
              value={template.description}
              disabled={page.saving}
              onChange={(description) => page.change({ description })}
            />
          </>
        )}
        <ChainCheck check={page.check} shown={page.shown} />
        {page.stale && <StaleNotice onReload={page.clear} />}
        {page.error !== null && (
          <Text size="xs" role="alert" className="flows-panel-error">
            {page.error}
          </Text>
        )}
      </Stack>
    </aside>
  );
};

/**
 * The page of a flow chain: its flows in order with their steps, each a link to its editor, and what starts the next one. An own
 * chain's flows are added, removed and moved here; a built-in one is read-only, with Duplicate to edit.
 */
export const ChainStage = ({
  page,
  flows,
  clone,
}: {
  page: ChainPage;
  flows: readonly ChainableFlow[];
  clone: string | undefined;
}): ReactNode => {
  const { draft } = page;
  return (
    <div className="flows-stage">
      {draft === null ? (
        <Shown {...page.asked}>{() => null}</Shown>
      ) : (
        <Stack gap="md">
          <FlowHeader
            name={draft.template.name}
            description={draft.template.description}
            templateId={draft.template.id}
            clone={clone}
            checks={[]}
          />
          <div className="flows-workspace">
            <ChainLinks
              template={draft.template}
              readOnly={draft.readOnly}
              busy={page.saving}
              flows={flows}
              clone={clone}
              onChange={(chain) => page.change({ chain })}
            />
            <ChainPanel page={page} draft={draft} />
          </div>
        </Stack>
      )}
    </div>
  );
};
