import {
  agentScopeRefusal,
  type AgentSetup,
  choiceOf,
  choiceValid,
  type ConfigLayer,
  type ConfigScope,
  type JsonValue,
  type ModelChoice,
  ModelGrade,
  type ModelRole,
  roleAllowedInProject,
  settingSection,
  type SettingsRead,
  shellLine,
  valueOf,
} from '@cedarloom/core';
import { Button, Code, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, use, useState } from 'react';
import type { Api } from './api.ts';
import { BackLink } from './back-link.tsx';
import { CloneContext } from './config-clone.ts';
import { Failed, focused } from './load.tsx';
import { text } from './message.ts';
import { type ChoiceContext, ChoiceEditor } from './model-choice.tsx';
import { Overridden } from './overridden.tsx';
import { InEffect, valueText } from './role-effect.tsx';
import { type Back, backFrom } from './setting-rows.ts';
import { sameSaved } from './setting-map.ts';
import { Ask, ChangedUnder, saveSetting, useSettingChange } from './settings-form.tsx';

// The `models.<role>` value a config layer holds.
const heldIn = (settings: SettingsRead, scope: ConfigScope, role: ModelRole): JsonValue | undefined => {
  const models = settings.values[scope]['models'];
  return typeof models === 'object' && models !== null && !Array.isArray(models) ? models[role] : undefined;
};

// The shipped value: the project form holds it for the roles a project may set, the user form for the others. The
// schema holds none for the verifier, which follows review.
const defaultOf = ({ schema }: SettingsRead, role: ModelRole): JsonValue | undefined =>
  settingSection(schema, 'models', roleAllowedInProject(role) ? 'project' : 'user')?.properties?.[role]?.default;

// What applies of the role once the layer no longer sets it, null where it does not.
const backOf = (settings: SettingsRead, scope: ConfigScope, role: ModelRole): Back | null => {
  if (heldIn(settings, scope, role) === undefined) return null;
  const { origin, value } = backFrom(settings, scope, ['models', role], defaultOf(settings, role));
  return { origin, value: value === undefined ? undefined : valueText(value) };
};

// The layer that decides the fallback, which `cedarloom config show` does not name.
const fallbackLayer = (settings: SettingsRead): ConfigLayer =>
  (['local', 'owner', 'user'] as const).find((scope) => heldIn(settings, scope, 'fableFallback') !== undefined) ??
  'default';

// What the picked layer's controls offer: a project config names Claude only.
const offeredIn = (setup: AgentSetup, scope: ConfigScope): AgentSetup =>
  scope === 'project' ? { ...setup, agents: ['claude'] } : setup;

const startOf = (setup: AgentSetup, role: ModelRole): ChoiceContext['start'] => {
  // The last entry is the critical class's where the classes differ.
  const models = setup.inEffect.findLast((entry) => entry.role === role)?.models ?? [];
  const model = models.find((one) => one.command === null);
  const grade = ModelGrade.safeParse(model?.grade);
  const allowed = (model?.candidates ?? []).filter(({ agent }) => setup.agents.includes(agent));
  const fallback = { agent: 'claude', model: 'opus', effort: 'high' };
  return { grade: grade.data ?? 'standard', candidates: allowed.length > 0 ? allowed : [fallback] };
};

const Default = ({ settings, role }: { settings: SettingsRead; role: ModelRole }): ReactNode => {
  const value = defaultOf(settings, role);
  return (
    <Text size="xs" c="dimmed">
      {value === undefined ? text('ui.agents.default-derived') : text('ui.agents.default', { value: valueText(value) })}
    </Text>
  );
};

// The command that writes `value` to the role in the layer.
const commandFor = (role: ModelRole, scope: ConfigScope, value: JsonValue): string =>
  shellLine(['cedarloom', 'config', 'set', '--scope', scope, `models.${role}`, JSON.stringify(value)]);

// A value no form shows in full, as written, with the command that changes it.
const ReadOnly = ({ value, role, scope }: { value: JsonValue; role: ModelRole; scope: ConfigScope }): ReactNode => (
  <Stack gap={4}>
    <Code block>{JSON.stringify(value, null, 2)}</Code>
    <Text size="sm">{text('ui.agents.read-only')}</Text>
    <Code block>{commandFor(role, scope, value)}</Code>
  </Stack>
);

const Outcome = ({
  saving,
  role,
  scope,
}: {
  saving: { error: string | null; data: { value: JsonValue } | undefined; submittedAt: number };
  role: string;
  scope: ConfigScope;
}): ReactNode => {
  if (saving.error !== null) return <Failed message={saving.error} focus />;
  if (saving.data === undefined) return null;
  return (
    <Text key={saving.submittedAt} size="sm" role="status" tabIndex={-1} ref={focused}>
      {text('ui.agents.role-saved', { role, scope, removed: String(saving.data.value === null) })}
    </Text>
  );
};

interface EditorProps {
  client: Api;
  setup: AgentSetup;
  settings: SettingsRead;
  role: ModelRole;
  scope: ConfigScope;
}

