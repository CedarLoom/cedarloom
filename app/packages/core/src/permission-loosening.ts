import { z } from 'zod';
import { canonicalJson, JsonValue } from './canonical-json.ts';

/** A change to an agent home that widens what its agent may do, so the run that makes it is confirmed a second time. */
export const Loosening = z.strictObject({
  /** The home-relative file. */
  path: z.string(),
  /** The setting as a dotted key; empty for the whole file. */
  key: z.string(),
  /** The rule added to an allow list or removed from a deny or ask list; null for any other change. */
  rule: z.string().nullable(),
});
export type Loosening = z.infer<typeof Loosening>;

type Found = Omit<Loosening, 'path'>;
type Members = Record<string, JsonValue>;

// The settings files Claude Code reads in a home, the project ones included for a bot that works in its home.
export const SETTINGS_FILES: ReadonlySet<string> = new Set([
  'settings.json',
  'settings.local.json',
  '.claude/settings.json',
  '.claude/settings.local.json',
]);
// The only settings keys whose change never loosens: each one picks a model, the replies' wording or the display, and
// runs, loads or permits nothing (https://code.claude.com/docs/en/settings-reference). Any other key loosens.
const INERT_KEYS = new Set([
  '$schema', // the editor's JSON schema link; Claude Code does not act on it
  'model', // the session's model (#model)
  'effortLevel', // the default effort level (#effortlevel)
  'language', // the language Claude replies in (#language)
  'outputStyle', // the output style by name, whose files are inert paths below (#outputstyle)
  'theme', // the color theme (#theme)
  'editorMode', // the prompt's key binding mode (#editormode)
  'viewMode', // the transcript view (#viewmode)
  'prefersReducedMotion', // interface animations (#prefersreducedmotion)
  'spinnerTipsEnabled', // the spinner's tips (#spinnertipsenabled)
  'spinnerVerbs', // the spinner's verbs (#spinnerverbs)
  'showTurnDuration', // the turn duration message (#showturnduration)
]);
// The only other files whose change never loosens unless they are exposed, by folded home-relative path: text Claude
// Code reads as instructions or display data, as https://code.claude.com/docs/en/claude-directory describes them.
const INERT_PATHS = [
  /^(?:\.claude\/)?claude\.md$/, // memory: instructions
  /^(?:\.claude\/)?rules\/.+\.md$/, // instructions, with only `paths` in their frontmatter
  /^(?:\.claude\/)?output-styles\/.+\.md$/, // instruction sets
  /^(?:\.claude\/)?agent-memory\/.+\.md$/, // a subagent's memory, loaded into its prompt
  /^themes\/[^/]+\.json$/, // color themes
];
// CedarLoom's snapshot copies, which Claude Code never reads and restore checks again as it writes them back.
const SNAPSHOT_COPIES = /^\.cedarloom\/snapshots\//;

const isMembers = (value: JsonValue | undefined): value is Members =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The text's object; no file reads as an empty one, and any other text as undefined.
const membersOf = (text: string | null): Members | undefined => {
  if (text === null) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = JsonValue.safeParse(value);
  return parsed.success && isMembers(parsed.data) ? parsed.data : undefined;
};

const same = (a: JsonValue | undefined, b: JsonValue | undefined): boolean =>
  a === undefined || b === undefined ? a === b : canonicalJson(a) === canonicalJson(b);

const rulesOf = (value: JsonValue | undefined): string[] | undefined => {
  if (value === undefined) return [];
  return Array.isArray(value) && value.every((rule) => typeof rule === 'string') ? value : undefined;
};

// An allow list may lose rules and a deny or ask list gain them; any other change of a list loosens.
const listLoosening = (
  key: string,
  before: JsonValue | undefined,
  after: JsonValue | undefined,
  allows: boolean,
): Found[] => {
  const [was, is] = [rulesOf(before), rulesOf(after)];
  if (was === undefined || is === undefined) return same(before, after) ? [] : [{ key, rule: null }];
  const [from, to] = allows ? [was, is] : [is, was];
  return to.filter((rule) => !from.includes(rule)).map((rule) => ({ key, rule }));
};

