import { Button, Group, List, Modal, Radio, SegmentedControl, Stack, Text, TextInput } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useState } from 'react';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { useLost } from './frame.tsx';
import { dataOf, FailedAnswer, Pending, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';
import { type Said, SaidLine } from './said.tsx';

type Plan = components['schemas']['WatchPlan'];
type Change = components['schemas']['ProjectChange'];
type Way = 'folder' | 'repo' | 'owner';
type Mode = 'maintain' | 'active';
type PlanQuery = { folder?: string; name?: string };

const WAYS: readonly Way[] = ['folder', 'repo', 'owner'];
const MODES: readonly Mode[] = ['maintain', 'active'];

// Sends one change, then has every view read anew: the watch list stands behind most of them.
const useChange = (client: Api, made: (change: Change) => void) => {
  const queries = useQueryClient();
  return useRequest(async (change: Change) => {
    accepted(await client.POST('/api/projects/change', { body: change }));
    void queries.invalidateQueries();
    made(change);
  });
};

// `before` runs before each change is sent.
const useLastChange = (client: Api, before: () => void) => {
  const [last, setLast] = useState<{ id: number; target: string; removed: boolean } | null>(null);
  const request = useChange(client, (change) =>
    setLast((previous) => ({
      id: (previous?.id ?? 0) + 1,
      target: change.target,
      removed: change.change === 'remove',
    })),
  );
  const send = (change: Change): void => {
    before();
    void request.send(change);
  };
  const said: Said | null =
    last === null
      ? null
      : {
          id: last.id,
          name: last.target,
          words: text(last.removed ? 'ui.add.removed' : 'ui.add.restored', { target: last.target }),
          undo: last.removed ? () => send({ change: 'restore', target: last.target }) : null,
          isControlGone: last.removed,
        };
  const clear = (): void => {
    request.reset();
    setLast(null);
  };
  return { request, send, said, clear };
};

const Removal = createContext<{
  client: Api;
  remove: (target: string) => void;
  /** Whether the page's line is that of a removal, and what takes it away, as after a change of another kind. */
  says: boolean;
  clear: () => void;
} | null>(null);

/** The removals of the page, null outside them. */
export const useRemovals = () => use(Removal);

/** Removes projects with `cedarloom watch remove`: `said` is the line of the last one, with its Undo, which stays beside why a change of another kind was `refused`. */
export const Removals = ({
  client,
  refused,
  reset,
  children,
}: {
  client: Api;
  refused: string | null;
  /** Forgets `refused`. */
  reset: () => void;
  children: ReactNode;
}): ReactNode => {
  const { request, send, said, clear } = useLastChange(client, reset);
  const remove = (target: string): void => {
    if (!request.sending) send({ change: 'remove', target });
  };
  const says = said !== null || request.error !== null;
  return (
    <Removal value={{ client, remove, says, clear }}>
      <SaidLine said={said} failed={says ? (refused ?? request.error) : null} />
      {children}
    </Removal>
  );
};

/** The button that stops watching a project; nothing where the app only reads. */
export const RemoveProject = ({ repo }: { repo: string }): ReactNode => {
  const removal = use(Removal);
  const readOnly = useReadOnly();
  const lost = useLost();
  if (readOnly || removal === null) return null;
  return (
    <Button
      size="compact-sm"
      variant="subtle"
      color="gray"
      disabled={lost}
      aria-label={text('ui.add.remove-name', { repo })}
      onClick={() => removal.remove(repo)}
    >
      {text('ui.add.remove')}
    </Button>
  );
};

const LeftOut = ({ leftOut }: { leftOut: Plan['leftOut'] }): ReactNode =>
  leftOut.length > 0 && (
    <>
      <Text size="sm" fw={600}>
        {text('ui.add.left-out')}
      </Text>
      <List size="sm">
        {leftOut.map(({ repo, why }) => (
          <List.Item key={repo}>{text('ui.add.why', { repo, why })}</List.Item>
        ))}
      </List>
    </>
  );

// What adding the plan's target brings.
const Brings = ({ plan }: { plan: Plan }): ReactNode => (
  <Stack gap={4}>
    <Text size="sm" fw={600}>
      {text('ui.add.entry', { target: plan.target })}
    </Text>
    {plan.path !== null && <Text size="sm">{text('ui.add.at', { path: plan.path })}</Text>}
    {!plan.target.includes('/') && (
      <>
        <Text size="sm">{text('ui.add.comes-in', { count: plan.repos.length, names: plan.repos.join(', ') })}</Text>
        {plan.ownModes.map(({ repo, workMode }) => (
          <Text key={repo} size="sm">
            {text('ui.add.own-mode', { repo, mode: text('ui.work-mode', { mode: workMode }) })}
          </Text>
        ))}
        <LeftOut leftOut={plan.leftOut} />
      </>
    )}
    {plan.labels.map(({ repo, names }) => (
      <Text key={repo} size="sm">
        {text('ui.add.labels', { repo, names: names.join(', ') })}
      </Text>
    ))}
    {plan.unread.length > 0 && <Text size="sm">{text('ui.add.unread', { names: plan.unread.join(', ') })}</Text>}
  </Stack>
);

const Confirm = ({ client, plan, close }: { client: Api; plan: Plan; close: () => void }): ReactNode => {
  const [mode, setMode] = useState<Mode>('maintain');
  const request = useChange(client, close);
  const lost = useLost();
  return (
    <Stack gap="sm">
      <Brings plan={plan} />
      <Radio.Group label={text('ui.column', { column: 'work_mode' })} value={mode} onChange={setMode}>
        <Stack gap={4} mt={4}>
          {MODES.map((one) => (
            <Radio
              key={one}
              value={one}
              label={text('ui.work-mode', { mode: one })}
              description={text('ui.work-mode.does', { mode: one })}
            />
          ))}
        </Stack>
      </Radio.Group>
      {request.error !== null && (
        <Text size="sm" c="red" role="alert">
          {request.error}
        </Text>
      )}
      <Group justify="flex-end">
        <Button variant="default" onClick={close}>
          {text('ui.projects.ask.cancel')}
        </Button>
        <Button
          loading={request.sending}
          disabled={lost}
          onClick={() => void request.send({ change: 'add', target: plan.target, path: plan.path, workMode: mode })}
        >
          {text('ui.add.action')}
        </Button>
      </Group>
    </Stack>
  );
};

// The plan of `query`, which `children` shows once it is read; reading it writes nothing.
const Planned = ({
  client,
  query,
  quiet = false,
  children,
}: {
  client: Api;
  query: PlanQuery;
  /** Whether a failure says nothing, as for a start folder that is no repository. */
  quiet?: boolean;
  children: (plan: Plan) => ReactNode;
}): ReactNode => {
  const { answered, again } = useAnswer(['watch-plan', query], () =>
    client.GET('/api/projects/plan', { params: { query } }),
  );
  if (answered === null) return <Pending reads={undefined} />;
  const plan = dataOf(answered);
  if (plan !== null) return children(plan);
  return quiet ? null : <FailedAnswer answered={answered} again={again} />;
};

// One input and the button that reads what it would change.
const Ask = ({ label, ask }: { label: string; ask: (value: string) => void }): ReactNode => {
  const [value, setValue] = useState('');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim() !== '') ask(value.trim());
      }}
    >
      <Group align="flex-end" wrap="nowrap">
        <TextInput
          label={label}
          value={value}
          onChange={({ currentTarget }) => setValue(currentTarget.value)}
          flex={1}
          data-autofocus
        />
        <Button type="submit" variant="default">
          {text('ui.add.show')}
        </Button>
      </Group>
    </form>
  );
};

