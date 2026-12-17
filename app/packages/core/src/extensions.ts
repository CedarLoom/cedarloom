import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { SettingSet } from './settings.ts';

// The id and the entry names of cedarloom-extension.json, as `cedarloom ext add` checks them.
export const ExtensionId = z.string().regex(/^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,62}[a-z0-9]$/);
const ExtensionName = z.string().regex(/^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/);
const ExtensionCommit = z.string().regex(/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/);
const HOST_LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?';
const DOMAIN = `${HOST_LABEL}(?:\\.${HOST_LABEL})*`;
const IPV6 = '\\[(?:(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|::1)\\]';
const PORT = '(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?';
const HOST_PORT = `(?:${DOMAIN}|${IPV6})${PORT}`;
const SSH_USER = '[A-Za-z0-9._][A-Za-z0-9._-]*';
const URL_PATH = '/[A-Za-z0-9._~/%+-]+';
const SCP_PATH = '[A-Za-z0-9._~/][A-Za-z0-9._~/@+-]*';
const EXTENSION_GIT_URL = new RegExp(
  `^(?:https://${HOST_PORT}${URL_PATH}|ssh://(?:${SSH_USER}@)?${HOST_PORT}${URL_PATH}|file://(?:localhost)?${URL_PATH}|${SSH_USER}@${DOMAIN}:${SCP_PATH})$`,
);

/** Whether a string is a git remote URL accepted by `cedarloom ext add` (`https://`, `ssh://`, `file://`, or `user@host:path`). */
export const isExtensionGitUrl = (raw: string): boolean => raw.length <= 2048 && EXTENSION_GIT_URL.test(raw);

const ExtensionGitUrl = z.string().max(2048).regex(EXTENSION_GIT_URL);

const ExtensionCatalogStatus = z.enum(['match', 'different-commit', 'unlisted']);

/** A view an extension declares: the command whose output the app draws, by its kind, which the list keeps as given. */
const ExtensionView = z.object({ name: ExtensionName, kind: z.string(), command: ExtensionName });

/**
 * An action an extension declares: a button in the view it names, which runs only after the owner confirms it; with a row,
 * the column that keys the rows of its table view, a button on each row; with an input, the JSON Schema of the value it asks.
 * An action for a built-in page slot names no view, and the app shows it in none.
 */
const ExtensionAction = z.object({
  name: ExtensionName,
  description: z.string(),
  view: ExtensionName.optional(),
  row: z.string().optional(),
  input: JsonValue.optional(),
});

/**
 * A setting an extension declares, with the JSON Schema its value must pass, whole, as `cedarloom ext set` checks it, and its
 * stored value, if any.
 */
const ExtensionSetting = z.object({
  name: ExtensionName,
  description: z.string(),
  schema: JsonValue,
  value: JsonValue.optional(),
});

/**
 * Each installed extension of `cedarloom ext list --json` with whether its pinned commit is approved, its views, its
 * actions and its settings.
 */
export const ExtensionList = z.array(
  z.object({
    id: ExtensionId,
    version: z.string(),
    source: z.string().optional(),
    commit: z.string().optional(),
    approved: z.boolean(),
    catalog: ExtensionCatalogStatus.optional(),
    views: z.array(ExtensionView),
    actions: z.array(ExtensionAction),
    settings: z.array(ExtensionSetting),
  }),
);
export type ExtensionList = z.infer<typeof ExtensionList>;

/** Each extension in the catalog of `cedarloom ext list --catalog --json`. */
export const ExtensionCatalog = z.array(
  z.object({
    id: ExtensionId,
    repository: z.string().min(1),
    commit: ExtensionCommit,
    description: z.string().optional(),
  }),
);
export type ExtensionCatalog = z.infer<typeof ExtensionCatalog>;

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

/** The path of an extension's action. */
export const ExtensionActionPath = z.strictObject({ id: ExtensionId, action: ExtensionName });
export type ExtensionActionPath = z.infer<typeof ExtensionActionPath>;

/**
 * The owner's confirmation an action carries, which the server runs none without, with the key of the row a row action acts
 * on and the value an action with an input takes; `ext run` checks both against the action.
 */
export const ExtensionActionRun = z.strictObject({
  confirm: z.literal(true),
  row: z.union([z.string(), z.number()]).optional(),
  input: JsonValue.optional(),
});
export type ExtensionActionRun = z.infer<typeof ExtensionActionRun>;

/** The path of an extension's setting. */
export const ExtensionSettingPath = z.strictObject({ id: ExtensionId, setting: ExtensionName });
export type ExtensionSettingPath = z.infer<typeof ExtensionSettingPath>;

/** A setting's new value, which `cedarloom ext set` checks against the setting's schema. */
export const ExtensionSettingSet = SettingSet.pick({ value: true });
export type ExtensionSettingSet = z.infer<typeof ExtensionSettingSet>;

/** The path of one installed extension. */
export const ExtensionPath = z.strictObject({ id: ExtensionId });
export type ExtensionPath = z.infer<typeof ExtensionPath>;

/** Confirmation carried by an extension install from the catalog, update or removal. */
export const ExtensionConfirm = z.strictObject({ confirm: z.literal(true) });
export type ExtensionConfirm = z.infer<typeof ExtensionConfirm>;

/** An install of a catalog extension: its id and the confirmation. */
export const ExtensionInstallApproved = z.strictObject({ id: ExtensionId, confirm: z.literal(true) });
export type ExtensionInstallApproved = z.infer<typeof ExtensionInstallApproved>;

/** An install from a git URL: the URL and the extension id typed before install. */
export const ExtensionInstallUrl = z.strictObject({ url: ExtensionGitUrl, id: ExtensionId });
export type ExtensionInstallUrl = z.infer<typeof ExtensionInstallUrl>;

/** Confirmation for approving an installed extension: true for a catalog match or the extension's id, optionally bound to the reviewed commit. */
export const ExtensionApprove = z.strictObject({
  confirm: z.union([z.literal(true), ExtensionId]),
  commit: ExtensionCommit.optional(),
});
export type ExtensionApprove = z.infer<typeof ExtensionApprove>;
