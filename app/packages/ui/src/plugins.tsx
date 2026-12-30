import './plugins.css';
import { ExtensionId, type FeatureSwitched, isExtensionGitUrl } from '@cedarloom/core';
import { Anchor, Box, Button, Code, Group, Paper, Stack, Switch, Text, TextInput } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { useFeatureSwitch } from './feature-notice.tsx';
import { WithFindings } from './findings.tsx';
import { InNote, SidePane, useLost } from './frame.tsx';
import { inTurn } from './in-turn.ts';
import { Listing, ListingSkeleton } from './listing.tsx';
import { type Answer, dataOf, Failed, focused, focusedInPlace, Load, received, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { canInstallFromUrl, shortCommit } from './plugins-state.ts';
import { accepted, useRequest } from './request.ts';
import { InventoryTab } from './inventory.tsx';
import { PLUGINS_TABS, type PluginsTab } from './plugins-tab.ts';
import { ViewTabs } from './view-tabs.tsx';

const listed = (client: Api) => client.GET('/api/extensions');
type Listed = NonNullable<Awaited<ReturnType<typeof listed>>['data']>;
type InstalledExtension = Listed[number];
type InstalledAction = 'approve' | 'update' | 'remove';

const shellQuote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

// The commit an approval names: the version that waits, or the installed one.
const reviewed = ({ update, commit }: InstalledExtension): string => update?.commit ?? commit ?? '';

const installedCommand = (action: InstalledAction, extension: InstalledExtension): string => {
  const { id } = extension;
  if (action === 'update') return `cedarloom ext update ${id}`;
  if (action === 'remove') return `cedarloom ext remove ${id}`;
  return `cedarloom ext approve ${id} --commit ${reviewed(extension)} --confirm ${id}`;
};

// An extension write, run in turn with the others, that reads the extensions again; its data is `done`.
const useExtensionWrite = () => {
  const queries = useQueryClient();
  return useRequest(
    ({ request, done, targetId }: { request: () => Promise<Answer<Listed>>; done: string; targetId: string }) =>
      inTurn('extensions', async () => {
        try {
          const answer = await request();
          accepted(answer);
          await queries.cancelQueries({ queryKey: ['extensions'], exact: true });
          queries.setQueryData(['extensions'], received(answer));
          await queries.invalidateQueries({ queryKey: ['extensions', targetId] });
          return done;
        } catch (error) {
          void queries.invalidateQueries({ queryKey: ['extensions'], exact: true });
          throw error;
        }
      }),
  );
};
type ExtensionWrite = ReturnType<typeof useExtensionWrite>;

const FeedbackSlot = ({ write }: { write: ExtensionWrite }): ReactNode => (
  <Box className="plugins-feedback">
    {write.data !== undefined && (
      <Text size="sm" role="status" tabIndex={-1} ref={focused}>
        {write.data}
      </Text>
    )}
    {write.error !== null && <Failed message={write.error} focus />}
  </Box>
);

const postInstalledAction = (
  client: Api,
  extension: InstalledExtension,
  action: InstalledAction,
  typedId: string,
): Promise<Answer<Listed>> => {
  const params = { path: { id: extension.id } };
  if (action === 'approve') {
    const body = { confirm: typedId.trim(), commit: reviewed(extension) };
    return client.POST('/api/extensions/{id}/approve', { params, body });
  }
  if (action === 'update') return client.POST('/api/extensions/{id}/update', { params, body: { confirm: true } });
  return client.POST('/api/extensions/{id}/remove', { params, body: { confirm: true } });
};

type PaneProps = {
  client: Api;
  extension: InstalledExtension;
  /** The question the extension opens with, as after it was added. */
  asks: InstalledAction | null;
  close: () => void;
  onRemoved: (message: string) => void;
};

const useInstalled = ({ client, extension, asks, onRemoved }: PaneProps) => {
  const [asking, setAsking] = useState(asks);
  // The button that asked takes the focus back once its question is taken back.
  const [returned, setReturned] = useState<InstalledAction | null>(null);
  // The typed id counts for the commit whose review showed when it was typed, never for one that waits since.
  const [typed, setTyped] = useState({ commit: '', id: '' });
  const { id } = extension;
  const commit = reviewed(extension);
  const typedId = typed.commit === commit ? typed.id : '';
  const write = useExtensionWrite();
  // An approval answered meanwhile, as in a terminal, leaves nothing to ask.
  const asked = asking === 'approve' && extension.approved && extension.update === undefined ? null : asking;
  // What an approval shows, from `ext approve --dry-run`.
  const review = useAnswer(
    ['extensions', id, 'review', commit],
    asked === 'approve'
      ? () => client.GET('/api/extensions/{id}/review/{commit}', { params: { path: { id, commit } } })
      : null,
  );
  const ask = (action: InstalledAction | null): void => {
    setReturned(action === null ? asking : null);
    setAsking(action);
    setTyped({ commit, id: '' });
  };
  const isReady = asked !== 'approve' || (dataOf(review.answered) !== null && typedId.trim() === id);
  const confirm = async (): Promise<void> => {
    if (asked === null || !isReady || write.sending) return;
    const done = text('ui.plugins.done', { action: asked, id });
    const request = () => postInstalledAction(client, extension, asked, typedId);
    if (!(await write.send({ request, done, targetId: id }))) return;
    // A removed extension leaves the list with its column, so the list says it.
    if (asked === 'remove') onRemoved(done);
    setAsking(null);
    setTyped({ commit: '', id: '' });
  };
  const type = (value: string): void => setTyped({ commit, id: value });
  return { asked, returned, typedId, type, write, review, ask, isReady, confirm };
};
type Installed = ReturnType<typeof useInstalled>;

// The field for the id an approval is confirmed with, off until what it approves shows above.
const TypedId = ({
  id,
  installed: { typedId, type, write, review },
}: {
  id: string;
  installed: Installed;
}): ReactNode => (
  <TextInput
    size="xs"
    autoComplete="off"
    spellCheck={false}
    label={text('ui.plugins.confirm.type-id', { id })}
    value={typedId}
    disabled={write.sending || dataOf(review.answered) === null}
    onChange={(event) => type(event.currentTarget.value)}
  />
);

// The question before an approval, an update or a removal, with the command it runs; an approval takes the typed id, once
// what it approves shows above.
const Question = ({
  extension,
  action,
  installed,
}: {
  extension: InstalledExtension;
  action: InstalledAction;
  installed: Installed;
}): ReactNode => {
  const { id } = extension;
  const { write, ask, isReady, confirm } = installed;
  const lost = useLost();
  return (
    <form
      className="plugins-question"
      aria-label={text('ui.plugins.confirm.label', { action, id })}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void confirm();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        // Escape takes the question back, and only without one closes the column.
        event.stopPropagation();
        ask(null);
      }}
    >
      <Text size="sm" fw={600}>
        {text('ui.plugins.confirm.prompt', { action, id })}
      </Text>
      <Code fz="xs">{installedCommand(action, extension)}</Code>
      {action === 'approve' && <TypedId id={id} installed={installed} />}
      <Group gap="xs" justify="flex-end">
        <Button size="xs" variant="default" disabled={write.sending} onClick={() => ask(null)} ref={focusedInPlace}>
          {text('ui.feature.cancel')}
        </Button>
        <Button
          type="submit"
          size="xs"
          loading={write.sending}
          disabled={!isReady || lost}
          {...(action === 'remove' && { color: 'red.9' })}
        >
          {text('ui.plugins.confirm.button', { action })}
        </Button>
      </Group>
    </form>
  );
};

