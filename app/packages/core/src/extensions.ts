import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { SettingSet } from './settings.ts';
import { Refusal } from './finding.ts';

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

/** The built-in page slots an extension's views, actions and settings mount into instead of its own tab. */
const EXTENSION_SLOTS = [
  'accounts.header',
  'accounts.section',
  'accounts.row',
  'home.widgets',
  'projects.toolbar',
  'task.detail',
  'settings.section',
] as const;
const ExtensionSlot = z.enum(EXTENSION_SLOTS);
export type ExtensionSlot = z.infer<typeof ExtensionSlot>;

/** When a slot action shows: each key's value, or one of its values, must equal the page's or row's field of that key. */
const ExtensionWhen = z.record(z.string(), z.union([z.string(), z.array(z.string())]));

/**
 * A view an extension declares: the command whose output the app draws, by its kind, which the list keeps as given, on the
 * extension's own tab or in the built-in page slot it names.
 */
const ExtensionView = z.object({
  name: ExtensionName,
  kind: z.string(),
  command: ExtensionName,
  slot: ExtensionSlot.optional(),
});

/**
 * What an `accounts.row` action does, which places it in the row: use is the row's button, turn-on and turn-off its switch,
 * set-limit and reset-limit its limits in Settings, sign-in and remove (and an action without a role) its menu.
 */
export const AccountRole = z.enum(['use', 'turn-on', 'turn-off', 'set-limit', 'reset-limit', 'sign-in', 'remove']);
export type AccountRole = z.infer<typeof AccountRole>;

/**
 * An action an extension declares: a button in the view it names, which runs only after the owner confirms it, or at once where
 * it is granted (`cedarloom ext grant`, for the approved commit); with a row,
 * the column that keys the rows of its table view, a button on each row; with an input, the JSON Schema of the value it asks;
 * with a timeout, a long-running action that runs as a run the page follows, for up to that many seconds, and with a reply, the
 * JSON Schema of each reply it takes while it runs.
 * An action for a built-in page slot names the slot instead of a view, and where it has a when, shows only where it matches;
 * on an account row, its role places it.
 */
const ExtensionAction = z.object({
  name: ExtensionName,
  description: z.string(),
  view: ExtensionName.optional(),
  slot: ExtensionSlot.optional(),
  when: ExtensionWhen.optional(),
  row: z.string().optional(),
  role: AccountRole.optional(),
  input: JsonValue.optional(),
  timeout: z.number().int().optional(),
  reply: JsonValue.optional(),
  granted: z.boolean().optional(),
});

/**
 * A setting an extension declares, with the JSON Schema its value must pass, whole, as `cedarloom ext set` checks it, its
 * stored value, if any, and the built-in page slot it shows in instead of Settings.
 */
const ExtensionSetting = z.object({
  name: ExtensionName,
  description: z.string(),
  schema: JsonValue,
  slot: ExtensionSlot.optional(),
  value: JsonValue.optional(),
});

/** A color theme an extension declares: its color for each color token it changes, over those of Light or Dark. */
const ExtensionTheme = z.object({
  name: ExtensionName,
  title: z.string(),
  scheme: z.enum(['light', 'dark']),
  colors: z.record(z.string(), z.string()),
});

/**
 * Each extension of `cedarloom ext list --json` with its views, its actions, its settings and its themes, and whether it runs: one that
 * ships with CedarLoom (`builtIn`) while its feature switch is on, any other once its pinned commit is approved. `update` is
 * a fetched version that waits for its approval while the approved one stays in use, `replaces` the source of an installed
 * copy whose place a built-in one takes.
 */
export const ExtensionList = z.array(
  z.object({
    id: ExtensionId,
    version: z.string(),
    source: z.string().optional(),
    commit: z.string().optional(),
    approved: z.boolean(),
    builtIn: z.literal(true).optional(),
    update: z.object({ version: z.string(), commit: z.string() }).optional(),
    replaces: z.string().optional(),
    views: z.array(ExtensionView),
    actions: z.array(ExtensionAction),
    settings: z.array(ExtensionSetting),
    themes: z.array(ExtensionTheme),
  }),
);
export type ExtensionList = z.infer<typeof ExtensionList>;
type Listed = ExtensionList[number];

/** The fields a `when` names: of one account row on the Accounts page, or of the page shown elsewhere. */
export type SlotContext = Partial<Record<'provider' | 'agent' | 'vendor' | 'repo' | 'risk' | 'status', string>>;