// Save and Reset while the draft differs (value), the link back while the layer holds a value.
const Actions = ({
  sending,
  refused,
  value,
  valid,
  name,
  back,
  cancelled,
  send,
  reset,
}: {
  sending: boolean;
  refused: boolean;
  value: JsonValue | undefined;
  valid: boolean;
  name: string;
  /** What applies without the layer's value; null where it holds none. */
  back: Back | null;
  /** Whether the question before a change was cancelled, which gives the focus back. */
  cancelled: boolean;
  send: (value: JsonValue) => void;
  reset: () => void;
}): ReactNode => (
  <Group gap="xs">
    {value !== undefined && (
      <>
        <Button
          ref={cancelled ? focused : undefined}
          size="xs"
          loading={sending}
          disabled={refused || !valid}
          onClick={() => send(value)}
        >
          {text('ui.settings.save')}
        </Button>
        <Button size="xs" variant="default" disabled={sending} onClick={reset}>
          {text('ui.agents.reset')}
        </Button>
      </>
    )}
    {back !== null && (
      <BackLink
        ref={cancelled && value === undefined ? focused : undefined}
        name={name}
        back={back}
        disabled={sending || refused}
        onClick={() => send(null)}
      />
    )}
  </Group>
);

// The unsaved choice and the change that writes it, asked first; a write made drops the draft, so the layer's value shows again.
const useLayerDraft = ({ client, settings, role, scope }: EditorProps) => {
  // The unsaved choice, over the value the layer held as it was first picked.
  const [picked, setPicked] = useState<{ draft: ModelChoice; over: JsonValue | undefined } | null>(null);
  const draft = picked?.draft ?? null;
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const field = {
    path: ['models', role],
    effects: settings.schema.properties?.['models']?.['x-effect'] ?? [],
    value: heldIn(settings, scope, role),
    hidden: false,
  };
  const change = useSettingChange(
    field,
    (value) => saveSetting(client, queries, { path: field.path, scope, value }, clone),
    () => setPicked(null),
  );
  const setDraft = (next: ModelChoice | null): void =>
    setPicked(next && { draft: next, over: picked === null ? field.value : picked.over });
  // The line that says so once the layer's value changed under the unsaved choice.
  const under = picked !== null &&
    !change.saving.sending &&
    !sameSaved(picked.over, field.value) &&
    !sameSaved(valueOf(role, picked.draft), field.value) && <ChangedUnder value={field.value} />;
  return { draft, under, setDraft, field, ...change };
};

// The layer's choice in its form, or as written where no form shows it in full.
const Choice = ({
  setup,
  role,
  scope,
  held,
  choice,
  disabled,
  pick,
}: Pick<EditorProps, 'setup' | 'role' | 'scope'> & {
  held: JsonValue | undefined;
  choice: ModelChoice | null;
  disabled: boolean;
  pick: (choice: ModelChoice) => void;
}): ReactNode => {
  if (choice === null) return <ReadOnly value={held ?? null} role={role} scope={scope} />;
  const offered = offeredIn(setup, scope);
  return (
    <ChoiceEditor
      id={`agent-role-${role}`}
      label={text('ui.agents.here', { scope })}
      context={{
        role,
        setup: offered,
        start: startOf(offered, role),
        command: commandFor(role, scope, valueOf(role, choice)),
        disabled,
      }}
      choice={choice}
      onChange={pick}
    />
  );
};

// The layer's own value in its form, written to `models.<role>` of that layer only; the link back lets the layers below hold.
const LayerEditor = (props: EditorProps): ReactNode => {
  const { setup, settings, role, scope } = props;
  const held = heldIn(settings, scope, role);
  const { draft, under, setDraft, field, saving, asked, cancelled, start, confirm, cancel } = useLayerDraft(props);
  const issue = agentScopeRefusal(setup.repo, scope, `models.${role}`, roleAllowedInProject(role));
  const refused = issue !== null;
  // A draft over nothing held counts even while it sets nothing yet, so Reset leads back.
  const dirty = draft !== null && (held === undefined || JSON.stringify(valueOf(role, draft)) !== JSON.stringify(held));
  const disabled = saving.sending || asked !== null || refused;
  return (
    <Stack gap="xs">
      <Choice {...props} held={held} choice={draft ?? choiceOf(role, held)} disabled={disabled} pick={setDraft} />
      {asked === null ? (
        <Actions
          sending={saving.sending}
          refused={refused}
          value={dirty ? valueOf(role, draft) : undefined}
          valid={draft !== null && choiceValid(draft)}
          name={text('ui.agents.role-name', { role })}
          back={backOf(settings, scope, role)}
          cancelled={cancelled}
          send={start}
          reset={() => {
            setDraft(null);
            saving.reset();
          }}
        />
      ) : (
        <Ask field={field} scope={scope} value={asked.value} send={confirm} cancel={cancel} />
      )}
      {under}
      {issue !== null && (
        <Text size="sm" c="dimmed">
          {text(issue.code, issue.params)}
        </Text>
      )}
      <Outcome saving={saving} role={text('ui.agents.role-name', { role })} scope={scope} />
    </Stack>
  );
};

/** One model role: what runs now and from which layer, its default, and what the picked layer holds. */
export const RoleCard = (props: EditorProps): ReactNode => {
  const { setup, settings, role } = props;
  const id = `agent-role-${role}-title`;
  return (
    <Paper withBorder radius="md" p="md" role="group" aria-labelledby={id}>
      <Stack gap="xs">
        <Group gap="sm">
          <Title order={3} size="h5" id={id}>
            {text('ui.agents.role-name', { role })}
          </Title>
          <Code>{`models.${role}`}</Code>
        </Group>
        <Text size="sm" c="dimmed">
          {text('ui.agents.role-about', { role })}
        </Text>
        <InEffect role={role} setup={setup} fallbackLayer={fallbackLayer(settings)} />
        <Default settings={settings} role={role} />
        <Overridden settingKey={`models.${role}`} />
        <LayerEditor {...props} />
      </Stack>
    </Paper>
  );
};
