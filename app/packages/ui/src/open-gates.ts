import type { components } from './openapi.d.ts';

type Run = components['schemas']['RunList']['runs'][number];

/** The open owner gate of a pull request at the head it holds. */
export interface OpenGate {
  repo: string;
  pr: number;
  risk: Run['risk'];
  template?: Run['template'];
  head: string;
  openedAt: string;
  /** Why cedarloom would refuse an answer. */
  refusal?: Run['gateRefusal'];
}

const at = (time: string): number => Date.parse(time);

/**
 * The newest open owner gate of each pull request on the head of its newest owner gate, the oldest first: a gate on an
 * older head, or of an older build of the pull request, stays open in the journal, but cedarloom resolves only gates of
 * its head, and a run that ended takes no decision.
 */
export const openGates = (runs: readonly Run[]): OpenGate[] => {
  const all = runs.flatMap(({ repo, pr, risk, template, status, gates, gateRefusal }) =>
    repo === null || pr === null || (status !== undefined && status !== 'open')
      ? []
      : Object.values(gates)
          .filter(({ kind }) => kind === 'owner')
          .map(({ status: state, headSha, openedAt }) => ({
            repo,
            pr,
            risk,
            template,
            refusal: gateRefusal,
            head: headSha,
            openedAt,
            open: state === 'open',
          })),
  );
  const taskOf = ({ repo, pr }: OpenGate): string => `${repo.toLowerCase()}#${String(pr)}`;
  const newest = new Map<string, OpenGate & { open: boolean }>();
  for (const gate of all) {
    const seen = newest.get(taskOf(gate));
    if (seen === undefined || at(gate.openedAt) > at(seen.openedAt)) newest.set(taskOf(gate), gate);
  }
  const shown = new Map<string, OpenGate>();
  for (const { open, ...gate } of all) {
    const seen = shown.get(taskOf(gate));
    if (
      open &&
      gate.head === newest.get(taskOf(gate))?.head &&
      (seen === undefined || at(gate.openedAt) > at(seen.openedAt))
    )
      shown.set(taskOf(gate), gate);
  }
  return [...shown.values()].toSorted((a, b) => at(a.openedAt) - at(b.openedAt));
};

/** Whether a gate of `risk` stands first and asks a second time: a critical one, and one of no known risk, which may be critical. */
export const isCritical = (risk: Run['risk']): boolean => risk === null || risk === 'critical';

/** The key of the pull request a gate holds, as owner/repo#n. */
export const gateTask = ({ repo, pr }: Pick<OpenGate, 'repo' | 'pr'>): string => `${repo}#${String(pr)}`;
