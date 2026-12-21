import './features.css';
import {
  ConfigScope,
  type FeatureStates,
  type FeatureSwitched,
  partRefusal,
  type Refusal,
  scopeRefusal,
} from '@cedarloom/core';
import { Box, Code, Group, Paper, Radio, Stack, Switch, Text } from '@mantine/core';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { ConfirmBox } from './confirm-box.tsx';
import { useFeatureSwitch } from './feature-notice.tsx';
import { type FeatureRow, featureGroups, needsSecurityConfirm } from './feature-rows.ts';
import { WithFindings } from './findings.tsx';
import { Failed, focused } from './load.tsx';
import { text } from './message.ts';
import { Section } from './section.tsx';

type Step = 'idle' | 'confirming' | 'sending' | 'sending-confirm' | { failed: string };
// The last completed change: its findings, count (to refocus on repeat changes) and whether focus should move to its line.
type Changed = { feature: string; findings: FeatureSwitched['findings']; count: number; focus: boolean };

// Compact scope selector at the top of the Features tab, with a one-line note naming the target config.
const ScopeBar = ({
  states,
  scope,
  pick,
}: {
  states: FeatureStates;
  scope: ConfigScope;
  pick: (scope: ConfigScope) => void;
}): ReactNode => (
  <Stack gap={4}>
    <Radio.Group<ConfigScope> label={text('ui.settings.scopes')} value={scope} onChange={pick}>
      <Group gap="lg" mt={4}>
        {ConfigScope.options.map((option) => (
          <Radio
            key={option}
            value={option}
            label={text('ui.settings.scope-short', { scope: option })}
            disabled={option !== 'user' && states.repo === null}
          />
        ))}
      </Group>
    </Radio.Group>
    <Text size="xs" c="dimmed">
      {text('ui.settings.scope-note', { scope, file: states.user, repo: states.repo ?? '' })}
    </Text>
  </Stack>
);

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

// The error of a failed switch, or its status line once switched.
const SwitchResult = ({
  step,
  findings,
  children,
}: {
  step: Step;
  findings: FeatureSwitched['findings'] | undefined;
  children: ReactNode;
}): ReactNode => (
  <>
    {typeof step === 'object' && (
      <Box mt="xs">
        <Failed message={step.failed} focus />
      </Box>
    )}
    {step === 'idle' && findings !== undefined && (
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
  step,
  changed,
  confirm,
  cancel,
}: {
  feature: string;
  configKey: string;
  on: boolean;
  scope: ConfigScope;
  step: Step;
  changed: Changed | null;
  confirm: () => void;
  cancel: () => void;
}): ReactNode => (
  <>
    {on && (step === 'confirming' || step === 'sending-confirm') && (
      <SecurityConfirm
        feature={feature}
        configKey={configKey}
        scope={scope}
        sending={step === 'sending-confirm'}
        confirm={confirm}
        cancel={cancel}
      />
    )}
    <SwitchResult step={step} findings={changed?.findings}>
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
  onChanged: (data: FeatureSwitched, focus: boolean) => void;
}) => {
  const [step, setStep] = useState<Step>('idle');
  const switchRef = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const run = useFeatureSwitch(client);
  const nextOn = !row.on;

  // Focus the switch after React commits `disabled={false}` when cancelling confirmation.
  useEffect(() => {
    if (step === 'idle' && refocus.current) {
      refocus.current = false;
      switchRef.current?.focus();
    }
  }, [step]);

  const send = async (on: boolean, fromConfirm: boolean): Promise<void> => {
    setStep(fromConfirm ? 'sending-confirm' : 'sending');
    const result = await run(row.feature, scope, on);
    if (!result.ok) {
      setStep({ failed: result.message });
      return;
    }
    setStep('idle');
    onChanged(result.data, fromConfirm);
  };

  const toggle = (): void => {
    if (needsSecurityConfirm(row, nextOn)) {
      setStep('confirming');
      return;
    }
    void send(nextOn, false);
  };

  const cancel = (): void => {
    refocus.current = true;
    setStep('idle');
  };

  return { step, switchRef, toggle, confirm: () => void send(false, true), cancel };
};