// Before a path is pasted, the folder way shows the folder the app was started in.
const queryOf = (way: Way, asked: string | null): PlanQuery | null => {
  if (way === 'folder') return asked === null ? {} : { folder: asked };
  return asked === null ? null : { name: asked };
};

const AddWay = ({ client, way, close }: { client: Api; way: Way; close: () => void }): ReactNode => {
  const [asked, setAsked] = useState<string | null>(null);
  const query = queryOf(way, asked);
  return (
    <Stack gap="sm">
      <Ask label={text('ui.add.input', { way })} ask={setAsked} />
      {query !== null && (
        <Planned key={asked ?? ''} client={client} query={query} quiet={asked === null}>
          {(plan) =>
            plan.watched ? (
              <Text size="sm">{text('ui.add.watched', { target: plan.target })}</Text>
            ) : (
              <Confirm client={client} plan={plan} close={close} />
            )
          }
        </Planned>
      )}
    </Stack>
  );
};

const AddForm = ({ client, close }: { client: Api; close: () => void }): ReactNode => {
  const [way, setWay] = useState<Way>('folder');
  return (
    <Stack gap="sm">
      <SegmentedControl
        value={way}
        onChange={setWay}
        transitionDuration={0}
        data={WAYS.map((value) => ({ value, label: text('ui.add.way', { way: value }) }))}
      />
      <AddWay key={way} client={client} way={way} close={close} />
    </Stack>
  );
};

