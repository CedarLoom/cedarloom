import './plugins.css';
import { ExtensionId, type FeatureSwitched, isExtensionGitUrl } from '@cedarloom/core';
import { Box, Button, Code, Group, Paper, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { ConfirmBox } from './confirm-box.tsx';
import { useFeatureSwitch } from './feature-notice.tsx';
import { WithFindings } from './findings.tsx';
import { inTurn } from './in-turn.ts';
import { type Answer, Failed, focused, Load, received } from './load.tsx';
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

// What an approval shows, from `ext approve --dry-run`, and the field for the id, which only a shown review has.
const ApprovalReview = (props: {
  client: Api;
  extension: InstalledExtension;
  typedId: string;
  sending: boolean;
  onTypedId: (value: string) => void;
}): ReactNode => {
  const { client, extension, typedId, sending, onTypedId } = props;
  const { id } = extension;
  const commit = reviewed(extension);
  return (
    <Load
      queryKey={['extensions', id, 'review', commit]}
      request={() => client.GET('/api/extensions/{id}/review/{commit}', { params: { path: { id, commit } } })}
    >
      {({ output }) => (
        <Stack gap="xs">
          <Code
            block
            tabIndex={0}
            style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '55vh', overflow: 'auto' }}
          >
            {output}
          </Code>
          <TextInput
            size="xs"
            autoComplete="off"
            spellCheck={false}
            label={text('ui.plugins.confirm.type-id', { id })}
            value={typedId}
            disabled={sending}
            onChange={(event) => onTypedId(event.currentTarget.value)}
          />
        </Stack>
      )}
    </Load>
  );
};

const InstalledConfirm = (props: {
  client: Api;
  extension: InstalledExtension;
  action: InstalledAction;
  typedId: string;
  sending: boolean;
  onTypedId: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}): ReactNode => {
  const { client, extension, action, typedId, sending, onTypedId, onConfirm, onCancel } = props;
  const { id } = extension;
  const needsTypedId = action === 'approve';
  const disabled = needsTypedId && typedId.trim() !== id;
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!disabled && !sending) onConfirm();
      }}
    >
      <ConfirmBox
        label={text('ui.plugins.confirm.label', { action, id })}
        prompt={text('ui.plugins.confirm.prompt', { action, id })}
        sending={sending}
        disabled={disabled}
        confirmLabel={text('ui.plugins.confirm.button', { action })}
        onConfirm={onConfirm}
        onCancel={onCancel}
      >
        <Code fz="xs">{installedCommand(action, extension)}</Code>
        {needsTypedId && (
          <ApprovalReview
            client={client}
            extension={extension}
            typedId={typedId}
            sending={sending}
            onTypedId={onTypedId}
          />
        )}
      </ConfirmBox>
    </form>
  );
};

const InstalledHeader = (props: {
  extension: InstalledExtension;
  sending: boolean;
  onAsk: (action: InstalledAction, button: HTMLButtonElement) => void;
}): ReactNode => {
  const { extension, sending, onAsk } = props;
  const { id, version, approved, update } = extension;
  return (
    <Group gap="sm" justify="space-between" wrap="wrap">
      <Group gap="sm">
        <Title order={2} size="h4" id={`plugin-installed-${id}`}>
          <Code fz="inherit">{id}</Code>
        </Title>
        <Text size="sm" c="dimmed">
          {version}
        </Text>
        {!approved && (
          <StatusBadge kind="feature" status="security">
            {text('ui.extension.unapproved', { builtIn: 'false' })}
          </StatusBadge>
        )}
        {update !== undefined && (
          <StatusBadge kind="feature" status="security">
            {text('ui.plugins.waiting', { version: update.version })}
          </StatusBadge>
        )}
      </Group>
      <Group gap="xs">
        {(!approved || update !== undefined) && (
          <Button size="xs" variant="light" disabled={sending} onClick={(e) => onAsk('approve', e.currentTarget)}>
            {text('ui.plugins.approve')}
          </Button>
        )}
        <Button size="xs" variant="default" disabled={sending} onClick={(e) => onAsk('update', e.currentTarget)}>
          {text('ui.plugins.update')}
        </Button>
        <Button
          size="xs"
          variant="light"
          color="red"
          disabled={sending}
          onClick={(e) => onAsk('remove', e.currentTarget)}
        >
          {text('ui.plugins.remove')}
        </Button>
      </Group>
    </Group>
  );
};

const ExtensionMeta = ({ source, commit }: { source: string | undefined; commit: string | undefined }): ReactNode => {
  const commitShort = shortCommit(commit);
  if (source === undefined && commitShort === null) return null;
  return (
    <Group gap="sm" wrap="wrap">
      {source !== undefined && (
        <Text size="xs" c="dimmed">
          {source}
        </Text>
      )}
      {commitShort !== null && <Code fz="xs">{commitShort}</Code>}
    </Group>
  );
};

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

type InstalledRowProps = { client: Api; extension: InstalledExtension; onRemoved: (message: string) => void };

