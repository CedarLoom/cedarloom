// A step's when: the labels the run's ticket must have and must lack for the step to run. An unmet step is skipped and passes the run on
// by its ok transition (packages/watcher/src/flow-runner.mts), so no step that checks a write takes one (packages/config/src/flow-schema.mts).
import { labelRisk } from './flow-gates.mts';
import { WHEN_ROLES, type StepWhen, type WhenRole } from './flow-steps.mts';

// The names the config gives the label roles a when names as @<role>; risk is a prefix, which a label <prefix>:<class> of a risk class meets.
export type WhenNames = Record<WhenRole, string>;

const fold = (label: string) => label.normalize('NFKC').trim().toLowerCase();
const isRole = (entry: string): entry is `@${WhenRole}` => entry.startsWith('@') && (WHEN_ROLES as readonly string[]).includes(entry.slice(1));

// Why the ticket's labels do not meet when, or null where they do.
export function whenUnmet(when: StepWhen, labels: readonly string[], names: WhenNames): string | null {
  const on = labels.map(fold);
  const shown = (entry: string) => (isRole(entry) ? (entry === '@risk' ? `${names.risk}:<class>` : names[entry.slice(1) as WhenRole]) : entry);
  const has = (entry: string) => (entry === '@risk' ? labelRisk(labels, [names.risk]) !== null : on.includes(fold(shown(entry))));
  const missing = when.labels.has?.find((entry) => !has(entry));
  if (missing !== undefined) return `the ticket lacks the label ${shown(missing)}`;
  const extra = when.labels.lacks?.find(has);
  return extra === undefined ? null : `the ticket has the label ${shown(extra)}`;
}
