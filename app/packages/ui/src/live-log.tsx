import './live-log.css';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';
import type { Task } from './task-measures.ts';

type JournalRun = components['schemas']['RunList']['runs'][number];

/** One line in the live log list, with a monotonic id so trimmed buffers keep stable keys. */
export interface LogLine {
  id: number;
  text: string;
}

/** One chunk delivered by a `log` event on `GET /api/live/runs/:runId/log`. */
export interface LiveLogChunk {
  step: string;
  text: string;
  next: number;
}

// Maximum lines kept in the browser so a long step does not grow unboundedly.
const MAX_LOG_LINES = 2000;

// Within this distance of the bottom, arriving lines keep scrolling the newest line into view.
const BOTTOM_SLACK_PX = 24;

/** Splits a chunk of whole lines and appends them to `current`, capping at `MAX_LOG_LINES`. */
export const appendLines = (
  current: readonly LogLine[],
  chunk: string,
  nextId: number,
): { lines: LogLine[]; nextId: number } => {
  if (chunk === '') return { lines: [...current], nextId };
  const stripped = chunk.endsWith('\n') ? chunk.slice(0, -1) : chunk;
  const parts = stripped.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  let id = nextId;
  const added = parts.map((line) => ({ id: id++, text: line }));
  const combined = [...current, ...added];
  return {
    lines: combined.length > MAX_LOG_LINES ? combined.slice(-MAX_LOG_LINES) : combined,
    nextId: id,
  };
};

const asLogChunk = (value: unknown): LiveLogChunk | null => {
  if (typeof value !== 'object' || value === null) return null;
  const step = 'step' in value ? value.step : undefined;
  const chunkText = 'text' in value ? value.text : undefined;
  const next = 'next' in value ? value.next : undefined;
  return typeof step === 'string' && typeof chunkText === 'string' && typeof next === 'number'
    ? { step, text: chunkText, next }
    : null;
};

// Parses the JSON payload of a `log` server-sent event; null when malformed.
const parseLogChunk = (raw: unknown): LiveLogChunk | null => {
  if (typeof raw !== 'string') return null;
  try {
    return asLogChunk(JSON.parse(raw));
  } catch {
    return null;
  }
};

/**
 * Subscribes to `open`, `log` and `end` events from a live-log `EventSource`, closing the source on `end` so the
 * browser does not reconnect to a finished run and calling `onReconnect` when an already-opened source reconnects.
 */
export const followLiveLog = (
  source: EventTarget & { close: () => void },
  onChunk: (chunk: LiveLogChunk) => void,
  onEnd: () => void,
  onReconnect: () => void = () => undefined,
): (() => void) => {
  let opened = false;
  const onOpen = (): void => {
    if (opened) onReconnect();
    opened = true;
  };
  const onLog = (event: Event): void => {
    if (!(event instanceof MessageEvent)) return;
    const chunk = parseLogChunk(event.data);
    if (chunk !== null) onChunk(chunk);
  };
  const onEnded = (): void => {
    source.close();
    onEnd();
  };
  source.addEventListener('open', onOpen);
  source.addEventListener('log', onLog);
  source.addEventListener('end', onEnded);
  return () => {
    source.removeEventListener('open', onOpen);
    source.removeEventListener('log', onLog);
    source.removeEventListener('end', onEnded);
    source.close();
  };
};

/** The open run of `task` whose agent is currently running a step, or null when none runs. */
export const openRunOf = (task: Task, runs: readonly JournalRun[]): (JournalRun & { step: string }) | null => {
  if (task.end !== null) return null;
  const found = runs.find(
    ({ repo, tracker, issue, pr, step, endedAt }) =>
      (endedAt ?? null) === null &&
      step !== null &&
      repo?.toLowerCase() === task.repo.toLowerCase() &&
      ((task.issue !== null && tracker === null && issue === task.issue) || (task.pr !== null && pr === task.pr)),
  );
  return found !== undefined && found.step !== null ? { ...found, step: found.step } : null;
};

// Equal lines in a row as one, with how many there are.
const countedRuns = (lines: readonly LogLine[]): (LogLine & { count: number })[] => {
  const runs: (LogLine & { count: number })[] = [];
  for (const line of lines) {
    const last = runs.at(-1);
    if (last?.text === line.text) last.count += 1;
    else runs.push({ ...line, count: 1 });
  }
  return runs;
};

/**
 * Read-only `<ol role="log">` of a running flow step's output, equal lines in a row counted, that keeps the newest line
 * in view while at the bottom, and says so once the reader scrolled up.
 */
export const LiveLogList = ({ step, lines }: { step: string; lines: readonly LogLine[] }): ReactNode => {
  const listRef = useRef<HTMLOListElement | null>(null);
  const [following, setFollowing] = useState(true);
  const lastId = lines.at(-1)?.id;

  // Before the browser paints: the scroll event of the last lines would else find new ones below and stop following.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el !== null && following && typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight });
    }
  }, [lastId, following]);

  return (
    <Section title={text('ui.runs.live-log-title', { step })}>
      <ol
        ref={listRef}
        role="log"
        className="live-log"
        tabIndex={0}
        aria-label={text('ui.runs.live-log-label', { step })}
        onScroll={(event) => {
          const el = event.currentTarget;
          setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_SLACK_PX);
        }}
      >
        {lines.length === 0 ? (
          <li className="live-log-empty">{text('ui.runs.live-log-waiting')}</li>
        ) : (
          countedRuns(lines).map((line) => (
            <li key={line.id} className="live-log-line">
              {line.text}
              {line.count > 1 && (
                <span className="live-log-count">{text('ui.runs.live-log-count', { count: line.count })}</span>
              )}
            </li>
          ))
        )}
      </ol>
      {/* Always there, so saying it moves nothing. */}
      <p className="live-log-note" role="status">
        {following ? '' : text('ui.runs.live-log-stopped')}
      </p>
    </Section>
  );
};

/** Tails `GET /api/live/runs/:runId/log` while a flow step is running and renders its lines in `<ol role="log">`. */
export const LiveLog = ({ runId, step }: { runId: string; step: string }): ReactNode => {
  const [state, setState] = useState<{ step: string; lines: LogLine[]; nextId: number }>({
    step,
    lines: [],
    nextId: 0,
  });

  useEffect(() => {
    setState({ step, lines: [], nextId: 0 });
    if (typeof EventSource === 'undefined') return undefined;
    const url = `/api/live/runs/${encodeURIComponent(runId)}/log`;
    return followLiveLog(
      new EventSource(url),
      (chunk) =>
        setState((prev) => {
          const base = prev.step === chunk.step ? prev.lines : [];
          const next = appendLines(base, chunk.text, prev.nextId);
          return { step: chunk.step, lines: next.lines, nextId: next.nextId };
        }),
      () => undefined,
      () => setState((prev) => ({ ...prev, lines: [] })),
    );
  }, [runId]);

  const activeStep = state.lines.length > 0 ? state.step : step;
  return <LiveLogList key={activeStep} step={activeStep} lines={state.lines} />;
};
