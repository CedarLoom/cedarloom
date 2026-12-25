import './badge.css';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CircleDot,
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

type Tone = 'ok' | 'bad' | 'warn' | 'accent' | 'neutral';

type Looks = Record<string, readonly [Tone, LucideIcon]>;

// Each kind's statuses as their tone and icon; a status this app does not know shows neutral, without an icon.
const LOOKS = {
  checks: {
    success: ['ok', Check],
    failure: ['bad', X],
    error: ['bad', X],
    pending: ['warn', Clock],
    skipped: ['neutral', Minus],
    cancelled: ['neutral', CircleSlash],
    none: ['neutral', Minus],
  },
  pull: {
    open: ['accent', GitPullRequest],
    draft: ['neutral', PencilLine],
    merged: ['ok', GitMerge],
    closed: ['neutral', CircleSlash],
  },
  project: {
    needs: ['warn', Hand],
    failing: ['bad', X],
    working: ['accent', Play],
    waiting: ['neutral', Clock],
    idle: ['neutral', Minus],
  },
  sync: {
    synced: ['ok', Check],
    behind: ['warn', ArrowDown],
    ahead: ['accent', ArrowUp],
    diverged: ['warn', ArrowUpDown],
    none: ['neutral', Minus],
    detached: ['neutral', Minus],
  },
  tree: { clean: ['ok', Check], changed: ['warn', PencilLine] },
  merge: {
    clean: ['ok', GitMerge],
    blocked: ['neutral', Lock],
    behind: ['warn', ArrowDown],
    dirty: ['bad', TriangleAlert],
    unstable: ['warn', TriangleAlert],
    draft: ['neutral', PencilLine],
  },
  history: {
    ok: ['ok', Check],
    refused: ['bad', X],
    merged: ['ok', GitMerge],
    closed: ['neutral', CircleSlash],
    failed: ['bad', X],
    done: ['ok', Check],
    question: ['warn', TriangleAlert],
    stopped: ['warn', CircleStop],
    'timed out': ['warn', TriangleAlert],
    stalled: ['warn', TriangleAlert],
    capped: ['warn', TriangleAlert],
    limit: ['warn', TriangleAlert],
    taken: ['neutral', CircleSlash],
  },
  step: {
    running: ['accent', CircleDot],
    ok: ['ok', Check],
    failed: ['bad', X],
    skipped: ['neutral', Minus],
    stopped: ['warn', CircleStop],
  },
  job: { running: ['accent', CircleDot], 'needs-you': ['warn', Hand], 'waited out': ['warn', CirclePause] },
  outcome: {
    queued: ['neutral', Clock],
    running: ['accent', CircleDot],
    owner: ['warn', Hand],
    merged: ['ok', GitMerge],
    closed: ['neutral', CircleSlash],
    failed: ['bad', X],
    stopped: ['warn', CircleStop],
    'timed out': ['bad', Clock],
    question: ['warn', TriangleAlert],
    refused: ['bad', X],
    stalled: ['warn', TriangleAlert],
    capped: ['warn', TriangleAlert],
    limit: ['warn', TriangleAlert],
    taken: ['neutral', CircleSlash],
  },
  doctor: {
    pass: ['ok', Check],
    warn: ['warn', TriangleAlert],
    fail: ['bad', X],
    skipped: ['neutral', Minus],
    advice: ['neutral', Info],
  },
  config: { match: ['ok', Check], differs: ['warn', TriangleAlert], missing: ['bad', CircleX] },
  watcher: { running: ['ok', Check], stopped: ['bad', X] },
  // The watcher's lights, in the tones of its chip (watcher-light.ts).
  light: {
    running: ['ok', Check],
    starting: ['neutral', Clock],
    watching: ['warn', CirclePause],
    failing: ['warn', TriangleAlert],
    stale: ['warn', TriangleAlert],
    stopped: ['neutral', CircleStop],
    crashed: ['bad', X],
    missing: ['bad', X],
    unread: ['bad', X],
    offline: ['bad', X],
  },
  attention: {
    'needs-owner': ['warn', Hand],
    'needs-human': ['warn', Hand],
    'merge-ready': ['ok', GitMerge],
    release: ['accent', Tag],
    plan: ['accent', PencilLine],
    'owner-step': ['warn', Hand],
    'check-warned': ['warn', TriangleAlert],
    health: ['warn', TriangleAlert],
    'job-capped': ['warn', Coins],
    'job-set-aside': ['warn', CirclePause],
    'usage-near': ['warn', Clock],
    'watcher-restarted': ['warn', TriangleAlert],
    'choices-made': ['neutral', Info],
  },
  start: { held: ['warn', Lock], started: ['accent', Play] },
  review: {
    approved: ['ok', Check],
    changes_requested: ['bad', X],
    review_required: ['warn', Clock],
  },
  live: {
    queued: ['neutral', Clock],
    blocked: ['warn', Lock],
    working: ['accent', CircleDot],
    review: ['accent', CircleDot],
    needs: ['warn', Hand],
    shipped: ['ok', GitMerge],
  },
  queue: {
    started: ['accent', Play],
    waiting: ['neutral', Clock],
    blocked: ['warn', Lock],
    'needs-owner': ['warn', Hand],
    held: ['warn', CirclePause],
  },
  trigger: {
    on: ['ok', Check],
    off: ['neutral', Minus],
    builtin: ['neutral', Tag],
    unsupported: ['warn', TriangleAlert],
  },
  feature: {
    on: ['ok', Check],
    off: ['neutral', Minus],
    model: ['warn', Coins],
    security: ['warn', ShieldAlert],
    merging: ['warn', GitMerge],
  },
  guard: { on: ['ok', Check], off: ['warn', TriangleAlert], changed: ['warn', PencilLine], locked: ['neutral', Lock] },
  phase: { slow: ['warn', TriangleAlert] },
  score: { ok: ['ok', Check], deducted: ['warn', TriangleAlert], unknown: ['neutral', Minus] },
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
    solved: ['ok', Check],
    unsolved: ['neutral', X],
    capped: ['warn', Coins],
    'timed out': ['warn', Clock],
    crashed: ['bad', CircleX],
    limit: ['neutral', CircleSlash],
    failed: ['bad', CircleX],
  },
  benchRun: { running: ['accent', CircleDot], done: ['ok', Check], stopped: ['warn', CircleStop] },
  setup: { today: ['neutral', Tag], recommended: ['ok', Check] },
} satisfies Record<string, Looks>;

/** A status of `kind` as a badge: an icon and its text `children`, colored from the brand's status tokens. */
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
    <span className="badge" data-tone={tone}>
      {Icon !== null && <Icon size={12} strokeWidth={2.25} aria-hidden />}
      {children}
    </span>
  );
};