/**
 * Whether `when` matches `context`: each key's value, or one of its values, equals the context's field, `repo` ignoring
 * case; a field the context lacks matches nothing.
 */
const whenMatches = (when: Readonly<Record<string, string | readonly string[]>>, context: SlotContext): boolean =>
  Object.entries(when).every(([key, value]) => {
    const field = (context as Record<string, string | undefined>)[key];
    if (field === undefined) return false;
    const same =
      key === 'repo' ? (one: string) => one.toLowerCase() === field.toLowerCase() : (one: string) => one === field;
    return (typeof value === 'string' ? [value] : value).some(same);
  });

type Themed = { id: string; approved: boolean; themes: readonly z.infer<typeof ExtensionTheme>[] };

/** The themes of the approved extensions, each by the id a browser keeps of its pick, `<extension>/<theme>`. */
export const extensionThemes = (extensions: readonly Themed[]) =>
  extensions
    .filter(({ approved }) => approved)
    .flatMap(({ id, themes }) => themes.map((theme) => ({ ...theme, id: `${id}/${theme.name}`, extension: id })));

/**
 * The theme a browser shows for the one it kept of `scheme`: a theme of an extension that is gone, off or of the other
 * scheme by now shows as the scheme, Light or Dark.
 */
export const themeShown = (
  kept: string,
  themes: ReturnType<typeof extensionThemes>,
  scheme: 'light' | 'dark',
): string =>
  kept.includes('/') && !themes.some((theme) => theme.id === kept && theme.scheme === scheme) ? scheme : kept;

type Placed = { slot?: ExtensionSlot | undefined };
// An extension as the list gives it, or as a client reads that list.
type Contributor = {
  id: string;
  approved: boolean;
  views: readonly Placed[];
  actions: readonly (Placed & { when?: Readonly<Record<string, string | readonly string[]>> | undefined })[];
  settings: readonly Placed[];
};

/** An approved extension's views, actions and settings in one slot. */
export type Slotted<E extends Contributor = Listed> = {
  id: string;
  views: E['views'][number][];
  actions: E['actions'][number][];
  settings: E['settings'][number][];
};

/**
 * What the approved extensions mount into `slot`: each one's views, settings and actions there, an action with a `when`
 * only where it matches one of `contexts`; an extension with nothing there is left out.
 */
export const slotted = <E extends Contributor>(
  extensions: readonly E[],
  slot: ExtensionSlot,
  contexts: readonly SlotContext[],
): Slotted<E>[] =>
  extensions
    .filter(({ approved }) => approved)
    .map(({ id, views, actions, settings }) => ({
      id,
      views: views.filter((view) => view.slot === slot),
      actions: actions.filter(
        ({ slot: at, when }) =>
          at === slot && (when === undefined || contexts.some((context) => whenMatches(when, context))),
      ),
      settings: settings.filter((setting) => setting.slot === slot),
    }))
    .filter(({ views, actions, settings }) => views.length + actions.length + settings.length > 0);

/** What `cedarloom ext add --json` prints of the extension it installed: the commit an approval names. */
export const ExtensionAdded = z.object({ commit: ExtensionCommit });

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
  // A card per item: its figures, its items, linked where they name a URL, and its buttons, each opening a link, copying a
  // value or running an action of the view by its name. Links are https only: the app opens nothing else from an extension.
  cards: z.strictObject({
    cards: z.array(
      z.strictObject({
        title: z.string(),
        detail: z.string().optional(),
        stats: z.array(z.strictObject({ label: z.string(), value: z.union([z.string(), z.number()]) })).optional(),
        items: z
          .array(
            z.strictObject({
              label: z.string(),
              detail: z.string().optional(),
              url: z.url({ protocol: /^https$/ }).optional(),
            }),
          )
          .optional(),
        buttons: z
          .array(
            z.union([
              z.strictObject({ label: z.string(), url: z.url({ protocol: /^https$/ }) }),
              z.strictObject({ label: z.string(), copy: z.string() }),
              z.strictObject({ label: z.string(), action: ExtensionName }),
            ]),
          )
          .optional(),
      }),
    ),
  }),
} as const;

/** A view's data, checked against its kind. */
export const ExtensionViewData = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('table'), data: VIEW_DATA.table }),
  z.strictObject({ kind: z.literal('list'), data: VIEW_DATA.list }),
  z.strictObject({ kind: z.literal('stat'), data: VIEW_DATA.stat }),
  z.strictObject({ kind: z.literal('chart'), data: VIEW_DATA.chart }),
  z.strictObject({ kind: z.literal('cards'), data: VIEW_DATA.cards }),
]);
export type ExtensionViewData = z.infer<typeof ExtensionViewData>;

