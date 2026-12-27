import './pulls.css';
import { Anchor, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { checksOf, Fact } from './approval-proof.tsx';
import { StatusBadge } from './badge.tsx';
import { Tokens } from './board-matrix.tsx';
import { runState } from './check-runs.ts';
import { Listing } from './listing.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { ChecksBadge, MergeBadges, NeedsYou } from './pull-badges.tsx';
import { Section } from './section.tsx';
import { ShowMore } from './show-more.tsx';
import { jobStatusText, workText } from './starts.tsx';
import { statusText } from './task.tsx';
import { costText, durationText, timeText, tokensText } from './task-format.ts';
import { jobTokens } from './task-measures.ts';

export type Pull = components['schemas']['PullView'];
type Run = Pull['runs'][number];
type Event = Pull['timeline'][number];

const FIRST = 10;

const Note = ({ children }: { children: string }): ReactNode => (
  <Text size="sm" c="dimmed">
    {children}
  </Text>
);

const lasted = (start: string, end: string | null): string | null => {
  const ms = Date.parse(end ?? '') - Date.parse(start);
  return Number.isNaN(ms) ? null : durationText(ms);
};

// A cell's main value over a muted detail, if any.
const over = (value: string, detail: string | null): ReactNode => (
  <Stack gap={2}>
    {value}
    {/* A worker's id is one long word: it wraps, so the table fits its box. */}
    {detail !== null && (
      <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
        {detail}
      </Text>
    )}
  </Stack>
);

const modelCell = ({ model, effort }: { model: string | null; effort: string | null }): ReactNode =>
  model === null ? null : over(model, effort);

/** What keeps an open pull request from its merge: what the owner has to do, then the branch rules, then the watcher's last word. */
export const WhatWaits = ({ pull }: { pull: Pull }): ReactNode => (
  <>
    {pull.needsOwner !== null && (
      <Text component="div">
        <NeedsYou reason={pull.needsOwner} />
      </Text>
    )}
    {pull.unmet !== null && <Text>{text('ui.pull.unmet', { rules: pull.unmet })}</Text>}
    {pull.watcher !== null && <Text>{text('ui.pull.watcher', { said: pull.watcher })}</Text>}
    {pull.needsOwner === null && pull.unmet === null && pull.watcher === null && (
      <Text>{text('ui.pull.empty', { section: 'waits' })}</Text>
    )}
  </>
);

// The rounds with the last one's findings and the provider's decision, or that none is recorded.
const reviewOf = ({ reviews, review }: Pull): string => {
  const last = reviews.at(-1);
  const said = [
    ...(last === undefined
      ? []
      : [text('ui.inbox.review', { rounds: reviews.length, findings: text('ui.pull.findings', last.findings) })]),
    ...(review === null ? [] : [text('ui.task.live.review', { review })]),
  ];
  return said.length === 0 ? text('ui.pull.empty', { section: 'reviews_open' }) : said.join('; ');
};

// The checks as one state with how many passed, as the provider rolls them up where no check ran.
const ChecksFact = ({ pull }: { pull: Pull }): ReactNode => {
  const checks = checksOf(pull.runs);
  return (
    <Fact name="checks">
      <ChecksBadge checks={checks?.state ?? pull.checks} />
      {checks !== null && ` ${text('ui.inbox.checks', { passed: checks.passed, total: checks.total })}`}
    </Fact>
  );
};

/**
 * What a merge rests on: the checks, the review, the risk, the size and the merge state; a line without data is left out,
 * and with `gated` the checks and the risk, which the approval's card states.
 */
export const PullProof = ({ pull, gated = false }: { pull: Pull; gated?: boolean }): ReactNode => {
  const risk = pull.task?.risk ?? null;
  return (
    <dl className="inbox-facts">
      {!gated && <ChecksFact pull={pull} />}
      <Fact name="review">{reviewOf(pull)}</Fact>
      {!gated && risk !== null && <Fact name="risk">{text('ui.choices.risk', { risk })}</Fact>}
      {pull.changedPaths !== null && <Fact name="size">{text('ui.pull.files', { count: pull.changedPaths })}</Fact>}
      <Fact name="merge">
        <MergeBadges mergeState={pull.mergeState} review={null} />
      </Fact>
    </dl>
  );
};

/** The workers on the pull request now. A running worker's cost is not known until its session ends. */
export const WorkersNow = ({ workers }: Pick<Pull, 'workers'>): ReactNode => (
  <Section title={text('ui.pull.section', { section: 'workers' })}>
    <Listing
      columns={['kind', 'status', 'agent', 'model', 'active', 'tokens', 'cost']}
      empty={text('ui.pull.empty', { section: 'workers' })}
      rows={workers.map((worker) => [
        worker.job,
        over(workText(worker.kind), worker.job),
        <StatusBadge key="status" kind="job" status={worker.status}>
          {jobStatusText(worker.status)}
        </StatusBadge>,
        over(worker.agent ?? text('ui.tasks.none'), text('ui.pull.provider', { provider: worker.sessionProvider })),
        modelCell(worker),
        durationText(worker.active * 60_000),
        worker.tokens === null ? null : <Tokens key="tokens" job={worker.job} tokens={worker.tokens} />,
        text('ui.pull.cost-running'),
      ])}
    />
  </Section>
);

const RUN_ORDER = ['failure', 'cancelled', 'pending', 'success', 'skipped'];

// The checks, failed ones first.
const Runs = ({ runs, empty }: { runs: readonly Run[]; empty: string }): ReactNode => (
  <ShowMore
    items={runs.toSorted((a, b) => RUN_ORDER.indexOf(runState(a)) - RUN_ORDER.indexOf(runState(b)))}
    count={FIRST}
  >
    {(shown) => (
      <Listing
        columns={['check', 'status', 'duration']}
        empty={empty}
        rows={shown.map((run, index) => {
          const name = run.workflow === null ? run.name : `${run.workflow} / ${run.name}`;
          return [
            // A matrix may run two checks of one name.
            `${name} ${String(index)}`,
            run.url.startsWith('https://') ? <Anchor href={run.url}>{name}</Anchor> : name,
            <ChecksBadge key="status" checks={runState(run)} />,
            lasted(run.startedAt, run.completedAt),
          ];
        })}
      />
    )}
  </ShowMore>
);

/** The checks of the pull request's last commit, those of review bots apart. */
export const Checks = ({ head, runs, botRuns }: Pick<Pull, 'head' | 'runs' | 'botRuns'>): ReactNode => (
  <>
    <Section title={text('ui.pull.checks', { head: head.slice(0, 7) })}>
      <Runs runs={runs} empty={text('ui.pull.empty', { section: 'checks' })} />
    </Section>
    {botRuns.length > 0 && (
      <Section title={text('ui.pull.section', { section: 'bot_checks' })}>
        <Runs runs={botRuns} empty="" />
      </Section>
    )}
  </>
);

const findingsText = (findings: Pull['reviews'][number]['findings']): string => text('ui.pull.findings', findings);

const BotThreads = ({ threads }: { threads: Pull['botThreads'] }): ReactNode => (
  <>
    <Listing
      columns={['bot', 'threads', 'addressed']}
      numbers={['threads', 'addressed']}
      rows={[...Map.groupBy(threads, ({ bot }) => bot)].map(([bot, own]) => [
        bot,
        bot,
        String(own.length),
        String(own.filter(({ addressed }) => addressed).length),
      ])}
    />
    <Note>{text('ui.pull.bot-note')}</Note>
  </>
);

/** The review rounds with their findings and the review bots' threads, or that none is recorded. */
export const Reviews = ({ reviews, botThreads, status }: Pull): ReactNode => (
  <Section title={text('ui.pull.section', { section: 'reviews' })}>
    {reviews.length > 0 && (
      <Listing
        columns={['started', 'duration', 'findings']}
        rows={reviews.map(({ start, end, findings }, index) => [
          String(index),
          timeText(start),
          lasted(start, end),
          findingsText(findings),
        ])}
      />
    )}
    {botThreads.length > 0 && <BotThreads threads={botThreads} />}
    {reviews.length === 0 && botThreads.length === 0 && (
      <Note>
        {text('ui.pull.empty', { section: status === 'open' || status === 'draft' ? 'reviews_open' : 'reviews' })}
      </Note>
    )}
  </Section>
);

const endedText = (outcome: string | null): string =>
  outcome === null || outcome === 'done' ? text('ui.pull.done') : statusText(outcome);

const detailOf = ({ event, at, end, detail }: Event, reviews: Pull['reviews']): ReactNode => {
  if (detail === null) return null;
  if (event === 'ci') return <ChecksBadge checks={detail === 'green' ? 'success' : 'failure'} />;
  if (event === 'review') {
    const round = reviews.find((one) => one.end === at);
    return round === undefined ? detail : findingsText(round.findings);
  }
  return end === null ? jobStatusText(detail) : endedText(detail);
};

/** What happened on the pull request, oldest first. */
export const Timeline = ({ timeline, reviews, status }: Pull): ReactNode => (
  <Section title={text('ui.pull.section', { section: 'timeline' })}>
    <Listing
      columns={['time', 'what', 'duration', 'detail']}
      rows={timeline.map((entry, index) => [
        String(index),
        timeText(entry.at),
        text('ui.pull.event', { key: entry.event.replaceAll(/[- ]/g, '_'), event: entry.event }),
        lasted(entry.at, entry.end),
        detailOf(entry, reviews),
      ])}
    />
    <Note>{text('ui.pull.timeline-note', { ended: status === 'merged' || status === 'closed' ? 'yes' : 'no' })}</Note>
  </Section>
);

/** The workers whose sessions ended. */
export const WorkersBefore = ({ jobs }: Pick<Pull, 'jobs'>): ReactNode => (
  <Section title={text('ui.pull.section', { section: 'jobs' })}>
    <Listing
      columns={['kind', 'outcome', 'agent', 'model', 'started', 'duration', 'tokens', 'cost']}
      numbers={['tokens', 'cost']}
      empty={text('ui.pull.empty', { section: 'jobs' })}
      rows={jobs.map((job) => [
        job.job,
        workText(job.kind),
        over(endedText(job.outcome), job.reason?.text ?? null),
        job.agent,
        modelCell(job),
        timeText(job.start),
        lasted(job.start, job.end),
        tokensText(jobTokens(job)),
        costText(job.cost_usd),
      ])}
    />
  </Section>
);