// A button that opens a dialog; nothing where the app only reads.
const Asking = ({
  label,
  name,
  title,
  variant,
  children,
}: {
  label: string;
  name?: string;
  title: string;
  variant: 'default' | 'subtle';
  children: (close: () => void) => ReactNode;
}): ReactNode => {
  const readOnly = useReadOnly();
  // Each opening is an object of its own, so a request of an earlier one closes no later one.
  const [open, setOpen] = useState<object | null>(null);
  const queries = useQueryClient();
  if (readOnly) return null;
  // On every close, as a refused change may have written before it failed: a label that was not created, say.
  const close = (): void => {
    setOpen((now) => (now === open ? null : now));
    void queries.invalidateQueries();
  };
  return (
    <>
      <Button size="compact-sm" variant={variant} aria-label={name} onClick={() => setOpen({})}>
        {label}
      </Button>
      <Modal
        opened={open !== null}
        onClose={close}
        title={title}
        size="lg"
        closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
      >
        {open !== null && children(close)}
      </Modal>
    </>
  );
};

/** Add project: a folder, a repository or an account, each shown before it is written. */
export const AddProject = ({ client }: { client: Api }): ReactNode => (
  <Group justify="flex-end">
    <Asking label={text('ui.add.action')} title={text('ui.add.action')} variant="default">
      {(close) => <AddForm client={client} close={close} />}
    </Asking>
  </Group>
);

const Move = ({ client, repo, close }: { client: Api; repo: string; close: () => void }): ReactNode => {
  const [asked, setAsked] = useState<string | null>(null);
  const request = useChange(client, close);
  const lost = useLost();
  return (
    <Stack gap="sm">
      <Ask label={text('ui.add.input', { way: 'folder' })} ask={setAsked} />
      {asked !== null && (
        <Planned key={asked} client={client} query={{ folder: asked }}>
          {({ target, path }) =>
            target.toLowerCase() !== repo.toLowerCase() || path === null ? (
              <Text size="sm">{text('ui.add.other', { target, repo })}</Text>
            ) : (
              <>
                <Text size="sm">{text('ui.add.moves', { repo, path })}</Text>
                {request.error !== null && (
                  <Text size="sm" c="red" role="alert">
                    {request.error}
                  </Text>
                )}
                <Group justify="flex-end">
                  <Button variant="default" onClick={close}>
                    {text('ui.projects.ask.cancel')}
                  </Button>
                  <Button
                    loading={request.sending}
                    disabled={lost}
                    onClick={() => void request.send({ change: 'folder', target: repo, path })}
                  >
                    {text('ui.add.move')}
                  </Button>
                </Group>
              </>
            )
          }
        </Planned>
      )}
    </Stack>
  );
};

/** Change folder: sets the path of a project whose folder moved or is not set. */
const ChangeFolder = ({ client, repo }: { client: Api; repo: string }): ReactNode => (
  <Asking
    label={text('ui.add.move')}
    name={text('ui.add.move-name', { repo })}
    title={text('ui.add.move-name', { repo })}
    variant="subtle"
  >
    {(close) => <Move client={client} repo={repo} close={close} />}
  </Asking>
);

/** What a project's row offers: Change folder where its folder is not there, and Remove. */
export const ProjectTools = ({ repo, clone }: { repo: string; clone: string | null | undefined }): ReactNode => {
  const removal = use(Removal);
  if (removal === null) return null;
  return (
    <Group gap={4}>
      {clone === null && <ChangeFolder client={removal.client} repo={repo} />}
      <RemoveProject repo={repo} />
    </Group>
  );
};