/** The path of an extension's view. */
export const ExtensionViewPath = z.strictObject({ id: ExtensionId, view: ExtensionName });
export type ExtensionViewPath = z.infer<typeof ExtensionViewPath>;

/** The path of an extension's action. */
export const ExtensionActionPath = z.strictObject({ id: ExtensionId, action: ExtensionName });
export type ExtensionActionPath = z.infer<typeof ExtensionActionPath>;

/**
 * The owner's confirmation an action carries, which the server runs none without unless the action is granted, with whether
 * to grant it (`remember`, only with the confirmation), the key of the row a row action acts on and the value an action with
 * an input takes; `ext run` checks both against the action.
 */
export const ExtensionActionRun = z.strictObject({
  confirm: z.literal(true).optional(),
  remember: z.literal(true).optional(),
  row: z.union([z.string(), z.number()]).optional(),
  input: JsonValue.optional(),
});
export type ExtensionActionRun = z.infer<typeof ExtensionActionRun>;

/**
 * A line a long-running action printed while it runs: progress to show, with the address `cedarloom try` answers at, or a
 * question its next reply answers. The question of `cedarloom try` names the pull request, its commit, which is the reply
 * that confirms it, and the commands it runs.
 */
export const ExtensionRunLine = z.union([
  z.strictObject({ progress: z.string(), url: z.string().optional() }),
  z.strictObject({ ask: z.string() }),
  z.strictObject({
    ask: z.string(),
    target: z.string(),
    title: z.string(),
    author: z.string(),
    commit: z.string(),
    commands: z.array(z.array(z.string())),
  }),
]);

/**
 * A run of a long-running action, a sign-in or a tried pull request as the page follows it: its lines so far, whether it waits for a reply, and once it ended
 * its output as JSON text or why it failed.
 */
export const ExtensionRunState = z.strictObject({
  run: z.string(),
  lines: z.array(ExtensionRunLine),
  asking: z.boolean(),
  ended: z.boolean(),
  output: z.string().optional(),
  refusal: Refusal.optional(),
});
export type ExtensionRunState = z.infer<typeof ExtensionRunState>;

/** The path of a run of a long-running action. */
export const ExtensionRunPath = z.strictObject({ run: z.uuid() });
export type ExtensionRunPath = z.infer<typeof ExtensionRunPath>;

/**
 * A reply to a run's question: the value, which `ext run` checks against the action's reply schema before the action
 * reads it, and the index in the run's lines of the question it answers, so a reply to an older question is refused.
 */
export const ExtensionRunReply = z.strictObject({ value: JsonValue, ask: z.int().nonnegative() });
export type ExtensionRunReply = z.infer<typeof ExtensionRunReply>;

/** The path of an extension's setting. */
export const ExtensionSettingPath = z.strictObject({ id: ExtensionId, setting: ExtensionName });
export type ExtensionSettingPath = z.infer<typeof ExtensionSettingPath>;

/** A setting's new value, which `cedarloom ext set` checks against the setting's schema. */
export const ExtensionSettingSet = SettingSet.pick({ value: true });
export type ExtensionSettingSet = z.infer<typeof ExtensionSettingSet>;

/** The path of one installed extension. */
export const ExtensionPath = z.strictObject({ id: ExtensionId });
export type ExtensionPath = z.infer<typeof ExtensionPath>;

/** The path of what an approval of an extension at a commit shows. */
export const ExtensionReviewPath = z.strictObject({ id: ExtensionId, commit: ExtensionCommit });
export type ExtensionReviewPath = z.infer<typeof ExtensionReviewPath>;

/** Confirmation carried by an extension update or removal. */
export const ExtensionConfirm = z.strictObject({ confirm: z.literal(true) });
export type ExtensionConfirm = z.infer<typeof ExtensionConfirm>;

/** An install from a git URL: the URL and the extension id typed before install. */
export const ExtensionInstallUrl = z.strictObject({ url: ExtensionGitUrl, id: ExtensionId });
export type ExtensionInstallUrl = z.infer<typeof ExtensionInstallUrl>;

/** Confirmation for approving an installed extension: its id and the reviewed commit. */
export const ExtensionApprove = z.strictObject({ confirm: ExtensionId, commit: ExtensionCommit });
export type ExtensionApprove = z.infer<typeof ExtensionApprove>;
