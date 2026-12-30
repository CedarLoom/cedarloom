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
  sameSaved,
  settingSection,
  type SettingsRead,
  shellLine,
  valueOf,
} from '@cedarloom/core';
import { Button, Code, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, use, useState } from 'react';
import type { Api } from './api.ts';
import { BackLink } from './back-link.tsx';
import { CloneContext } from './config-clone.ts';
import { SidePane } from './frame.tsx';
import { Failed, focused } from './load.tsx';
import { text } from './message.ts';
import { type ChoiceContext, ChoiceEditor } from './model-choice.tsx';
import { Overridden } from './overridden.tsx';
import { InEffect, valueText } from './role-effect.tsx';
import { RoleSelect } from './role-select.tsx';
import { type Back, backFrom, valueAt } from './setting-rows.ts';
import { SettingLine, SettingParts } from './setting-line.tsx';
import { SettingName } from './setting-name.tsx';
import { OriginText, TurnedOff } from './setting-origin.tsx';
import { withoutFile } from './share.ts';
import { Share, useStanding } from './share-row.tsx';
import { ChangedUnder, Outcome, saveSetting, useFocusBack, useSettingChange, whileHeld } from './setting-change.tsx';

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

// The agents whose models a role's pick offers: those the user config lists, Claude alone where it lists none.
const agentsOf = ({ values: { user } }: SettingsRead, setup: AgentSetup): string[] => {
  const listed = Array.isArray(user['agents']) ? user['agents'].map(String) : ['claude'];
  return setup.agents.filter((agent) => listed.includes(agent));
};

