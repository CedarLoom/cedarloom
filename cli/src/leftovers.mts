// The disk CedarLoom's leftovers use, as the watcher's last daily cleanup measured it (disk.json, packages/watcher/src/disk-use.mts).
import { gib, printable } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

type Kept = { kind: string; what: string; why: string; bytes: number | null; person: boolean };
type Leftovers = { at: string; sizes: Record<string, number | null>; kept: Kept[] };
export const isLeftovers = (value: unknown): value is Leftovers => isObject(value) && typeof value['at'] === 'string' && isObject(value['sizes']) && Array.isArray(value['kept'])
  && value['kept'].every((k) => isObject(k) && [k['kind'], k['what'], k['why']].every((text) => typeof text === 'string') && (k['bytes'] === null || typeof k['bytes'] === 'number'));

// Above this much kept, or with a folder no later cleanup removes, doctor warns, which the app's attention list shows.
const MUCH = 10 * 2 ** 30;
const size = (bytes: number | null) => (bytes === null ? 'not read' : gib(bytes));

// One line: the total, then each kind with its size.
export const leftoverLine = ({ at, sizes }: Leftovers) => `leftovers: ${gib(Object.values(sizes).reduce<number>((sum, n) => sum + (n ?? 0), 0))} on ${at.slice(0, 16).replace('T', ' ')}Z: ${Object.entries(sizes).map(([kind, bytes]) => `${kind} ${size(bytes)}`).join(', ')}`;

// One line per kind and reason of what the cleanup kept, the largest first; reasons that differ in their numbers alone count as one.
export function keptLines({ kept }: Leftovers): string[] {
  const groups = new Map<string, Kept[]>();
  for (const k of kept) { const key = `${k.kind} ${k.why.replace(/\d+/g, '#')}`; groups.set(key, [...groups.get(key) ?? [], k]); }
  return [...groups.values()].map((group) => ({ group, bytes: group.reduce((sum, k) => sum + (k.bytes ?? 0), 0) })).sort((a, b) => b.bytes - a.bytes)
    .map(({ group: [first, ...more], bytes }) => `  kept ${gib(bytes)} in ${first?.kind}: ${printable(`${first?.what}: ${first?.why}`)}${more.length ? `, and ${more.length} more like it` : ''}`);
}

// What doctor says: the line, and once there is much or a folder needs a person, the command that solves it.
export function leftoverCheck(use: Leftovers): { warn: boolean; text: string } {
  const stuck = use.kept.filter((k) => k.person), kept = use.kept.reduce((sum, k) => sum + (k.bytes ?? 0), 0);
  const [first] = stuck;
  const steps = [
    ...(first ? [`${stuck.length} ${stuck.length === 1 ? 'folder needs' : 'folders need'} you, as ${printable(`${first.what}: ${first.why}`)}`] : []),
    ...(kept > MUCH ? [`the cleanup kept ${gib(kept)} of them`] : []),
    ...(first || kept > MUCH ? ['cedarloom clean --dry-run names each folder with its reason, cedarloom clean removes what may go now'] : []),
  ];
  return { warn: steps.length > 0, text: [leftoverLine(use), ...steps].join('; ') };
}
