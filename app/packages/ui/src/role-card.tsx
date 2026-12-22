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
import { CloneContext } from './config-clone.ts';
import { Failed, focused } from './load.tsx';
import { text } from './message.ts';
import { type ChoiceContext, ChoiceEditor } from './model-choice.tsx';
import { Refused, useRequest } from './request.ts';
import { InEffect, valueText } from './role-effect.tsx';
import { saveSetting } from './settings-form.tsx';

// The `models.<role>` value a config layer holds.
const heldIn = (settings: SettingsRead, scope: ConfigScope, role: ModelRole): JsonValue | undefined => {
  const models = settings.values[scope]['models'];
  return typeof models === 'object' && models !== null && !Array.isArray(models) ? models[role] : undefined;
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

// The shipped value: the project form holds it for the roles a project may set, the user form for the fallback. The
// schema holds none for the verifier, which follows review, or for the monitor's roles.
const Default = ({ settings, role }: { settings: SettingsRead; role: ModelRole }): ReactNode => {
  const scope = role === 'fableFallback' ? 'user' : 'project';
  const value = settingSection(settings.schema, 'models', scope)?.properties?.[role]?.default;
  const unknown = role === 'verify' ? 'ui.agents.default-derived' : 'ui.agents.default-shipped';
  return (
    <Text size="xs" c="dimmed">
      {value === undefined ? text(unknown) : text('ui.agents.default', { value: valueText(value) })}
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

interface Saved {
  removed: boolean;
}

const Outcome = ({
  saving,
  role,
  scope,
}: {
  saving: { error: string | null; data: Saved | undefined; submittedAt: number };
  role: string;
  scope: ConfigScope;
}): ReactNode => {
  if (saving.error !== null) return <Failed message={saving.error} focus />;
  if (saving.data === undefined) return null;
  return (
    <Text key={saving.submittedAt} size="sm" role="status" tabIndex={-1} ref={focused}>
      {text('ui.agents.role-saved', { role, scope, removed: String(saving.data.removed) })}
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

// Save and Reset while the draft differs (value), Remove while the layer holds a value.
const Actions = ({
  sending,
  refused,
  value,
  valid,
  held,
  send,
  reset,
}: {
  sending: boolean;
  refused: boolean;
  value: JsonValue | undefined;
  valid: boolean;
  held: boolean;
  send: (value: JsonValue) => void;
  reset: () => void;
}): ReactNode => (
  <Group gap="xs">
    {value !== undefined && (
      <>
        <Button size="xs" loading={sending} disabled={refused || !valid} onClick={() => send(value)}>
          {text('ui.settings.save')}
        </Button>
        <Button size="xs" variant="default" disabled={sending} onClick={reset}>
          {text('ui.agents.reset')}
        </Button>
      </>
    )}
    {held && (
      <Button size="xs" variant="default" disabled={sending || refused} onClick={() => send(null)}>
        {text('ui.agents.remove-value')}
      </Button>
    )}
  </Group>
);

// The unsaved choice and the request that writes it; a write made drops the draft, so the layer's value shows again.
const useLayerDraft = (client: Api, role: ModelRole, scope: ConfigScope) => {
  const [draft, setDraft] = useState<ModelChoice | null>(null);
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const saving = useRequest(async (value: JsonValue) => {
    const failed = await saveSetting(client, queries, { path: ['models', role], scope, value }, clone);
    if (failed !== null) throw new Refused(failed);
    setDraft(null);
    return { removed: value === null };
  });
  return { draft, setDraft, saving };
};

// The layer's own value in its form, written to `models.<role>` of that layer only; Remove lets the layers below hold.
const LayerEditor = ({ client, setup, settings, role, scope }: EditorProps): ReactNode => {
  const held = heldIn(settings, scope, role);
  const stored = choiceOf(role, held);
  const { draft, setDraft, saving } = useLayerDraft(client, role, scope);
  const issue = agentScopeRefusal(setup.repo, scope, `models.${role}`, roleAllowedInProject(role));
  const choice = draft ?? stored;
  // A draft over nothing held counts even while it sets nothing yet, so Reset leads back.
  const dirty = draft !== null && (held === undefined || JSON.stringify(valueOf(role, draft)) !== JSON.stringify(held));
  const offered = offeredIn(setup, scope);
  const name = text('ui.agents.role-name', { role });
  return (
    <Stack gap="xs">
      {choice === null ? (
        <ReadOnly value={held ?? null} role={role} scope={scope} />
      ) : (
        <ChoiceEditor
          id={`agent-role-${role}`}
          label={text('ui.agents.here', { scope })}
          context={{
            role,
            setup: offered,
            start: startOf(offered, role),
            command: commandFor(role, scope, valueOf(role, choice)),
            disabled: saving.sending || issue !== null,
          }}
          choice={choice}
          onChange={setDraft}
        />
      )}
      <Actions
        sending={saving.sending}
        refused={issue !== null}
        value={dirty ? valueOf(role, draft) : undefined}
        valid={draft !== null && choiceValid(draft)}
        held={held !== undefined}
        send={(value) => void saving.send(value)}
        reset={() => {
          setDraft(null);
          saving.reset();
        }}
      />
      {issue !== null && (
        <Text size="sm" c="dimmed">
          {text(issue.code, issue.params)}
        </Text>
      )}
      <Outcome saving={saving} role={name} scope={scope} />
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
        <LayerEditor {...props} />
      </Stack>
    </Paper>
  );
};