type Part = FeatureRow['parts'][number];
type PartStep = 'idle' | 'sending' | { failed: string };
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
  const [step, setStep] = useState<PartStep>('idle');
  const [changed, setChanged] = useState<PartChanged | null>(null);
  const run = useFeatureSwitch(client);
  const refusal = partRefusal(states, { feature, part: part.key, scope, on: !part.on });
  const id = `setting-${part.key.replaceAll('.', '-')}`;
  const toggle = async (): Promise<void> => {
    setStep('sending');
    const result = await run(feature, scope, !part.on, part.key);
    if (!result.ok) {
      setStep({ failed: result.message });
      return;
    }
    setStep('idle');
    setChanged((now) => ({ findings: result.data.findings, count: (now?.count ?? 0) + 1 }));
  };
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
            disabled={step === 'sending' || refusal !== null}
            aria-labelledby={id}
            aria-describedby={refusal === null ? undefined : `${id}-reason`}
            onChange={() => void toggle()}
          />
        </div>
      </div>
      <SwitchResult step={step} findings={changed?.findings}>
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

// One compact feature row: info on the left, Switch toggle on the right (when the feature itself switches), and inline
// confirmation, status or error below.
type ItemProps = {
  client: Api;
  row: FeatureRow;
  states: FeatureStates;
  scope: ConfigScope;
  changed: Changed | null;
  onChanged: (data: FeatureSwitched, focus: boolean) => void;
};
const FeatureItem = ({ client, row, states, scope, changed, onChanged }: ItemProps): ReactNode => {
  const { step, switchRef, toggle, confirm, cancel } = useRowToggle({ client, row, scope, onChanged });
  const refusal = row.key === null ? null : scopeRefusal(states, row.feature, scope, !row.on);
  const id = `setting-${row.feature}`;
  const reasonId = `${id}-reason`;
  const busy = step === 'sending' || step === 'sending-confirm' || step === 'confirming';

  return (
    <div className="feature-row" role="group" aria-labelledby={id}>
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
      {row.key !== null && (
        <RowFooter
          feature={row.feature}
          configKey={row.key}
          on={row.on}
          scope={scope}
          step={step}
          changed={changed}
          confirm={confirm}
          cancel={cancel}
        />
      )}
      <Parts client={client} row={row} states={states} scope={scope} />
    </div>
  );
};

/**
 * The Settings Features tab: compact rows with Switch toggles and one-line descriptions grouped by area, writing changes
 * through `cedarloom config set` in the chosen scope and asking for confirmation before turning off security-affecting
 * features.
 */
export const Features = ({ client, states }: { client: Api; states: FeatureStates }): ReactNode => {
  const [scope, setScope] = useState<ConfigScope>('user');
  const [changed, setChanged] = useState<Changed | null>(null);
  const groups = featureGroups(states.features);
  return (
    <Stack gap="lg">
      <Stack gap="sm">
        <Text>{text('ui.settings.intro')}</Text>
        <ScopeBar states={states} scope={scope} pick={setScope} />
      </Stack>
      {groups.map(({ area, rows }) => (
        <Section key={area} title={text('ui.settings.area', { area })}>
          <Paper withBorder radius="md" p={0}>
            {rows.map((row) => (
              <FeatureItem
                key={`${scope}:${row.feature}`}
                client={client}
                row={row}
                states={states}
                scope={scope}
                changed={changed?.feature === row.feature ? changed : null}
                onChanged={({ findings }, focus) =>
                  setChanged((now) => ({ feature: row.feature, findings, count: (now?.count ?? 0) + 1, focus }))
                }
              />
            ))}
          </Paper>
        </Section>
      ))}
    </Stack>
  );
};
