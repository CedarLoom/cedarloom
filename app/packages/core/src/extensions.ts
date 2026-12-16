import { z } from 'zod';

// The id and the entry names of cedarloom-extension.json, as `cedarloom ext add` checks them.
const ExtensionId = z.string().regex(/^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,62}[a-z0-9]$/);
const ExtensionName = z.string().regex(/^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/);

/** A view an extension declares: the command whose output the app draws, by its kind, which the list keeps as given. */
const ExtensionView = z.object({ name: ExtensionName, kind: z.string(), command: ExtensionName });

/** Each installed extension of `cedarloom ext list --json` with whether its pinned commit is approved, and its views. */
export const ExtensionList = z.array(
  z.object({ id: ExtensionId, version: z.string(), approved: z.boolean(), views: z.array(ExtensionView) }),
);
export type ExtensionList = z.infer<typeof ExtensionList>;

const Cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** The data each view kind takes; anything else an extension prints is refused before it reaches a view. */
export const VIEW_DATA = {
  table: z
    .strictObject({ columns: z.array(z.string()).min(1), rows: z.array(z.array(Cell)) })
    .refine(({ columns, rows }) => rows.every((row) => row.length === columns.length), { path: ['rows'] }),
  list: z.strictObject({ items: z.array(z.strictObject({ label: z.string(), detail: z.string().optional() })) }),
  stat: z.strictObject({
    stats: z
      .array(
        z.strictObject({
          label: z.string(),
          value: z.union([z.string(), z.number()]),
          detail: z.string().optional(),
        }),
      )
      .min(1),
  }),
  // A line per series over the labels, from a 0 baseline; null where a label has no value.
  chart: z
    .strictObject({
      labels: z.array(z.string()).min(1),
      series: z
        .array(z.strictObject({ name: z.string(), values: z.array(z.number().nonnegative().nullable()) }))
        .min(1),
    })
    .refine(({ labels, series }) => series.every(({ values }) => values.length === labels.length), {
      path: ['series'],
    }),
} as const;

/** A view's data, checked against its kind. */
export const ExtensionViewData = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('table'), data: VIEW_DATA.table }),
  z.strictObject({ kind: z.literal('list'), data: VIEW_DATA.list }),
  z.strictObject({ kind: z.literal('stat'), data: VIEW_DATA.stat }),
  z.strictObject({ kind: z.literal('chart'), data: VIEW_DATA.chart }),
]);
export type ExtensionViewData = z.infer<typeof ExtensionViewData>;

/** The path of an extension's view. */
export const ExtensionViewPath = z.strictObject({ id: ExtensionId, view: ExtensionName });
export type ExtensionViewPath = z.infer<typeof ExtensionViewPath>;