const BUTTONS = [
  ['remove', 'ui.plugins.remove'],
  ['update', 'ui.plugins.update'],
  ['approve', 'ui.plugins.approve'],
] as const;

const Buttons = ({
  extension: { approved, update },
  installed: { returned, write, ask },
}: {
  extension: InstalledExtension;
  installed: Installed;
}): ReactNode => {
  const lost = useLost();
  return BUTTONS.filter(([action]) => action !== 'approve' || !approved || update !== undefined).map(
    ([action, label]) => (
      <Button
        key={action}
        size="xs"
        variant={action === 'approve' ? 'filled' : 'default'}
        {...(action === 'remove' && { c: 'var(--cl-danger-text)' })}
        disabled={write.sending || lost}
        ref={returned === action ? focusedInPlace : undefined}
        onClick={() => ask(action)}
      >
        {text(label)}
      </Button>
    ),
  );
};

// The actions the app runs on a click without asking (`ext grant`), each with Revoke, after which it asks before each run
// again; nothing where none is granted.
const GrantedActions = ({
  client,
  extension,
  write,
}: {
  client: Api;
  extension: InstalledExtension;
  write: ExtensionWrite;
}): ReactNode => {
  const { id } = extension;
  const granted = extension.actions.filter((action) => action.granted === true);
  if (granted.length === 0) return null;
  const revoke = (action: string) =>
    write.send({
      done: text('ui.plugins.revoked', { action, id }),
      request: () =>
        client.POST('/api/extensions/{id}/actions/{action}/revoke', {
          params: { path: { id, action } },
          body: { confirm: true },
        }),
      targetId: id,
    });
  return (
    <Group gap="xs" wrap="wrap">
      <Text size="sm">{text('ui.plugins.granted')}</Text>
      {granted.map(({ name }) => (
        <Group key={name} gap={4} wrap="nowrap">
          <Code fz="xs">{name}</Code>
          <Button
            size="compact-xs"
            variant="default"
            disabled={write.sending}
            aria-label={text('ui.plugins.revoke.label', { action: name })}
            onClick={() => void revoke(name)}
          >
            {text('ui.plugins.revoke')}
          </Button>
        </Group>
      ))}
    </Group>
  );
};

