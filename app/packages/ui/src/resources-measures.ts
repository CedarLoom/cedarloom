import type { components } from './openapi.d.ts';

type Resources = components['schemas']['Resources'];
type Component = Resources['components'][number];

/** A part of the machine's memory bar. */
export type Part = 'sandbox' | 'workers' | 'cedarloom' | 'others' | 'free';

// The components in the order the table lists them.
const ORDER = ['sandbox', 'workers', 'app', 'other', 'watcher'] as const;

/** The components in the table's order, each with its share of CedarLoom's memory, from 0 to 1. */
export const byComponent = ({ total, components }: Resources): { component: Component; share: number }[] =>
  ORDER.flatMap((id) => components.filter((component) => component.id === id)).map((component) => ({
    component,
    share: total.rssBytes === 0 ? 0 : component.rssBytes / total.rssBytes,
  }));

/**
 * The machine's memory as the bar's parts, each with its bytes and its width in percent: the sandbox runtime, the workers,
 * the rest of CedarLoom, the other apps and the free memory. A part above zero is at least `least` percent wide, its room
 * taken from the widest part, so the widths add up to 100.
 */
export const memoryBar = (
  { machine, total, components }: Resources,
  least = 1,
): { part: Part; bytes: number; width: number }[] => {
  const used = (id: Component['id']): number => components.find((component) => component.id === id)?.rssBytes ?? 0;
  const parts: [Part, number][] = [
    ['sandbox', used('sandbox')],
    ['workers', used('workers')],
    ['cedarloom', Math.max(0, total.rssBytes - used('sandbox') - used('workers'))],
    ['others', Math.max(0, machine.usedBytes - total.rssBytes)],
    ['free', Math.max(0, machine.totalBytes - machine.usedBytes)],
  ];
  const sum = parts.reduce((all, [, bytes]) => all + bytes, 0);
  const widths = parts.map(([, bytes]) => (bytes === 0 ? 0 : Math.max(least, (bytes / sum) * 100)));
  const widest = widths.indexOf(Math.max(...widths));
  widths[widest] = (widths[widest] ?? 0) - (widths.reduce((all, width) => all + width, 0) - 100);
  return parts.map(([part, bytes], index) => ({ part, bytes, width: widths[index] ?? 0 }));
};
