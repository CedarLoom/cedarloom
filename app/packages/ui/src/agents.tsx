import {
  addCandidate,
  type AgentSetup,
  agentScopeRefusal,
  type ConfigScope,
  type RoleGroup,
  roleAllowedInProject,
} from '@cedarloom/core';
import { Button, Code, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useConfigClone } from './config-clone.ts';
import type { Api } from './api.ts';
import { type Answer, Failed, focused, Load, type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { type CandidateItem, CandidateList } from './role-candidates.tsx';
import { ScopePick } from './scope-pick.tsx';
import { Section } from './section.tsx';

type Candidate = CandidateItem;
type Step = 'idle' | 'sending' | { saved: ConfigScope; count: number } | { failed: string };
type SetStep = (update: Step | ((now: Step) => Step)) => void;

const sameCandidates = (left: readonly Candidate[], right: readonly Candidate[]): boolean =>
  left.length === right.length &&
  left.every(
    (entry, index) =>
      entry.agent === right[index]?.agent &&
      entry.model === right[index]?.model &&
      entry.effort === right[index]?.effort,
  );

// Status message or refusal alert shown after a save attempt.
const SaveStatus = ({ step, savedText }: { step: Step; savedText: (scope: ConfigScope) => string }): ReactNode => {
  if (typeof step !== 'object') return null;
  if ('failed' in step) return <Failed message={step.failed} focus />;
  return (
    <Text key={step.count} size="sm" role="status" tabIndex={-1} ref={focused}>
      {savedText(step.saved)}
    </Text>
  );
};

// Role card heading and layer badge.
const RoleHead = ({ id, title, layer }: { id: string; title: string; layer: string }): ReactNode => (
  <Group gap="sm">
    <Title order={3} size="h5" id={id}>
      <Code fz="inherit">{title}</Code>
    </Title>
    <Text size="sm" c="dimmed">
      {text('ui.agents.layer', { layer })}
    </Text>
  </Group>
);

// Card shell for one model role entry (editable or read-only command reviewer).
const RoleCard = ({
  id,
  title,
  layer,
  hint,
  children,
}: {
  id: string;
  title: string;
  layer: string;
  hint: string;
  children: ReactNode;
}): ReactNode => (
  <Paper withBorder radius="md" p="md" role="group" aria-labelledby={id}>
    <Stack gap="xs">
      <RoleHead id={id} title={title} layer={layer} />
      <Text size="xs" c="dimmed">
        {hint}
      </Text>
      {children}
    </Stack>
  </Paper>
);

const nextSaved =
  (scope: ConfigScope) =>
  (now: Step): Step => ({ saved: scope, count: typeof now === 'object' && 'count' in now ? now.count + 1 : 1 });

// Sends an agent config write, updates the cached agents read of the picked clone on success, and reports status.
const useAgentSave = (scope: ConfigScope, setStep: SetStep) => {
  const queries = useQueryClient();
  const { key, query } = useConfigClone('agents');
  return async (
    send: (query: { clone?: string }) => Promise<Answer<AgentSetup>>,
    onSaved?: (data: AgentSetup) => void,
  ) => {
    setStep('sending');
    try {
      const { data, error, response } = await send(query);
      if (data === undefined) {
        setStep({ failed: refusalText(error) });
        return;
      }
      onSaved?.(data);
      setStep(nextSaved(scope));
      await queries.cancelQueries({ queryKey: key });
      queries.setQueryData<Received<AgentSetup>>(key, { answer: { data, response }, kept: null });
    } catch (error) {
      setStep({ failed: refusalText(undefined) });
      throw error;
    }
  };
};

// Action buttons under a model role's candidate list: add agent, save and reset.
const RoleActions = ({
  sending,
  dirty,
  canSave,
  add,
  save,
  reset,
}: {
  sending: boolean;
  dirty: boolean;
  canSave: boolean;
  add: () => void;
  save: () => void;
  reset: () => void;
}): ReactNode => (
  <Group gap="xs" mt={4}>
    <Button size="xs" variant="default" disabled={sending} onClick={add}>
      {text('ui.agents.add-agent')}
    </Button>
    <Button size="xs" loading={sending} disabled={!canSave} onClick={save}>
      {text('ui.settings.save')}
    </Button>
    {dirty && (
      <Button size="xs" variant="default" disabled={sending} onClick={reset}>
        {text('ui.agents.reset')}
      </Button>
    )}
  </Group>
);

const roleTitle = (group: RoleGroup, reviewCount: number): string =>
  group.role === 'review' && reviewCount > 1 && group.reviewer !== null
    ? `${group.role} #${group.reviewer + 1}`
    : group.role;

interface RoleEditorProps {
  client: Api;
  setup: AgentSetup;
  group: RoleGroup;
  reviewCount: number;
  scope: ConfigScope;
}

const normalizeCandidates = (draft: readonly Candidate[]): Candidate[] =>
  draft.map(({ agent, model, effort }) => ({ agent, model: model.trim(), effort }));

const candidatesValid = (candidates: readonly Candidate[]): boolean =>
  candidates.length > 0 && candidates.every(({ agent, model }) => agent !== '' && model !== '');

const updatedCandidates = (data: AgentSetup, group: RoleGroup, fallback: Candidate[]): Candidate[] =>
  data.roles.find((one) => one.role === group.role && one.reviewer === group.reviewer)?.candidates ?? fallback;

const CommandReviewer = ({
  id,
  title,
  layer,
  command,
}: {
  id: string;
  title: string;
  layer: string;
  command: string;
}): ReactNode => (
  <RoleCard id={id} title={title} layer={layer} hint={text('ui.agents.command-reviewer')}>
    <Code block>{command}</Code>
  </RoleCard>
);

// Editable card for one model role (or one reviewer entry of `review`), writing through `POST /api/agents/role`.
const RoleEditor = ({ client, setup, group, reviewCount, scope }: RoleEditorProps): ReactNode => {
  const [draft, setDraft] = useState<Candidate[]>(group.candidates);
  const [step, setStep] = useState<Step>('idle');
  const save = useAgentSave(scope, setStep);
  const title = roleTitle(group, reviewCount);
  const id = `agent-role-${group.role}${group.reviewer === null ? '' : `-${group.reviewer}`}`;
  if (group.command !== null)
    return <CommandReviewer id={id} title={title} layer={group.layer} command={group.command} />;
  const scopeIssue = agentScopeRefusal(setup.repo, scope, `models.${group.role}`, roleAllowedInProject(group.role));
  const normalized = normalizeCandidates(draft);
  const dirty = !sameCandidates(normalized, group.candidates);
  const body = { role: group.role, reviewer: group.reviewer, scope, candidates: normalized };
  const submit = () =>
    void save(
      (query) => client.POST('/api/agents/role', { params: { query }, body }),
      (data) => setDraft(updatedCandidates(data, group, normalized)),
    );
  return (
    <RoleCard id={id} title={title} layer={group.layer} hint={text('ui.agents.order-hint')}>
      <CandidateList
        idPrefix={id}
        candidates={draft}
        agents={setup.agents}
        knownModels={setup.knownModels}
        disabled={step === 'sending'}
        onChange={setDraft}
      />
      <RoleActions
        sending={step === 'sending'}
        dirty={dirty}
        canSave={dirty && candidatesValid(normalized) && scopeIssue === null}
        add={() => setDraft((list) => addCandidate(list, setup.agents, setup.knownModels))}
        save={submit}
        reset={() => {
          setDraft(group.candidates);
          setStep('idle');
        }}
      />
      {scopeIssue !== null && (
        <Text size="sm" c="dimmed">
          {text(scopeIssue.code, scopeIssue.params)}
        </Text>
      )}
      <SaveStatus
        step={step}
        savedText={(savedScope) => text('ui.agents.role-saved', { role: title, scope: savedScope })}
      />
    </RoleCard>
  );
};

// Read-only card for the derived verifier role.
const VerifierCard = ({ verifier }: { verifier: AgentSetup['verifier'] }): ReactNode => (
  <Paper withBorder radius="md" p="md" role="group" aria-labelledby="agent-role-verifier">
    <Stack gap="xs">
      <Title order={3} size="h5" id="agent-role-verifier">
        <Code fz="inherit">verifier</Code>
      </Title>
      <Text size="sm">
        {[verifier.agent, verifier.model, verifier.effort].filter((part): part is string => part !== null).join(' / ')}
      </Text>
      <Text size="xs" c="dimmed">
        {text('ui.agents.verifier')}
      </Text>
    </Stack>
  </Paper>
);

// The editable Agents view once loaded: layer picker, model role editors and derived verifier.
const AgentsEditor = ({ client, setup }: { client: Api; setup: AgentSetup }): ReactNode => {
  const [scope, setScope] = useState<ConfigScope>('user');
  const reviewCount = setup.roles.filter(({ role }) => role === 'review').length;
  return (
    <Stack gap="lg">
      <Text>{text('ui.agents.intro')}</Text>
      <ScopePick repo={setup.repo} scope={scope} pick={setScope} label={text('ui.agents.scopes')} />
      <Section title={text('ui.agents.section')}>
        <Stack gap="sm">
          {setup.roles.map((group) => (
            <RoleEditor
              key={`${group.role}-${group.reviewer ?? ''}`}
              client={client}
              setup={setup}
              group={group}
              reviewCount={reviewCount}
              scope={scope}
            />
          ))}
          <VerifierCard verifier={setup.verifier} />
        </Stack>
      </Section>
    </Stack>
  );
};

/**
 * Editable Agents tab: picks a config layer (user, local or project) and edits each model role's ordered candidates
 * (agent, model and effort) through `cedarloom config set`.
 */
export const Agents = ({ client }: { client: Api }): ReactNode => {
  const { key, query } = useConfigClone('agents');
  return (
    <Load queryKey={key} request={() => client.GET('/api/agents', { params: { query } })}>
      {(setup) => <AgentsEditor client={client} setup={setup} />}
    </Load>
  );
};