const useInstalledRow = ({ client, extension, onRemoved }: InstalledRowProps) => {
  const [asking, setAsking] = useState<InstalledAction | null>(null);
  // The typed id counts for the commit whose review showed when it was typed, never for one that waits since.
  const [typed, setTyped] = useState({ commit: '', id: '' });
  const commit = reviewed(extension);
  const typedId = typed.commit === commit ? typed.id : '';
  const setTypedId = (id: string): void => setTyped({ commit, id });
  const write = useExtensionWrite();
  const opener = useRef<HTMLButtonElement | null>(null);
  const open = (action: InstalledAction, button: HTMLButtonElement): void => {
    opener.current = button;
    setAsking(action);
    setTypedId('');
  };
  const close = (restoreFocus: boolean): void => {
    setAsking(null);
    setTypedId('');
    if (restoreFocus) opener.current?.focus();
  };
  const confirm = async (): Promise<void> => {
    if (asking === null) return;
    const action = asking;
    const done = text('ui.plugins.done', { action, id: extension.id });
    const request = () => postInstalledAction(client, extension, action, typedId);
    if (!(await write.send({ request, done, targetId: extension.id }))) return;
    // A removed extension leaves the list with its row, so the list says it.
    if (action === 'remove') onRemoved(done);
    close(false);
  };
  return { asking, typedId, setTypedId, write, open, close, confirm };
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

const InstalledRow = (props: InstalledRowProps): ReactNode => {
  const { extension } = props;
  const { asking, typedId, setTypedId, write, open, close, confirm } = useInstalledRow(props);
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={`plugin-installed-${extension.id}`}>
      <Stack gap="xs">
        <InstalledHeader extension={extension} sending={write.sending} onAsk={open} />
        <ExtensionMeta source={extension.source} commit={extension.commit} />
        <GrantedActions client={props.client} extension={extension} write={write} />
        {asking !== null && !(asking === 'approve' && extension.approved && extension.update === undefined) && (
          <InstalledConfirm
            client={props.client}
            extension={extension}
            action={asking}
            typedId={typedId}
            sending={write.sending}
            onTypedId={setTypedId}
            onConfirm={() => void confirm()}
            onCancel={() => close(true)}
          />
        )}
        <FeedbackSlot write={write} />
      </Stack>
    </Paper>
  );
};

// An extension that ships with CedarLoom: its feature switch in the user config, the copy whose place it takes and what it runs
// without asking.
const BuiltInRow = ({ client, extension }: { client: Api; extension: InstalledExtension }): ReactNode => {
  const { id, version, approved, replaces } = extension;
  const run = useFeatureSwitch(client);
  const [switched, setSwitched] = useState<FeatureSwitched | null>(null);
  const switching = useRequest(async () => {
    setSwitched(await run(id, 'user', !approved));
  });
  const write = useExtensionWrite();
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={`plugin-installed-${id}`}>
      <Stack gap="xs">
        <Group gap="sm" justify="space-between" wrap="wrap">
          <Group gap="sm">
            <Title order={2} size="h4" id={`plugin-installed-${id}`}>
              <Code fz="inherit">{id}</Code>
            </Title>
            <Text size="sm" c="dimmed">
              {version}
            </Text>
            <StatusBadge kind="trigger" status="builtin">
              {text('ui.plugins.built-in')}
            </StatusBadge>
          </Group>
          <Switch
            checked={approved}
            disabled={switching.sending}
            aria-labelledby={`plugin-installed-${id}`}
            onChange={() => void switching.send()}
          />
        </Group>
        <Text size="sm" c="dimmed">
          {text('ui.settings.description', { feature: id })}
        </Text>
        {replaces !== undefined && <Text size="sm">{text('ui.plugins.replaces', { id, source: replaces })}</Text>}
        <GrantedActions client={client} extension={extension} write={write} />
        {switching.error !== null && <Failed message={switching.error} focus />}
        {!switching.sending && switching.error === null && switched !== null && (
          <WithFindings findings={switched.findings}>
            <Text size="sm" role="status">
              {text('ui.feature.on', { feature: id, on: String(approved) })}
            </Text>
          </WithFindings>
        )}
        <FeedbackSlot write={write} />
      </Stack>
    </Paper>
  );
};

const InstalledPlugins = ({ client }: { client: Api }): ReactNode => {
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <Load queryKey={['extensions']} request={() => client.GET('/api/extensions')}>
      {(extensions) => (
        <Stack gap="md">
          {notice !== null && (
            <Text size="sm" role="status" tabIndex={-1} ref={focused}>
              {notice}
            </Text>
          )}
          <Text size="sm" c="dimmed">
            {text('ui.plugins.installed.lead')}
          </Text>
          {extensions.map((extension) =>
            extension.builtIn === true ? (
              <BuiltInRow key={extension.id} client={client} extension={extension} />
            ) : (
              <InstalledRow key={extension.id} client={client} extension={extension} onRemoved={setNotice} />
            ),
          )}
        </Stack>
      )}
    </Load>
  );
};

const UrlCommandPreview = ({ url, typedId, ready }: { url: string; typedId: string; ready: boolean }): ReactNode => {
  const preview = ready
    ? `cedarloom ext add ${shellQuote(url.trim())} --id ${typedId.trim()} && cedarloom ext approve ${typedId.trim()}`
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

const AddPluginFromUrl = ({ client }: { client: Api }): ReactNode => {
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
    </Stack>
  );
};

/** Plugins page with three tabs: Installed, Inventory and Add from URL. */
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
