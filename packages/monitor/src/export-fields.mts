// The closed lists of the anonymous export (docs/cli/export.md): every text its document may hold that is no week, version or setting
// name. export.mts writes only these, and the app's reader, the source of cli/contract/export.schema.json, takes only these.
import { AGENTS } from '@cedarloom/hosts/agents';
import { KINDS } from '@cedarloom/shared/task-record';

export const SCHEMA_VERSION = 1;
// What stands for the name of something of the user's own, and for a value outside its list.
export const CUSTOM = 'custom';
export const OTHER = 'other';

export const SYSTEMS = ['darwin', 'linux', 'win32', OTHER] as const;
export const PROCESSORS = ['arm64', 'x64', OTHER] as const;
export const AGENT_NAMES = [...AGENTS, OTHER] as const;

// The shipped flows and their steps (plugins/cedarloom/skills/workflow/assets/flows); a job of a chain has the chain's name and its flow's step.
const IMPLEMENT_REVIEW = ['ready', 'classify', 'spec', 'build', 'stale', 'behavior', 'review', 'security', 'security-findings', 'fix', 'recheck', 'gate', 'merge', 'merged', 'stopped', 'failed', 'escalated', 'not-ready', 'already-done'] as const;
const SHAPE = ['plan', 'refine', 'split', 'ready', 'approve', 'file', 'done', 'stopped', 'failed', 'unready'] as const;
export const FLOW_STEPS = {
  'builtin/analyze': ['collect', 'analyze', 'done', 'failed'],
  'builtin/backlog': ['groom', 'done', 'failed'],
  'builtin/fix-pull-request': ['fix', 'checks', 'done', 'failed'],
  'builtin/full': [...SHAPE, ...IMPLEMENT_REVIEW],
  'builtin/implement': ['triage', 'refine', 'write', 'build', 'rebuild', 'checks', 'merge', 'merged', 'stopped', 'failed', 'waits'],
  'builtin/implement-review': IMPLEMENT_REVIEW,
  'builtin/maintain': ['audit', 'done', 'failed'],
  'builtin/refine': ['refine', 'write', 'done', 'failed', 'waits'],
  'builtin/shape': SHAPE,
  'builtin/triage': ['triage', 'done', 'failed'],
} as const satisfies Record<string, readonly string[]>;
export const FLOWS = [...Object.keys(FLOW_STEPS), CUSTOM];
// A job outside a flow run has its kind as its step.
export const JOB_KINDS = [...KINDS, 'schedule'] as const;
export const STEPS = [...new Set<string>([...Object.values(FLOW_STEPS).flat(), ...JOB_KINDS]), CUSTOM];

// done: the job ended well, null in its event.
export const RESULTS = ['done', 'merged', 'closed', 'failed', 'question', 'refused', 'stopped', 'timed out', 'stalled', 'capped', 'limit', 'taken', OTHER] as const;
export const CAUSES = ['no result', 'job folder gone', 'refused', 'rerun', 'github 5xx', 'branch moved', 'conflict', 'checks red', 'out of time', 'cap', 'stopped', OTHER] as const;
export const HOLDS = ['blocked', 'starts after', 'red branch', 'rate limit', 'paused', 'conflict follow-up', 'machine', 'usage', 'worker cap', 'limit', OTHER] as const;
// The action settings the action log files a refused call under.
export const REFUSED = ['merge', 'release', 'dispatch', 'dependencies', 'configEdits', 'removals', 'ready', 'ownerLabels', 'unclassified', OTHER] as const;

// The classes of a number: the label of the first bound it is below, else the last label.
const classes = <const L extends readonly string[]>(bounds: readonly number[], labels: L) => ({ labels, of: (n: number): L[number] => labels[bounds.findIndex((b) => n < b)] ?? labels.at(-1)! });
export const CORES = classes([5, 9, 17, 33], ['1-4', '5-8', '9-16', '17-32', 'over 32']);
export const GIB = classes([1, 4, 8, 16, 32, 64, 128, 256], ['under 1', '1-4', '4-8', '8-16', '16-32', '32-64', '64-128', '128-256', 'over 256']);
export const PERCENT = classes([25, 50, 75, 90], ['under 25', '25-50', '50-75', '75-90', 'over 90']);

export const WEEK = /^\d{4}-W\d{2}$/;
export const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
// A setting's name: its keys in CedarLoom's config schema, with dots.
export const SETTING = /^[A-Za-z]{1,40}(?:\.[A-Za-z]{1,40}){0,6}$/;
// The value of a fixed choice, as the config schema lists it.
export const CHOICE = /^[A-Za-z][A-Za-z/-]{0,39}$/;