// Own members only, so a name such as `constructor` never reads what an object inherits.
const own = (members: Members, name: string): JsonValue | undefined =>
  Object.hasOwn(members, name) ? members[name] : undefined;

// How each member of an object setting loosens, by `each`; a side that is no object loosens as a whole where they differ.
const membersLoosening = (
  key: string,
  before: JsonValue | undefined,
  after: JsonValue | undefined,
  each: (key: string, was: JsonValue | undefined, is: JsonValue | undefined) => Found[],
): Found[] => {
  const [was, is] = [before ?? {}, after ?? {}];
  if (!isMembers(was) || !isMembers(is)) return same(before, after) ? [] : [{ key, rule: null }];
  const names = [...new Set([...Object.keys(was), ...Object.keys(is)])].toSorted();
  return names.flatMap((name) => each(`${key}.${name}`, own(was, name), own(is, name)));
};

const changed = (key: string, was: JsonValue | undefined, is: JsonValue | undefined): Found[] =>
  same(was, is) ? [] : [{ key, rule: null }];

const permissionLoosening = (key: string, was: JsonValue | undefined, is: JsonValue | undefined): Found[] => {
  if (key === 'permissions.allow') return listLoosening(key, was, is, true);
  if (key === 'permissions.deny' || key === 'permissions.ask') return listLoosening(key, was, is, false);
  return changed(key, was, is);
};

const keyLoosening = (key: string, was: Members, is: Members): Found[] => {
  if (INERT_KEYS.has(key)) return [];
  if (key === 'permissions') return membersLoosening(key, own(was, key), own(is, key), permissionLoosening);
  if (key === 'env') return membersLoosening(key, own(was, key), own(is, key), changed);
  return changed(key, own(was, key), own(is, key));
};

const settingsLoosening = (before: string | null, after: string | null): Found[] => {
  const [was, is] = [membersOf(before), membersOf(after)];
  if (was === undefined || is === undefined) return [{ key: '', rule: null }];
  const keys = [...new Set([...Object.keys(was), ...Object.keys(is)])].toSorted();
  return keys.flatMap((key) => keyLoosening(key, was, is));
};

/**
 * How changing one home-relative file from `before` to `after` (null: no file) loosens the home's permissions. In
 * `settings.json`, `settings.local.json` and both in `.claude/`: an added `permissions.allow` rule, a removed
 * `permissions.deny` or `permissions.ask` rule, any other change under `permissions` (such as `defaultMode`), any
 * change of a variable in `env` or of any other key outside INERT_KEYS, and a text on either side that is not a JSON
 * object. Any other file outside INERT_PATHS and the snapshot copies, and one inside INERT_PATHS that is `exposed` (a
 * command may run or read it): any change, its creation and removal included. `path` is compared as given: the caller
 * folds it where the disk ignores case.
 */
export const loosening = (path: string, before: string | null, after: string | null, exposed = false): Loosening[] => {
  if (before === after || SNAPSHOT_COPIES.test(path)) return [];
  if (SETTINGS_FILES.has(path)) return settingsLoosening(before, after).map(({ key, rule }) => ({ path, key, rule }));
  return !exposed && INERT_PATHS.some((inert) => inert.test(path)) ? [] : [{ path, key: '', rule: null }];
};

/**
 * Whether a settings text may run or read a file of the home, such as through `hooks`, `statusLine` or `apiKeyHelper`:
 * it has a key outside INERT_KEYS and `permissions`, or it is no JSON object Claude Code could read as one.
 */
export const exposesFiles = (text: string): boolean => {
  const members = membersOf(text);
  return members === undefined || Object.keys(members).some((key) => !INERT_KEYS.has(key) && key !== 'permissions');
};