// What an extension adds, by the names its manifest gives, and where it comes from.
const Facts = ({ extension }: { extension: InstalledExtension }): ReactNode => {
  const { version, source, commit, views, actions, settings, themes } = extension;
  const facts = [
    ['version', version],
    ['source', source],
    ['commit', shortCommit(commit)],
    ['views', views.map(({ name }) => name).join(', ')],
    ['actions', actions.map(({ name }) => name).join(', ')],
    ['settings', settings.map(({ name }) => name).join(', ')],
    ['themes', themes.map(({ title }) => title).join(', ')],
  ] as const;
  return (
    <dl className="plugins-facts">
      {facts.map(
        ([fact, value]) =>
          value !== undefined &&
          value !== null &&
          value !== '' && (
            <div key={fact}>
              <dt>{text('ui.plugins.fact', { fact })}</dt>
              <dd>{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
};

// An extension in the side column: what it is, what it runs without asking, and in the foot what can be done to it, each
// asked there first. One that ships with CedarLoom has its switch in the list instead.
const ExtensionPane = (props: PaneProps): ReactNode => {
  const { client, extension, close } = props;
  const { id, builtIn, replaces } = extension;
  const installed = useInstalled(props);
  const { asked, write, review } = installed;
  const buttons =
    asked === null ? (
      <Buttons extension={extension} installed={installed} />
    ) : (
      <Question extension={extension} action={asked} installed={installed} />
    );
  return (
    <SidePane title={id} onClose={close} footKey={asked} foot={builtIn === true ? undefined : buttons}>
      {/* The focus goes there, so Escape closes it. */}
      <Stack gap="sm" tabIndex={-1} ref={focusedInPlace} className="plugins-pane">
        {builtIn === true && <Text size="sm">{text('ui.settings.description', { feature: id })}</Text>}
        <StateBadge extension={extension} />
        <Facts extension={extension} />
        {replaces !== undefined && <Text size="sm">{text('ui.plugins.replaces', { id, source: replaces })}</Text>}
        <GrantedActions client={client} extension={extension} write={write} />
        <FeedbackSlot write={write} />
        {asked === 'approve' && (
          <Shown {...review}>
            {({ output }) => (
              <Code block tabIndex={0} className="plugins-review">
                {output}
              </Code>
            )}
          </Shown>
        )}
      </Stack>
    </SidePane>
  );
};

// Whether an extension runs: built in, approved, or what waits for the owner.
const StateBadge = ({ extension: { builtIn, approved, update } }: { extension: InstalledExtension }): ReactNode => {
  if (builtIn === true)
    return (
      <StatusBadge kind="trigger" status="builtin">
        {text('ui.plugins.built-in')}
      </StatusBadge>
    );
  if (approved && update === undefined)
    return (
      <StatusBadge kind="doctor" status="pass">
        {text('ui.plugins.approved')}
      </StatusBadge>
    );
  return (
    <StatusBadge kind="feature" status="security">
      {approved && update !== undefined
        ? text('ui.plugins.waiting', { version: update.version })
        : text('ui.extension.unapproved', { builtIn: 'false' })}
    </StatusBadge>
  );
};

// The feature switch in the user config of an extension that ships with CedarLoom; what it came to stands under the page's title.
const BuiltInSwitch = ({ client, extension }: { client: Api; extension: InstalledExtension }): ReactNode => {
  const { id, approved } = extension;
  const lost = useLost();
  const run = useFeatureSwitch(client);
  const [switched, setSwitched] = useState<FeatureSwitched | null>(null);
  const switching = useRequest(async () => {
    setSwitched(await run(id, 'user', !approved));
  });
  return (
    <>
      <Switch
        checked={approved}
        disabled={switching.sending || lost}
        aria-label={id}
        onChange={() => void switching.send()}
      />
      <InNote>
        {switching.error !== null && <Failed message={switching.error} focus />}
        {!switching.sending && switching.error === null && switched !== null && (
          <WithFindings findings={switched.findings}>
            <Text size="sm" role="status">
              {text('ui.feature.on', { feature: id, on: String(approved) })}
            </Text>
          </WithFindings>
        )}
      </InNote>
    </>
  );
};

const COLUMNS = ['name', 'what', 'state'] as const;

const rowOf = (client: Api, extension: InstalledExtension, open: () => void): [string, ...ReactNode[]] => {
  const { id, version, builtIn, views, actions, themes } = extension;
  return [
    id,
    <Stack key="name" gap={2}>
      <Anchor component="button" type="button" size="sm" className="plugins-name" data-opens onClick={open}>
        {id}
      </Anchor>
      <Text size="sm" c="dimmed">
        {version}
      </Text>
    </Stack>,
    builtIn === true
      ? text('ui.settings.description', { feature: id })
      : [...new Set([...views, ...actions, ...themes].map(({ name }) => name))].join(', '),
    <Group key="state" gap="xs">
      {builtIn === true && <BuiltInSwitch client={client} extension={extension} />}
      <StateBadge extension={extension} />
    </Group>,
  ];
};

const InstalledPlugins = ({ client }: { client: Api }): ReactNode => {
  const [notice, setNotice] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <Load
      queryKey={['extensions']}
      request={() => client.GET('/api/extensions')}
      pending={<ListingSkeleton columns={COLUMNS} lines={2} />}
    >
      {(extensions) => {
        const extension = extensions.find(({ id }) => id === opened);
        return (
          <Stack gap="md">
            {notice !== null && (
              <InNote>
                <Text size="sm" role="status" tabIndex={-1} ref={focused}>
                  {notice}
                </Text>
              </InNote>
            )}
            <Text size="sm" c="dimmed">
              {text('ui.plugins.installed.lead')}
            </Text>
            <Listing
              columns={COLUMNS}
              empty={text('ui.plugins.none')}
              rows={extensions.map((one) => rowOf(client, one, () => setOpened(one.id)))}
            />
            {extension !== undefined && (
              <ExtensionPane
                key={extension.id}
                client={client}
                extension={extension}
                asks={null}
                close={() => setOpened(null)}
                onRemoved={setNotice}
              />
            )}
          </Stack>
        );
      }}
    </Load>
  );
};

const UrlCommandPreview = ({ url, typedId, ready }: { url: string; typedId: string; ready: boolean }): ReactNode => {
  const preview = ready
    ? `cedarloom ext add ${shellQuote(url.trim())} --id ${typedId.trim()}`
    : text('ui.plugins.url.preview.empty');
  return (
    <Box className="plugins-command-slot">
      {ready ? (
        <Code fz="xs">{preview}</Code>
      ) : (
        <Text size="xs" c="dimmed">
          {preview}
        </Text>
      )}
    </Box>
  );
};

type UrlInstallFormProps = {
  url: string;
  typedId: string;
  urlError: string | undefined;
  idError: string | undefined;
  ready: boolean;
  write: ExtensionWrite;
  onUrl: (value: string) => void;
  onTypedId: (value: string) => void;
  onBlurUrl: () => void;
  onBlurId: () => void;
  onInstall: () => void;
};

const UrlInstallForm = (props: UrlInstallFormProps): ReactNode => (
  <Paper withBorder radius="md" p="md">
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (props.ready && !props.write.sending) props.onInstall();
      }}
    >
      <Stack gap="md">
        <TextInput
          label={text('ui.plugins.url.repo.label')}
          description={text('ui.plugins.url.repo.hint')}
          placeholder="https://github.com/org/extension.git"
          autoComplete="off"
          spellCheck={false}
          error={props.urlError}
          value={props.url}
          disabled={props.write.sending}
          onChange={(e) => props.onUrl(e.currentTarget.value)}
          onBlur={props.onBlurUrl}
        />
        <TextInput
          label={text('ui.plugins.url.id.label')}
          description={text('ui.plugins.url.id.hint')}
          placeholder="my-extension"
          autoComplete="off"
          spellCheck={false}
          error={props.idError}
          value={props.typedId}
          disabled={props.write.sending}
          onChange={(e) => props.onTypedId(e.currentTarget.value)}
          onBlur={props.onBlurId}
        />
        <UrlCommandPreview url={props.url} typedId={props.typedId} ready={props.ready} />
        <Group>
          <Button type="submit" disabled={!props.ready || props.write.sending} loading={props.write.sending}>
            {text('ui.plugins.url.install')}
          </Button>
        </Group>
        <FeedbackSlot write={props.write} />
      </Stack>
    </form>
  </Paper>
);

const urlValidationErrors = (url: string, typedId: string, urlTouched: boolean, idTouched: boolean) => ({
  urlError:
    urlTouched && url.trim() !== '' && !isExtensionGitUrl(url.trim()) ? text('ui.plugins.url.repo.invalid') : undefined,
  idError:
    idTouched && typedId.trim() !== '' && !ExtensionId.safeParse(typedId.trim()).success
      ? text('ui.plugins.url.id.invalid')
      : undefined,
});

// An extension just added, in the side column with the question whether it may run.
const Added = ({ client, id, close }: { client: Api; id: string; close: () => void }): ReactNode => {
  const extension = dataOf(useAnswer(['extensions'], () => client.GET('/api/extensions')).answered)?.find(
    (one) => one.id === id,
  );
  if (extension === undefined) return null;
  return <ExtensionPane client={client} extension={extension} asks="approve" close={close} onRemoved={close} />;
};

const AddPluginFromUrl = ({ client }: { client: Api }): ReactNode => {
  const [added, setAdded] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [typedId, setTypedId] = useState('');
  const [urlTouched, setUrlTouched] = useState(false);
  const [idTouched, setIdTouched] = useState(false);
  const write = useExtensionWrite();
  const ready = canInstallFromUrl(url, typedId);
  const { urlError, idError } = urlValidationErrors(url, typedId, urlTouched, idTouched);
  const install = async (): Promise<void> => {
    if (!ready) return;
    const cleanUrl = url.trim();
    const cleanId = typedId.trim();
    const ok = await write.send({
      done: text('ui.plugins.done', { action: 'install', id: cleanId }),
      request: () => client.POST('/api/extensions/install-url', { body: { url: cleanUrl, id: cleanId } }),
      targetId: cleanId,
    });
    if (ok) {
      setAdded(cleanId);
      setUrl('');
      setTypedId('');
      setUrlTouched(false);
      setIdTouched(false);
    }
  };
  return (
    <Stack gap="md" maw={640}>
      <Box className="plugins-warning" role="note" aria-label={text('ui.plugins.url.warning.label')}>
        <Text size="sm">{text('ui.plugins.url.warning')}</Text>
      </Box>
      <UrlInstallForm
        url={url}
        typedId={typedId}
        urlError={urlError}
        idError={idError}
        ready={ready}
        write={write}
        onUrl={setUrl}
        onTypedId={setTypedId}
        onBlurUrl={() => setUrlTouched(true)}
        onBlurId={() => setIdTouched(true)}
        onInstall={() => void install()}
      />
      {added !== null && <Added key={added} client={client} id={added} close={() => setAdded(null)} />}
    </Stack>
  );
};

/** The plugins of Settings, under connections, with three tabs: Installed, Inventory and Add from URL. */
export const Plugins = ({ client, tab }: { client: Api; tab: PluginsTab }): ReactNode => (
  <ViewTabs
    tabs={PLUGINS_TABS}
    tab={tab}
    name={(one) => text('ui.plugins.tab', { tab: one })}
    panels={{
      installed: <InstalledPlugins client={client} />,
      inventory: <InventoryTab client={client} />,
      url: <AddPluginFromUrl client={client} />,
    }}
  />
);
