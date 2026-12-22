import './plugins.css';
import { ExtensionId, isExtensionGitUrl } from '@cedarloom/core';
import { Box, Button, Code, Group, Paper, Stack, Text, TextInput, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { ConfirmBox } from './confirm-box.tsx';
import { inTurn } from './in-turn.ts';
import { Empty } from './listing.tsx';
import { type Answer, dataOf, Failed, failureOf, focused, Load, received, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { canApproveInstalled, canInstallFromUrl, shortCommit } from './plugins-state.ts';
import { accepted, useRequest } from './request.ts';
import { InventoryTab } from './inventory.tsx';
import { PLUGINS_TABS, type PluginsTab } from './plugins-tab.ts';
import { ViewTabs } from './view-tabs.tsx';

const listed = (client: Api) => client.GET('/api/extensions');
type Listed = NonNullable<Awaited<ReturnType<typeof listed>>['data']>;
type InstalledExtension = Listed[number];
type CatalogExtension = components['schemas']['ExtensionCatalog'][number];
type InstalledAction = 'approve' | 'update' | 'remove';

const shellQuote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

const installedCommand = (action: InstalledAction, id: string, catalog: InstalledExtension['catalog']): string => {
  if (action === 'update') return `cedarloom ext update ${id}`;
  if (action === 'remove') return `cedarloom ext remove ${id}`;
  return catalog === 'match' ? `cedarloom ext approve ${id} --yes` : `cedarloom ext approve ${id} --confirm ${id}`;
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
          await queries.invalidateQueries({ queryKey: ['extensions'], exact: true });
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

const InstalledConfirm = (props: {
  extension: InstalledExtension;
  action: InstalledAction;
  typedId: string;
  sending: boolean;
  onTypedId: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}): ReactNode => {
  const { extension, action, typedId, sending, onTypedId, onConfirm, onCancel } = props;
  const { id, catalog } = extension;
  const needsTypedId = action === 'approve' && catalog !== 'match';
  const disabled = action === 'approve' && !canApproveInstalled(catalog, id, typedId);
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
        <Code fz="xs">{installedCommand(action, id, catalog)}</Code>
        {needsTypedId && (
          <TextInput
            size="xs"
            autoComplete="off"
            spellCheck={false}
            label={text('ui.plugins.confirm.type-id', { id })}
            value={typedId}
            disabled={sending}
            onChange={(event) => onTypedId(event.currentTarget.value)}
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
  const { id, version, approved } = extension;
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
            {text('ui.extension.unapproved')}
          </StatusBadge>
        )}
      </Group>
      <Group gap="xs">
        {!approved && (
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
    const confirm = extension.catalog === 'match' ? (true as const) : typedId.trim();
    const body = extension.commit !== undefined ? { confirm, commit: extension.commit } : { confirm };
    return client.POST('/api/extensions/{id}/approve', { params, body });
  }
  if (action === 'update') return client.POST('/api/extensions/{id}/update', { params, body: { confirm: true } });
  return client.POST('/api/extensions/{id}/remove', { params, body: { confirm: true } });
};

type InstalledRowProps = { client: Api; extension: InstalledExtension; onRemoved: (message: string) => void };

const useInstalledRow = ({ client, extension, onRemoved }: InstalledRowProps) => {
  const [asking, setAsking] = useState<InstalledAction | null>(null);
  const [typedId, setTypedId] = useState('');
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
        {asking !== null && !(asking === 'approve' && extension.approved) && (
          <InstalledConfirm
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
          {extensions.length === 0 ? (
            <Empty>{text('ui.plugins.installed.empty')}</Empty>
          ) : (
            <>
              <Text size="sm" c="dimmed">
                {text('ui.plugins.installed.lead')}
              </Text>
              {extensions.map((extension) => (
                <InstalledRow key={extension.id} client={client} extension={extension} onRemoved={setNotice} />
              ))}
            </>
          )}
        </Stack>
      )}
    </Load>
  );
};

const ApprovedHeader = (props: {
  id: string;
  installed: boolean;
  disabled: boolean;
  onAsk: (button: HTMLButtonElement) => void;
}): ReactNode => (
  <Group gap="sm" justify="space-between" wrap="wrap">
    <Group gap="sm">
      <Title order={2} size="h4" id={`plugin-approved-${props.id}`}>
        <Code fz="inherit">{props.id}</Code>
      </Title>
      {props.installed && (
        <StatusBadge kind="feature" status="on">
          {text('ui.plugins.installed-badge')}
        </StatusBadge>
      )}
    </Group>
    <Button size="xs" disabled={props.installed || props.disabled} onClick={(e) => props.onAsk(e.currentTarget)}>
      {text('ui.plugins.install')}
    </Button>
  </Group>
);

type ApprovedRowProps = { client: Api; entry: CatalogExtension; installed: boolean; loadingInstalled: boolean };

const ApprovedRow = ({ client, entry, installed, loadingInstalled }: ApprovedRowProps): ReactNode => {
  const { id, repository, commit, description } = entry;
  const [asking, setAsking] = useState(false);
  const write = useExtensionWrite();
  const opener = useRef<HTMLButtonElement | null>(null);
  const install = async (): Promise<void> => {
    const ok = await write.send({
      done: text('ui.plugins.done', { action: 'install', id }),
      request: () => client.POST('/api/extensions/install-approved', { body: { id, confirm: true } }),
      targetId: id,
    });
    if (ok) setAsking(false);
  };
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={`plugin-approved-${id}`}>
      <Stack gap="xs">
        <ApprovedHeader
          id={id}
          installed={installed}
          disabled={loadingInstalled || write.sending}
          onAsk={(btn) => {
            opener.current = btn;
            setAsking(true);
          }}
        />
        {description !== undefined && <Text size="sm">{description}</Text>}
        <ExtensionMeta source={repository} commit={commit} />
        {asking && (
          <ConfirmBox
            label={text('ui.plugins.confirm.label', { action: 'install', id })}
            prompt={text('ui.plugins.confirm.prompt', { action: 'install', id })}
            sending={write.sending}
            confirmLabel={text('ui.plugins.confirm.button', { action: 'install' })}
            onConfirm={() => void install()}
            onCancel={() => {
              setAsking(false);
              opener.current?.focus();
            }}
          >
            <Code fz="xs">{`cedarloom ext add ${id} && cedarloom ext approve ${id} --yes`}</Code>
          </ConfirmBox>
        )}
        <FeedbackSlot write={write} />
      </Stack>
    </Paper>
  );
};

const ApprovedPlugins = ({ client }: { client: Api }): ReactNode => {
  const installedAnswer = useAnswer(['extensions'], () => client.GET('/api/extensions'));
  const installedData = dataOf(installedAnswer.answered);
  const installedFailure = failureOf(installedAnswer.answered);
  const installedIds = new Set((installedData ?? []).map((one) => one.id));
  const loadingInstalled = installedAnswer.answered === null;
  return (
    <Load queryKey={['extensions-catalog']} request={() => client.GET('/api/extensions/catalog')}>
      {(catalog) => {
        if (installedFailure !== null) {
          return <Failed message={installedFailure} focus={false} again={installedAnswer.again} />;
        }
        return catalog.length === 0 ? (
          <Empty>{text('ui.plugins.approved.empty')}</Empty>
        ) : (
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              {text('ui.plugins.approved.lead')}
            </Text>
            {catalog.map((entry) => (
              <ApprovedRow
                key={entry.id}
                client={client}
                entry={entry}
                installed={installedIds.has(entry.id)}
                loadingInstalled={loadingInstalled}
              />
            ))}
          </Stack>
        );
      }}
    </Load>
  );
};

const UrlCommandPreview = ({ url, typedId, ready }: { url: string; typedId: string; ready: boolean }): ReactNode => {
  const preview = ready
    ? `cedarloom ext add ${shellQuote(url.trim())} && cedarloom ext approve ${typedId.trim()} --confirm ${typedId.trim()}`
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

/** Plugins page with four tabs: Installed, Approved, Inventory and Add from URL. */
export const Plugins = ({ client, tab }: { client: Api; tab: PluginsTab }): ReactNode => (
  <ViewTabs
    tabs={PLUGINS_TABS}
    tab={tab}
    name={(one) => text('ui.plugins.tab', { tab: one })}
    panels={{
      installed: <InstalledPlugins client={client} />,
      approved: <ApprovedPlugins client={client} />,
      inventory: <InventoryTab client={client} />,
      url: <AddPluginFromUrl client={client} />,
    }}
  />
);
