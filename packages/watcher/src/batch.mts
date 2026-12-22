// Batches (docs/watcher/batch.md), without I/O: which ready issues the watcher builds together as one flow run and one pull request.
import { BATCH_LABEL, type Batch } from '@cedarloom/config/flow';
import { rankOf, RISKS, type Risk } from '@cedarloom/shared/ranks';
import { inAreas } from './ready.mts';
import { SHARED, type Area } from '@cedarloom/shared/order';

// An issue that may batch: its labels and milestone (null for none), the files its text names, its risk class, and its open blockers
// as the watcher reads them (`#12` in the repository, `owner/repo#12` in another). group: the batch the owner named for it by hand
// (`cedarloom batch start`), which takes no issue and file limit.
export type BatchIssue = { number: number; labels: string[]; milestone: string | null; files: string[]; risk: Risk; blockers: string[]; group?: string };
// A planned batch of two or more issues, the first leading its run: its issues, the class it runs at (the highest of theirs), the flow
// that class gets, why they belong together and the files they name.
export type Planned = { issues: number[]; risk: Exclude<Risk, 'critical'>; flow: string; by: string; files: string[] };

// What an issue is grouped by: the batch the owner named, else its cl:batch:<name> label, else its milestone, else the areas its files fall in (a configured area, else
// the first two folders of the path) and its area:<name> labels. Issues group when they share a key of the same kind.
const keysOf = (i: BatchIssue, areas: Area[]): { kind: 'hand' | 'label' | 'milestone' | 'area'; keys: string[] } => {
  if (i.group) return { kind: 'hand', keys: [i.group] };
  const named = i.labels.map((l) => l.toLowerCase()).filter((l) => l.startsWith(`${BATCH_LABEL}:`)).sort()[0];
  if (named) return { kind: 'label', keys: [named] };
  if (i.milestone) return { kind: 'milestone', keys: [i.milestone] };
  const areaOf = (f: string) => inAreas([f], areas).find((a) => a !== SHARED) ?? (f.split('/').slice(0, -1).slice(0, 2).join('/') || '.');
  return { kind: 'area', keys: [...new Set([...i.files.map(areaOf), ...i.labels.map((l) => l.toLowerCase()).filter((l) => /^area[:/]/.test(l))])] };
};

// The batches of issues, which come in the start order and are all startable but for their open blockers. Critical issues and those
// in solo (a retry, a model override) keep their own run. An issue joins the first batch that shares a key of its kind while the batch
// holds fewer than batch.issues issues and, with it, names at most batch.softFiles files. An issue joins only after every open blocker
// of it is in that batch; one with a blocker no batch holds, or a blocker later in the order than a pass reaches, keeps its own run.
// A batch of one is no batch.
export function groupBatches(issues: BatchIssue[], batch: Batch, solo: Set<number>, areas: Area[] = []): Planned[] {
  type Group = { kind: string; keys: Set<string>; members: BatchIssue[]; files: Set<string> };
  const groups: Group[] = [], placed = new Map<number, Group>();
  const batchable = new Set(issues.filter((i) => i.risk !== 'critical' && !solo.has(i.number)).map((i) => i.number));
  // A blocker names an issue of this repository as #12; any other is outside every batch.
  const blockersOf = (i: BatchIssue) => i.blockers.map((b) => (/^#\d+$/.test(b) ? Number(b.slice(1)) : null));
  let rest = issues.filter((i) => batchable.has(i.number) && blockersOf(i).every((n) => n !== null && batchable.has(n)));
  for (let progress = true; progress && rest.length;) {
    progress = false;
    for (const i of rest.filter((r) => blockersOf(r).every((n) => placed.has(n!)))) {
      const { kind, keys } = keysOf(i, areas), blockers = blockersOf(i) as number[];
      const fits = (g: Group) => g.kind === kind && keys.some((k) => g.keys.has(k)) && (kind === 'hand' || (g.members.length < batch.issues && new Set([...g.files, ...i.files]).size <= batch.softFiles)) && blockers.every((n) => placed.get(n) === g);
      const group = groups.find(fits) ?? (blockers.length || !keys.length ? undefined : { kind, keys: new Set<string>(), members: [], files: new Set<string>() });
      rest = rest.filter((r) => r !== i);
      progress = true;
      if (!group) continue;
      if (!groups.includes(group)) groups.push(group);
      group.members.push(i);
      for (const k of keys) group.keys.add(k);
      for (const f of i.files) group.files.add(f);
      placed.set(i.number, group);
    }
  }
  return groups.filter((g) => g.members.length > 1).map((g) => {
    const risk = RISKS[Math.max(...g.members.map((m) => rankOf(m.risk, RISKS)))] as Planned['risk'];
    return { issues: g.members.map((m) => m.number), risk, flow: batch.flow[risk], by: why(g), files: [...g.files].sort() };
  });
}
// Why a batch's issues belong together: the kind and the key they share.
const why = (g: { kind: string; keys: Set<string> }) => `${g.kind} ${[...g.keys].join(', ')}`;

// The size a batch's build runs at, from the Size each issue's body names (null for none): S where every issue names S, L where one names L, null
// (the class's own candidates) where one names none or another size, else M.
export const sizeOfAll = (sizes: (string | null)[]): string | null => (sizes.includes('L') ? 'L' : sizes.every((s) => s === 'S') ? 'S' : sizes.every((s) => s === 'S' || s === 'M') ? 'M' : null);