const startOf = (setup: AgentSetup, role: ModelRole): ChoiceContext['start'] => {
  // The last entry is the critical class's where the classes differ.
  const models = setup.inEffect.findLast((entry) => entry.role === role)?.models ?? [];
  const model = models.find((one) => one.command === null);
  const grade = ModelGrade.safeParse(model?.grade);
  const allowed = (model?.candidates ?? []).filter(({ agent }) => setup.agents.includes(agent));
  const fallback = { agent: 'claude', model: 'opus', effort: 'high' };
  return { grade: grade.data ?? 'standard', candidates: allowed.length > 0 ? allowed : [fallback] };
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

interface EditorProps {
  client: Api;
  setup: AgentSetup;
  settings: SettingsRead;
  role: ModelRole;
  scope: ConfigScope;
}

// Save and Reset while the draft differs (value).
const Actions = ({
  sending,
  off,
  value,
  send,
  reset,
}: {
  sending: boolean;
  off: boolean;
  value: JsonValue | undefined;
  send: (value: JsonValue) => void;
  reset: () => void;
}): ReactNode =>
  value !== undefined && (
    <Group gap="xs">
      <Button size="xs" loading={sending} disabled={off} onClick={() => send(value)}>
        {text('ui.settings.save')}
      </Button>
      <Button size="xs" variant="default" disabled={sending} onClick={reset}>
        {text('ui.agents.reset')}
      </Button>
    </Group>
  );

// The unsaved choice and the change that writes it; a write made drops the draft, so the layer's value shows again.
const useLayerDraft = ({ client, settings, role, scope }: EditorProps, made: () => void) => {
  // The unsaved choice, over the value the layer held as it was first picked.
  const [picked, setPicked] = useState<{ draft: ModelChoice; over: JsonValue | undefined } | null>(null);
  const draft = picked?.draft ?? null;
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const field = {
    path: ['models', role],
    scope,
    name: text('ui.agents.role-name', { role }),
    effects: settings.schema.properties?.['models']?.['x-effect'] ?? [],
    value: heldIn(settings, scope, role),
    hidden: false,
    inherited: backFrom(settings, scope, ['models', role], defaultOf(settings, role)).value,
  };
  const change = useSettingChange(
    field,
    (value, over) =>
      whileHeld(client, { path: field.path, scope, clone }, over, () =>
        saveSetting(client, queries, { path: field.path, scope, value }, clone),
      ),
    () => {
      setPicked(null);
      made();
    },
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
  return (
    <ChoiceEditor
      id={`agent-role-${role}-choice`}
      label={text('ui.agents.here', { scope })}
      context={{
        role,
        setup,
        start: startOf(setup, role),
        command: commandFor(role, scope, valueOf(role, choice)),
        disabled,
      }}
      choice={choice}
      onChange={pick}
    />
  );
};

// The layer's own value in its form, in the side column, written to `models.<role>` of that layer only.
const LayerEditor = ({
  change,
  refused,
  close,
  ...props
}: EditorProps & {
  change: ReturnType<typeof useLayerDraft>;
  refused: boolean;
  close: () => void;
}): ReactNode => {
  const { settings, role, scope } = props;
  const held = heldIn(settings, scope, role);
  const { draft, under, setDraft, saving, start } = change;
  // A draft over nothing held counts even while it sets nothing yet, so Reset leads back.
  const dirty = draft !== null && (held === undefined || JSON.stringify(valueOf(role, draft)) !== JSON.stringify(held));
  const busy = saving.sending || refused;
  return (
    <SidePane
      title={text('ui.agents.role-name', { role })}
      onClose={close}
      foot={
        <Actions
          sending={saving.sending}
          off={busy || draft === null || !choiceValid(draft)}
          value={dirty ? valueOf(role, draft) : undefined}
          send={start}
          reset={() => {
            setDraft(null);
            saving.reset();
          }}
        />
      }
    >
      <Stack gap="xs">
        <Text size="sm" c="dimmed" tabIndex={-1} ref={focused}>
          {text('ui.agents.role-about', { role })}
        </Text>
        <Choice {...props} held={held} choice={draft ?? choiceOf(role, held)} disabled={busy} pick={setDraft} />
        {under}
        {saving.error !== null && <Failed message={saving.error} focus />}
      </Stack>
    </SidePane>
  );
};

// Where the role's value comes from, whether it has an effect and who sets it themselves.
const RoleState = ({ settings, role, scope }: Pick<EditorProps, 'settings' | 'role' | 'scope'>): ReactNode => (
  <>
    <OriginText
      from={
        heldIn(settings, scope, role) === undefined
          ? backFrom(settings, scope, ['models', role], undefined).origin
          : 'here'
      }
      standing={useStanding([`models.${role}`])}
    />
    <TurnedOff settingKey={`models.${role}`} read={settings} />
    <Overridden settingKey={`models.${role}`} />
  </>
);

// What gives the user's own value of the role in a project to the team.
const ShareRole = ({ settings, role, scope }: Pick<EditorProps, 'settings' | 'role' | 'scope'>): ReactNode => {
  const held = heldIn(settings, scope, role);
  const path = ['models', role];
  const item = {
    key: path.join('.'),
    inherited: withoutFile(settings, path, defaultOf(settings, role)),
    effects: settings.schema.properties?.['models']?.['x-effect'] ?? [],
  };
  return (
    <Share
      name={text('ui.agents.role-name', { role })}
      value={held === undefined ? '' : valueText(held)}
      items={[item]}
    />
  );
};

// The pick of the role's model, what runs now and from which layer, with Change for a value of several models, and the link back.
const RoleParts = ({
  open,
  busy,
  issue,
  control,
  edit,
  reset,
  ...props
}: EditorProps & {
  open: boolean;
  busy: boolean;
  /** Why the layer cannot set the role. */
  issue: ReturnType<typeof agentScopeRefusal>;
  /** The pick of its model. */
  control: ReactNode;
  edit: () => void;
  reset: () => void;
}): ReactNode => {
  const { setup, settings, role, scope } = props;
  const key = `models.${role}`;
  const name = text('ui.agents.role-name', { role });
  const back = backOf(settings, scope, role);
  return (
    <SettingParts
      wide
      name={<SettingName id={`agent-role-${role}`} title={name} settingKey={key} />}
      about={[text('ui.agents.role-about', { role }), ...(issue === null ? [] : [text(issue.code, issue.params)])].join(
        ' ',
      )}
      state={<RoleState settings={settings} role={role} scope={scope} />}
      share={<ShareRole settings={settings} role={role} scope={scope} />}
      back={back !== null && <BackLink name={name} back={back} disabled={busy} onClick={reset} />}
    >
      {control}
      <Group justify="space-between" align="flex-start" gap="xs" mt="xs" className="role-effect">
        <InEffect role={role} setup={setup} fallbackLayer={fallbackLayer(settings)} />
        <Button
          size="compact-sm"
          variant="default"
          aria-label={text('ui.project.change', { name })}
          aria-expanded={open}
          onClick={edit}
        >
          {text('ui.project.change', { name: 'none' })}
        </Button>
      </Group>
    </SettingParts>
  );
};

// The role's pick, as a change that is sent leaves it.
const RolePick = ({
  setup,
  settings,
  role,
  scope,
  change: { field, saving },
  disabled,
  start,
}: EditorProps & {
  change: ReturnType<typeof useLayerDraft>;
  disabled: boolean;
  start: (value: JsonValue) => void;
}): ReactNode => {
  const pending = saving.sending ? saving.variables : undefined;
  return (
    <RoleSelect
      role={role}
      setup={setup}
      agents={agentsOf(settings, setup)}
      servers={Object.keys(valueAt(settings.values.user, ['modelServers']) ?? {})}
      held={pending === undefined ? field.value : (pending.value ?? undefined)}
      // A layer over the user config adds its reviewers, so it starts with none.
      inherited={role === 'review' && scope !== 'user' ? undefined : field.inherited}
      headedBy={`agent-role-${role}-title`}
      disabled={disabled}
      start={start}
    />
  );
};

/** One model role in a row: its model or one per risk, what runs now and from which layer, its default, and Change, which opens what the picked layer holds in the side column. */
export const RoleCard = (props: EditorProps): ReactNode => {
  const { setup, role, scope } = props;
  const [open, setOpen] = useState(false);
  const change = useLayerDraft(props, () => setOpen(false));
  const { field, saving, start } = change;
  const issue = agentScopeRefusal(setup.repo, scope, `models.${role}`, roleAllowedInProject(role));
  const busy = saving.sending || issue !== null;
  const keepFocus = useFocusBack(busy);
  const send = (value: JsonValue): void => {
    keepFocus(document.activeElement);
    start(value);
  };
  const close = (): void => {
    change.setDraft(null);
    change.reset();
    setOpen(false);
  };
  // The open side column says why a change of its own was refused.
  const isSaidThere = open && saving.error !== null;
  return (
    <SettingLine headedBy={`agent-role-${role}-title`}>
      <RoleParts
        {...props}
        open={open}
        busy={busy}
        issue={issue}
        control={<RolePick {...props} change={change} disabled={busy || open} start={send} />}
        edit={() => setOpen(true)}
        reset={() => send(null)}
      />
      {open && <LayerEditor {...props} change={change} refused={issue !== null} close={close} />}
      {!isSaidThere && <Outcome change={change} field={field} scope={scope} />}
    </SettingLine>
  );
};
