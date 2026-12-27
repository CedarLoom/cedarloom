import './badge.css';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CirclePause,
  CircleSlash,
  CircleStop,
  CircleX,
  Clock,
  Coins,
  GitMerge,
  GitPullRequest,
  Hand,
  Info,
  Lock,
  type LucideIcon,
  Minus,
  PencilLine,
  Play,
  ShieldAlert,
  Tag,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { type Shape, StateShape } from './state-shape.tsx';

type Tone = 'ok' | 'bad' | 'warn' | 'accent' | 'neutral' | 'needs' | 'work' | 'review';

type Looks = Record<string, readonly [Tone, LucideIcon | Shape]>;

// A state of the design: its shape, in its color.
const S = {
  ok: ['ok', 'ok'],
  merged: ['ok', 'merged'],
  failed: ['bad', 'failed'],
  off: ['neutral', 'off'],
  ready: ['neutral', 'ready'],
  held: ['neutral', 'held'],
  working: ['work', 'working'],
  review: ['review', 'review'],
  needs: ['needs', 'needs'],
  stuck: ['bad', 'stuck'],
} as const;

// Each kind's statuses: a state shows the design's shape, anything else an icon; a status this app does not know shows
// neutral, without either.
const LOOKS = {
  checks: {
    success: S.ok,
    failure: S.failed,
    error: S.failed,
    pending: ['warn', Clock],
    skipped: S.off,
    cancelled: ['neutral', CircleSlash],
    none: S.off,
  },
  pull: {
    open: ['accent', GitPullRequest],
    draft: ['neutral', PencilLine],
    merged: S.merged,
    closed: ['neutral', CircleSlash],
  },
  pulls: {
    needs: S.needs,
    failed: S.failed,
    working: S.working,
    review: S.review,
  },
  project: {
    needs: S.needs,
    failing: S.failed,
    working: S.working,
    waiting: S.ready,
    idle: S.off,
  },
  sync: {
    synced: S.ok,
    behind: ['warn', ArrowDown],
    ahead: ['accent', ArrowUp],
    diverged: ['warn', ArrowUpDown],
    none: S.off,
    detached: S.off,
  },
  tree: { clean: S.ok, changed: ['warn', PencilLine] },
  merge: {
    clean: ['ok', GitMerge],
    blocked: ['neutral', Lock],
    behind: ['warn', ArrowDown],
    dirty: ['bad', TriangleAlert],
    unstable: ['warn', TriangleAlert],
    draft: ['neutral', PencilLine],
  },
  history: {
    ok: S.ok,
    refused: S.failed,
    merged: S.merged,
    closed: ['neutral', CircleSlash],
    failed: S.failed,
    done: S.ok,
    question: ['warn', TriangleAlert],
    stopped: ['warn', CircleStop],
    'timed out': ['warn', TriangleAlert],
    stalled: S.stuck,
    capped: ['warn', TriangleAlert],
    limit: ['warn', TriangleAlert],
    taken: ['neutral', CircleSlash],
  },
  step: {
    running: S.working,
    ok: S.ok,
    failed: S.failed,
    skipped: S.off,
    stopped: ['warn', CircleStop],
  },
  job: { running: S.working, 'needs-you': S.needs, 'waited out': S.held },
  outcome: {
    queued: S.ready,
    running: S.working,
    owner: S.needs,
    merged: S.merged,
    closed: ['neutral', CircleSlash],
    failed: S.failed,
    stopped: ['warn', CircleStop],
    'timed out': ['bad', Clock],
    question: ['warn', TriangleAlert],
    refused: S.failed,
    stalled: S.stuck,
    capped: ['warn', TriangleAlert],
    limit: ['warn', TriangleAlert],
    taken: ['neutral', CircleSlash],
  },
  doctor: {
    pass: S.ok,
    warn: ['warn', TriangleAlert],
    fail: S.failed,
    skipped: S.off,
    advice: ['neutral', Info],
  },
  config: { match: S.ok, differs: ['warn', TriangleAlert], missing: ['bad', CircleX] },
  watcher: { running: S.ok, stopped: S.failed },
  // The watcher's lights, in the tones of its chip (watcher-light.ts).
  light: {
    running: S.ok,
    starting: ['neutral', Clock],
    watching: ['warn', CirclePause],
    failing: ['warn', TriangleAlert],
    stale: ['warn', TriangleAlert],
    stopped: ['neutral', CircleStop],
    crashed: S.failed,
    missing: ['bad', X],
    unread: ['bad', X],
    offline: ['bad', X],
  },
  attention: {
    'needs-owner': S.needs,
    'needs-human': S.needs,
    'merge-ready': ['ok', GitMerge],
    release: ['accent', Tag],
    plan: ['accent', PencilLine],
    'owner-step': S.needs,
    'check-warned': ['warn', TriangleAlert],
    health: ['warn', TriangleAlert],
    'job-capped': ['warn', Coins],
    'job-set-aside': ['warn', CirclePause],
    'usage-near': ['warn', Clock],
    'watcher-restarted': ['warn', TriangleAlert],
    'choices-made': ['neutral', Info],
  },
  start: { held: S.held, started: S.working },
  review: {
    approved: S.ok,
    changes_requested: ['bad', X],
    review_required: ['warn', Clock],
  },
  live: {
    queued: S.ready,
    blocked: ['warn', Lock],
    working: S.working,
    review: S.review,
    needs: S.needs,
    shipped: S.merged,
    stuck: S.stuck,
  },
  queue: {
    started: S.working,
    waiting: S.ready,
    blocked: ['warn', Lock],
    'needs-owner': S.needs,
    held: S.held,
    unreached: ['neutral', Clock],
    off: S.off,
  },
  trigger: {
    on: S.ok,
    off: S.off,
    builtin: ['neutral', Tag],
    unsupported: ['warn', TriangleAlert],
  },
  feature: {
    on: S.ok,
    off: S.off,
    model: ['warn', Coins],
    security: ['warn', ShieldAlert],
    merging: ['warn', GitMerge],
  },
  guard: { on: S.ok, off: ['warn', TriangleAlert], changed: ['warn', PencilLine], locked: ['neutral', Lock] },
  phase: { slow: ['warn', TriangleAlert] },
  score: { ok: S.ok, deducted: ['warn', TriangleAlert], unknown: S.off },
  level: { error: ['bad', X], warn: ['warn', TriangleAlert], info: ['neutral', Info], debug: ['neutral', Minus] },
  risk: { low: ['neutral', Minus], medium: ['neutral', Minus], high: ['warn', TriangleAlert], critical: ['bad', X] },
  ask: {
    low: ['neutral', Hand],
    medium: ['neutral', Hand],
    high: ['accent', Play],
    full: ['warn', TriangleAlert],
  },
  proposal: { removal: ['warn', TriangleAlert] },
  bench: {
    solved: S.ok,
    unsolved: ['neutral', X],
    capped: ['warn', Coins],
    'timed out': ['warn', Clock],
    crashed: S.failed,
    limit: ['neutral', CircleSlash],
    failed: S.failed,
  },
  benchRun: { running: S.working, done: S.ok, stopped: ['warn', CircleStop] },
  setup: { today: ['neutral', Tag], recommended: S.ok },
} satisfies Record<string, Looks>;

/** A status of `kind`: its shape or icon and its text `children`, colored from the brand's status tokens. */
export const StatusBadge = ({
  kind,
  status,
  children,
}: {
  kind: keyof typeof LOOKS;
  status: string;
  children: ReactNode;
}): ReactNode => {
  const looks: Looks = LOOKS[kind];
  const [tone, Icon] = (Object.hasOwn(looks, status) ? looks[status] : undefined) ?? (['neutral', null] as const);
  return (
    <span className="badge" data-mark data-tone={tone}>
      {typeof Icon === 'string' ? (
        <StateShape shape={Icon} />
      ) : (
        Icon !== null && <Icon size={14} strokeWidth={2.25} aria-hidden />
      )}
      {children}
    </span>
  );
};
