import { Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Listing } from './listing.tsx';
import { dataOf } from './load.tsx';
import { language, text } from './message.ts';
import type { components } from './openapi.d.ts';
import { judgeWrong, useRecentScores } from './owner-score.tsx';
import { type ScorePart, type ScoreReason, scorePartsOf } from './score-parts.ts';
import { Section } from './section.tsx';
import { durationText, numberText, timeText, tokensText } from './task-format.ts';
import type { FullTask } from './task-measures.ts';

type RubricFailure = components['schemas']['RubricScores']['failed'][number];

const outcomeLabel = (status: string): string =>
  text('ui.tasks.outcome', { key: status.replaceAll(' ', '_'), outcome: status });

const formatOutcome = ({ outcome, failure }: Extract<ScoreReason, { code: 'outcome' }>): string => {
  const state = outcome === null ? text('ui.tasks.none') : outcomeLabel(outcome);
  return failure === null ? state : text('ui.details.score.outcome', { outcome: state, failure });
};

const formatTimeCost = ({ phases, hours }: Extract<ScoreReason, { code: 'time_cost' }>): string => {
  const total = durationText(hours === null ? null : hours * 3_600_000);
  if (phases.length === 0) return text('ui.details.score.time-clean', { hours: total });
  const named = new Intl.ListFormat(language).format(phases.map((phase) => text('ui.tasks.phase', { phase })));
  return text('ui.details.score.time', { hours: total, phases: named });
};

const formatTokens = ({ total, build, review, fix }: Extract<ScoreReason, { code: 'tokens' }>): string => {
  if (total === null) return text('ui.tasks.none');
  if (build === null && review === null && fix === null)
    return text('ui.details.score.tokens-total', { total: tokensText(total) });
  return text('ui.details.score.tokens', {
    total: tokensText(total),
    build: tokensText(build),
    review: tokensText(review),
    fix: tokensText(fix),
  });
};

const formatToolCalls = ({ failed, repeated }: Extract<ScoreReason, { code: 'tool_calls' }>): string =>
  failed === null && repeated === null
    ? text('ui.tasks.none')
    : text('ui.details.score.calls', { failed: String(failed ?? 0), repeated: String(repeated ?? 0) });

const formatReason = (reason: ScoreReason): string => {
  if (reason.code === 'outcome') return formatOutcome(reason);
  if (reason.code === 'ci_red') {
    return text('ui.details.score.ci', { red: String(reason.count), green: String(reason.green) });
  }
  if (reason.code === 'findings') {
    return text('ui.details.score.findings', {
      blocking: String(reason.blocking),
      important: String(reason.important),
      minor: String(reason.minor),
    });
  }
  if (reason.code === 'follow_ups') {
    return text('ui.details.score.followups', {
      followUps: String(reason.followUps),
      conflicts: String(reason.conflicts),
      questions: String(reason.questions),
    });
  }
  if (reason.code === 'time_cost') return formatTimeCost(reason);
  if (reason.code === 'time_waits') {
    return text('ui.details.score.waits', {
      queue: numberText(reason.queue),
      owner: numberText(reason.owner),
      ci: numberText(reason.ci),
      limit: numberText(reason.limit),
    });
  }
  return reason.code === 'tokens' ? formatTokens(reason) : formatToolCalls(reason);
};

const partRow = (part: ScorePart): [string, ...ReactNode[]] => [
  part.part,
  text('ui.details.score.part', { part: part.part }),
  <StatusBadge kind="score" status={part.status}>
    {text('ui.details.score.status', { status: part.status })}
  </StatusBadge>,
  part.reasons.length === 0 ? (
    text('ui.tasks.none')
  ) : (
    <Stack gap={2}>
      {part.reasons.map((reason, index) => (
        <Text key={index} size="sm">
          {formatReason(reason)}
        </Text>
      ))}
    </Stack>
  ),
];

/** Failed rubric checks matching a task, rendered when any exist. */
export const RubricFailureTable = ({
  client,
  rubricFailed,
}: {
  client: Api;
  rubricFailed: readonly RubricFailure[];
}): ReactNode =>
  rubricFailed.length === 0 ? null : (
    <Section title={text('ui.details.score.section', { section: 'rubric' })}>
      <Listing
        columns={['time', 'scorer', 'label', 'score', 'reason', 'action']}
        numbers={['score']}
        rows={rubricFailed.map((run, index) => [
          String(index),
          timeText(run.at),
          run.scorer,
          run.label,
          numberText(run.score),
          run.reason,
          judgeWrong(client, run),
        ])}
      />
    </Section>
  );

/** Failed rubric judge runs of the last 90 days, empty while loading or when unavailable. */
export const useRecentRubricFailures = (client: Api): RubricFailure[] =>
  dataOf(useRecentScores(client).answered)?.failed ?? [];

/** Score parts and their CLI-reported reasons for a task, plus any matching failed rubric checks. */
export const ScoreBreakdown = ({
  client,
  task,
  rubricFailed = [],
}: {
  client: Api;
  task: FullTask;
  rubricFailed?: readonly RubricFailure[];
}): ReactNode => (
  <Stack gap="lg">
    <Section title={text('ui.details.score.section', { section: 'parts' })}>
      <Listing columns={['part', 'status', 'reason']} rows={scorePartsOf(task).map(partRow)} />
      <Text size="sm" c="dimmed">
        {text('ui.details.score.note')}
      </Text>
    </Section>
    <RubricFailureTable client={client} rubricFailed={rubricFailed} />
  </Stack>
);
