import './features.css';
import {
  type ConfigScope,
  type FeatureStates,
  type FeatureSwitched,
  partRefusal,
  type Refusal,
  scopeRefusal,
} from '@cedarloom/core';
import { Box, Code, Group, Paper, Stack, Switch, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, use, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { BackLink } from './back-link.tsx';
import { StatusBadge } from './badge.tsx';
import { CloneContext } from './config-clone.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { useFeatureSwitch } from './feature-notice.tsx';
import { type FeatureRow, featureGroups, needsSecurityConfirm } from './feature-rows.ts';
import { WithFindings } from './findings.tsx';
import { Failed, focused } from './load.tsx';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import { useRequest } from './request.ts';
import { Section } from './section.tsx';
import { type Back, matches } from './setting-rows.ts';
import { SettingSearch } from './setting-search.tsx';
import { Ask, saveSetting, useSettingChange } from './settings-form.tsx';

// The last completed change: its findings, count (to refocus on repeat changes) and whether focus should move to its line.
type Changed = { feature: string; findings: FeatureSwitched['findings']; count: number; focus: boolean };

// Inline confirmation before turning off a feature marked as affecting security.
const SecurityConfirm = ({
  feature,
  configKey,
  scope,
  sending,
  confirm,
  cancel,
}: {
  feature: string;
  configKey: string;
  scope: ConfigScope;
  sending: boolean;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => (
  <ConfirmBox
    label={text('ui.settings.ask.label')}
    prompt={text('ui.settings.confirm-off', { feature, scope })}
    sending={sending}
    confirmLabel={text('ui.settings.confirm-off-action', { feature })}
    onConfirm={confirm}
    onCancel={cancel}
  >
    <Code fz="xs">{`cedarloom config set --scope ${scope} ${configKey} false`}</Code>
  </ConfirmBox>
);

// Left column of a feature row: name, optional model/effect badges, config source only when set, description and scope note.
type InfoProps = {
  id: string;
  reasonId: string;
  name: string;
  row: Pick<FeatureRow, 'model' | 'effects' | 'source'>;
  description: string;
  refusal: Refusal | null;
};
const RowInfo = ({ id, reasonId, name, row, description, refusal }: InfoProps): ReactNode => (
  <div className="feature-row-info">
    <Group gap="xs" wrap="wrap" align="center">
      <Code fw={600} fz="sm" id={id}>
        {name}
      </Code>
      {row.model && (
        <StatusBadge kind="feature" status="model">
          {text('ui.settings.model')}
        </StatusBadge>
      )}
      {row.effects.map((effect) => (
        <StatusBadge key={effect} kind="feature" status={effect}>
          {text('ui.settings.effect', { effect })}
        </StatusBadge>
      ))}
      {row.source !== null && (
        <Text component="span" size="xs" c="dimmed">
          {text('ui.settings.source', { layer: row.source })}
        </Text>
      )}
    </Group>
    <Text size="sm" c="dimmed" mt={2}>
      {description}
    </Text>
    {refusal !== null && (
      <Text size="xs" c="dimmed" mt={4} id={reasonId}>
        {text(refusal.code, refusal.params)}
      </Text>
    )}
  </div>
);

// The error of a failed switch, or its status line once switched and no switch is asked or sent.
const SwitchResult = ({
  error,
  busy,
  findings,
  children,
}: {
  error: string | null;
  busy: boolean;
  findings: FeatureSwitched['findings'] | undefined;
  children: ReactNode;
}): ReactNode => (
  <>
    {error !== null && (
      <Box mt="xs">
        <Failed message={error} focus />
      </Box>
    )}
    {!busy && error === null && findings !== undefined && (
      <Box mt="xs">
        <WithFindings findings={findings}>{children}</WithFindings>
      </Box>
    )}
  </>
);

// Inline confirmation, refusal alert, or post-change status line shown below a feature row.
const RowFooter = ({
  feature,
  configKey,
  on,
  scope,
  confirming,
  sending,
  error,
  changed,
  confirm,
  cancel,
}: {
  feature: string;
  configKey: string;
  on: boolean;
  scope: ConfigScope;
  confirming: boolean;
  sending: boolean;
  error: string | null;
  changed: Changed | null;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => (
  <>
    {on && confirming && (
      <SecurityConfirm
        feature={feature}
        configKey={configKey}
        scope={scope}
        sending={sending}
        confirm={confirm}
        cancel={cancel}
      />
    )}
    <SwitchResult error={error} busy={confirming || sending} findings={changed?.findings}>
      {/* Focus moves here when a confirmation box closed so focus is never lost. */}
      <Text key={changed?.count} size="xs" c="dimmed" tabIndex={-1} ref={changed?.focus ? focused : undefined}>
        {text('ui.feature.on', { feature, on: String(on) })}
      </Text>
    </SwitchResult>
  </>
);

// Drives one feature row's toggle, security confirmation, and switch request.
const useRowToggle = ({
  client,
  row,
  scope,
  onChanged,
}: {
  client: Api;
  row: FeatureRow;
  scope: ConfigScope;
  onChanged: (data: Pick<FeatureSwitched, 'findings'>, focus: boolean) => void;
}) => {
  const [confirming, setConfirming] = useState(false);
  const switchRef = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const run = useFeatureSwitch(client);
  const switching = useRequest(async ({ on, confirmed }: { on: boolean; confirmed: boolean }) => {
    onChanged(await run(row.feature, scope, on), confirmed);
  });

  // Focus the switch after React commits `disabled={false}` when cancelling confirmation.
  useEffect(() => {
    if (!confirming && refocus.current) {
      refocus.current = false;
      switchRef.current?.focus();
    }
  }, [confirming]);

  const send = async (on: boolean, confirmed: boolean): Promise<void> => {
    await switching.send({ on, confirmed });
    setConfirming(false);
  };

  const toggle = (): void => {
    if (needsSecurityConfirm(row, !row.on)) {
      switching.reset();
      setConfirming(true);
      return;
    }
    void send(!row.on, false);
  };

  const cancel = (): void => {
    refocus.current = true;
    setConfirming(false);
  };

  return {
    confirming,
    sending: switching.sending,
    error: switching.error,
    switchRef,
    toggle,
    confirm: () => void send(false, true),
    cancel,
  };
};

type Part = FeatureRow['parts'][number];
type PartChanged = { findings: FeatureSwitched['findings']; count: number };

// One part of a feature, indented under it, with a Switch. No part affects security, so none asks first.
type PartProps = {
  client: Api;
  feature: string;
  part: Part;
  states: FeatureStates;
  scope: ConfigScope;
};
const PartItem = ({ client, feature, part, states, scope }: PartProps): ReactNode => {
  const [changed, setChanged] = useState<PartChanged | null>(null);
  const run = useFeatureSwitch(client);
  const refusal = partRefusal(states, { feature, part: part.key, scope, on: !part.on });
  const id = `setting-${part.key.replaceAll('.', '-')}`;
  const switching = useRequest(async () => {
    const { findings } = await run(feature, scope, !part.on, part.key);
    setChanged((now) => ({ findings, count: (now?.count ?? 0) + 1 }));
  });
  return (
    <div className="feature-part" role="group" aria-labelledby={id}>
      <div className="feature-row-main">
        <RowInfo
          id={id}
          reasonId={`${id}-reason`}
          name={part.key}
          row={{ model: part.model, effects: [], source: part.source }}
          description={text('ui.settings.part-description', { part: part.key.replace(/[^A-Za-z0-9]/g, '_') })}
          refusal={refusal}
        />
        <div className="feature-row-control">
          <Switch
            checked={part.on}
            disabled={switching.sending || refusal !== null}
            aria-labelledby={id}
            aria-describedby={refusal === null ? undefined : `${id}-reason`}
            onChange={() => void switching.send()}
          />
        </div>
      </div>
      <Overridden settingKey={part.key} />
      <SwitchResult error={switching.error} busy={switching.sending} findings={changed?.findings}>
        <Text key={changed?.count} size="xs" c="dimmed">
          {text('ui.feature.part-on', { key: part.key, on: String(part.on) })}
        </Text>
      </SwitchResult>
    </div>
  );
};

// The parts of a feature, each under the feature's row.
const Parts = ({
  client,
  row,
  states,
  scope,
}: {
  client: Api;
  row: FeatureRow;
  states: FeatureStates;
  scope: ConfigScope;
}): ReactNode =>
  row.parts.map((part) => (
    <PartItem key={part.key} client={client} feature={row.feature} part={part} states={states} scope={scope} />
  ));

// The link that removes the feature's switch from the scope, after a confirmation where it affects security or merging.
const FeatureReset = ({
  client,
  row: { feature, effects },
  settingKey,
  scope,
  back,
  made,
}: {
  client: Api;
  row: FeatureRow;
  settingKey: string;
  scope: ConfigScope;
  back: Back;
  /** Runs once the switch is removed, as the link goes with it. */
  made: () => void;
}): ReactNode => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const field = { path: settingKey.split('.'), effects };
  const { saving, asked, cancelled, start, send, cancel } = useSettingChange(
    field,
    (value) => saveSetting(client, queries, { path: field.path, scope, value }, clone),
    made,
  );
  return (
    <Stack gap="xs" align="flex-start" mt="xs">
      {asked === null ? (
        <BackLink
          ref={cancelled ? focused : undefined}
          name={feature}
          back={back}
          disabled={saving.sending}
          onClick={() => start(null)}
        />
      ) : (
        <Ask field={field} scope={scope} value={null} send={() => void send(null)} cancel={cancel} />
      )}
      {saving.error !== null && <Failed message={saving.error} focus />}
    </Stack>
  );
};

// What a feature is on the left, its switch on the right where it switches itself.
const RowMain = ({
  id,
  row,
  refusal,
  busy,
  switchRef,
  toggle,
}: {
  id: string;
  row: FeatureRow;
  refusal: ReturnType<typeof scopeRefusal>;
  busy: boolean;
} & Pick<ReturnType<typeof useRowToggle>, 'switchRef' | 'toggle'>): ReactNode => {
  const reasonId = `${id}-reason`;
  return (
    <div className="feature-row-main">
      <RowInfo
        id={id}
        reasonId={reasonId}
        name={row.feature}
        row={row}
        description={text('ui.settings.description', { feature: row.feature })}
        refusal={refusal}
      />
      {row.key !== null && (
        <div className="feature-row-control">
          <Switch
            ref={switchRef}
            checked={row.on}
            disabled={busy || refusal !== null}
            aria-labelledby={id}
            aria-describedby={refusal === null ? undefined : reasonId}
            onChange={toggle}
          />
        </div>
      )}
    </div>
  );
};

// One compact feature row, with the inline confirmation, status or error below.
type ItemProps = {
  client: Api;
  row: FeatureRow;
  states: FeatureStates;
  scope: ConfigScope;
  /** What applies without the scope's switch; null where it holds none. */
  back: Back | null;
  changed: Changed | null;
  onChanged: (data: Pick<FeatureSwitched, 'findings'>, focus: boolean) => void;
};
const FeatureItem = ({ client, row, states, scope, back, changed, onChanged }: ItemProps): ReactNode => {
  const { switchRef, toggle, ...footer } = useRowToggle({ client, row, scope, onChanged });
  const refusal = row.key === null ? null : scopeRefusal(states, row.feature, scope, !row.on);
  const id = `setting-${row.feature}`;
  const busy = footer.sending || footer.confirming;

  return (
    <div className="feature-row" role="group" aria-labelledby={id}>
      <RowMain id={id} row={row} refusal={refusal} busy={busy} switchRef={switchRef} toggle={toggle} />
      {row.key !== null && (
        <RowFooter feature={row.feature} configKey={row.key} on={row.on} scope={scope} changed={changed} {...footer} />
      )}
      {row.key !== null && <Overridden settingKey={row.key} />}
      {row.key !== null && back !== null && (
        <FeatureReset
          client={client}
          row={row}
          settingKey={row.key}
          scope={scope}
          back={back}
          made={() => onChanged({ findings: [] }, true)}
        />
      )}
      <Parts client={client} row={row} states={states} scope={scope} />
    </div>
  );
};

/** The features by area with a switch each, which writes to `scope`; `backOf` gives what applies without the switch of one that `scope` sets, else null. */
export const FeatureGroups = ({
  client,
  states,
  scope,
  backOf,
  query = '',
}: {
  client: Api;
  states: FeatureStates;
  scope: ConfigScope;
  backOf?: (row: FeatureRow) => Back | null;
  /** Only the features whose name, key or part holds it show. */
  query?: string;
}): ReactNode => {
  const [changed, setChanged] = useState<Changed | null>(null);
  const groups = featureGroups(states.features)
    .map(({ area, rows }) => ({
      area,
      rows: rows.filter(({ feature, key, parts }) =>
        matches(query, feature, key ?? '', ...parts.map((part) => part.key)),
      ),
    }))
    .filter(({ rows }) => rows.length > 0);
  if (groups.length === 0) return <Text c="dimmed">{text('ui.settings.no-matches')}</Text>;
  return groups.map(({ area, rows }) => (
    <Section key={area} title={text('ui.settings.area', { area })}>
      <Paper withBorder radius="md" p={0}>
        {rows.map((row) => (
          <FeatureItem
            key={`${scope}:${row.feature}`}
            client={client}
            row={row}
            states={states}
            scope={scope}
            back={backOf?.(row) ?? null}
            changed={changed?.feature === row.feature ? changed : null}
            onChanged={({ findings }, focus) =>
              setChanged((now) => ({ feature: row.feature, findings, count: (now?.count ?? 0) + 1, focus }))
            }
          />
        ))}
      </Paper>
    </Section>
  ));
};

/**
 * The Settings Features tab: compact rows with Switch toggles and one-line descriptions grouped by area, writing changes
 * through `cedarloom config set` to the user config and asking for confirmation before turning off security-affecting
 * features. `field` starts the search.
 */
export const Features = ({
  client,
  states,
  field,
}: {
  client: Api;
  states: FeatureStates;
  field: string | undefined;
}): ReactNode => {
  const [query, setQuery] = useState(field ?? '');
  return (
    <Stack gap="lg">
      <Text>{text('ui.settings.intro', { file: states.user })}</Text>
      <SettingSearch query={query} search={setQuery} />
      <FeatureGroups
        client={client}
        states={states}
        scope="user"
        backOf={({ feature, source }) =>
          source === 'user' ? { origin: 'default', value: states.features[feature]?.default } : null
        }
        query={query}
      />
    </Stack>
  );
};
