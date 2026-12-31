// What the guard's judges of every forge share: the reading of a call's words and options, the owner's labels, which the guard and the
// issue script set once per process (ownerLabels), the escapes of a path and a text, and the quick actions of a GitLab text.
import { fold } from '@cedarloom/shared/fold';
import { ownerOnlyLabel, riskLabel, sessionRisks, type OwnerLabels } from './settings-guard.mts';
import { FILLED, held } from './guard-names.mts';

// The positional words of a gh call without its empty words, option values and options; its help flags; and its arguments
// without the first positional word, for gh and for glab, which reads options as gh does. Without values only the -R/--repo value is skipped. With values every --name without = and
// every two-letter -x takes the next word, as cobra finds the subcommand (stripFlags: an option it does not know as a bool takes
// a value). gh prints help and exits on -h or --help (cobra Command.execute, pflag ErrHelp). A help flag counts before -- and
// without --help=, and not after a word that may make it a value: an option, a word the shell fills in, or a word holding < or >.
export function positionals(args: string[], values: boolean) {
  const words: string[] = [];
  const help = new Set<string>();
  let options = true;
  let before = '';
  let first = -1;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--') options = false;
    if (options && (a === '-h' || a === '--help') && !/^[-@]|[$`{*?[<>]/.test(before)) help.add(a);
    if (options && a.startsWith('--help=')) help.add('--help=');
    before = a;
    if (values ? /^(-[^-=]|--[^=]+)$/.test(a) : a === '-R' || a === '--repo') before = args[++i] ?? '';
    else if (a && !a.startsWith('-')) {
      if (first < 0) first = i;
      words.push(a);
    }
  }
  return { words, help: help.has('--help=') ? new Set<string>() : help, rest: args.filter((_, k) => k !== first) };
}

// One request to GitHub's API: its method in upper case ('' for the client's default), its endpoint (a path, or a URL whose host
// is GitHub's), the key=value words of the fields it sends, whether it sends a body the guard cannot read as fields (input), whether
// its GraphQL query is unreadable, and the text its GraphQL query is read from (own), judged beside the whole tool command.
// query: an HTTP client's GraphQL query as it reads it, null for none; undefined for a CLI's request. labelsUnread: whether the labels it
// sends may be in a body the guard cannot read (a gh api --input or a labels field from a file); undefined where input says so.
export type ApiRequest = { method: string; endpoint: string; fields: string[]; input: boolean; unread: boolean; own: string; query?: string | null; labelsUnread?: boolean; bodyFiles?: string[] };

// Whether a gh or glab auth status flag, without its =value, shows the token: --show-token, or -t among short flags.
export const token = (flag: string) => flag === '--show-token' || (/^-[a-z]+$/.test(flag) && flag.includes('t'));

// The values a gh or glab call gives an option, by its short and long name: -x v, -x=v, -xv, --name v and --name=v, also after
// switches bundled before it (bools, the command's one-letter switches: -yx v, -yxv).
// A word after a value option that starts with - is read as that option's value and as an option too, and words after -- are read: another
// option of the call (-t) may take it as its value, which the guard does not know.
export function optionValues(args: string[], short: string, long: string, bools = ''): string[] {
  const out: string[] = [];
  const bundled = short ? new RegExp(`^-[${bools}]*${short}`) : null;
  const take = (i: number) => {
    const next = args[i + 1] ?? '';
    out.push(next);
    return next.startsWith('-') ? i : i + 1;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    const at = a.startsWith('--') ? null : bundled?.exec(a);
    if (a === `--${long}`) i = take(i);
    else if (a.startsWith(`--${long}=`)) out.push(a.slice(long.length + 3));
    else if (at) {
      if (at[0].length === a.length) i = take(i);
      else out.push(a.slice(at[0].length).replace(/^=/, ''));
    }
  }
  return out;
}

// The owner's labels (packages/config/src/config.mts hookSettings), as ownerLabels set them from the config the guard loaded; null while it loaded
// none, so every label a call names counts as one.
let owners: OwnerLabels | null = null;
export const ownerLabels = (names: OwnerLabels | null) => { owners = names; };
// Whether the guard read the owner's labels: else every label counts as one (ownerLabel).
export const ownersRead = () => owners !== null;
// Whether a label the shell fills in stands in a label value: it may be any label.
export const filledLabel = (value: string) => /[$`]/.test(value);
// Whether a name in label values (each a comma-separated list) is one of which: one the shell fills in counts, and every name does while no config was loaded.
const labelIn = (values: string[], which: (names: OwnerLabels, label: string) => boolean) => values.some((v) => fold(v).split(',').some((name) => {
  const n = name.trim();
  return filledLabel(n) || (owners === null ? n.replaceAll(FILLED, '').trim() !== '' : which(owners, n));
}));
// Whether label values name a label a session may not set at any level of autonomy.
export const ownerLabel = (values: string[]) => labelIn(values.map((v) => v.replaceAll(FILLED, '')), ownerOnlyLabel);
// Whether label values name the ready label, which a session adds only where autonomy.actions.ready passes it.
export const readyLabel = (values: string[]) => labelIn(values, ({ ready }, label) => ready.includes(label));
// The risk labels a session may add that words name, each as a value of its own or in a list or a field.
export const risksNamed = (words: string[]) => {
  const names = new Set(words.flatMap((w) => fold(w).split(/[;,="'[\]]/).map((name) => name.trim())));
  return owners === null ? [] : sessionRisks(owners).filter((label) => names.has(label));
};
// Whether label values name a risk label, which a session may not remove, or a name the shell fills in ($, a backtick or FILLED).
export const riskLabelIn = (values: string[]) => values.some((v) => fold(v).split(',').some((name) => {
  const n = name.trim();
  return /[$`]/.test(n) || n.includes(FILLED) || (owners === null ? n !== '' : riskLabel(owners, n));
}));
// Whether a text holds an owner's label name anywhere, ignoring case: also a risk label a session may not add; any text does
// while no config was loaded.
export const holdsOwnerLabel = (text: string) => {
  if (owners === null) return true;
  const lower = fold(text);
  const risks = sessionRisks(owners);
  return [...owners.removalOk, ...owners.planAccepted, ...owners.uncapped, ...owners.hooksOk, ...[...owners.model, ...owners.effort, ...owners.vendor].map((p) => `${p}:`)].some((name) => lower.includes(name)) ||
    owners.risk.some((p) => lower.split(`${p}:`).slice(1).some((after) => !risks.some((label) => `${p}:${after}`.startsWith(label))));
};

// A path part with its percent escapes decoded; a malformed escape stays as written.
export const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

// A GraphQL or JSON text with its string escapes \uXXXX and \/ decoded, as GitLab reads the strings, until none is left, so an escaped
// escape is read too.
export function unescape(text: string) {
  for (let last = ''; last !== text; ) {
    last = text;
    text = text
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\u\{([0-9a-fA-F]+)\}/g, (all, hex: string) => {
        const code = parseInt(hex, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      })
      .replace(/\\\//g, '/');
  }
  return text;
}

// A quick action: a line of a text that starts with /<name>, matched without case, its arguments the rest of the line. A line also ends
// at \n or \r written in the text, and in GraphQL or JSON source (QUOTED) a string's opening quote starts one. GitLab skips quick
// actions in code blocks and quotes; this reading does not, so it refuses more.
const QUICK = /(?:^|\n|\r|\\n|\\r)[ \t]*\/([A-Za-z_]+)([^\n\r]*)/g;
const QUOTED = /(?:^|\n|\r|\\n|\\r|")[ \t]*\/([A-Za-z_]+)([^\n\r"\\]*)/g;
const QUICK_MERGE = new Set(['merge', 'approve', 'unapprove']);
const QUICK_RELEASE = new Set(['tag']);
const QUICK_DISPATCH = new Set(['run_pipeline']);
// /status sets a work item status; one in the Canceled category, such as Won't do or Duplicate, closes it.
// /type converts a work item, as workItemConvert does.
const QUICK_REMOVAL = new Set(['duplicate', 'move', 'promote', 'promote_to', 'promote_to_incident', 'status', 'type']);
const QUICK_LABEL = new Set(['label', 'labels', 'relabel', 'board_move']);
const QUICK_UNLABEL = new Set(['unlabel', 'remove_label']);
// The label names of /label arguments: each ~"two words" and ~name anywhere in them, as GitLab finds label references, and each word
// or quoted name between spaces, commas and parentheses.
const QUICK_NAMES = /"([^"]*)"|([^\s,()~"]+)/g;

// The rule of the quick actions in a text, or null: a merge or approval (also /submit_review approve); a pipeline run or a tag;
// unless allow (autonomy.actions.removals), a duplicate, move, promotion or status; a label set that names an owner's label (ownerLabel), a label by
// number, labels the guard cannot read, or labels copied from another issue (/copy_metadata); a risk label or every label taken off
// (/unlabel), and labels replaced (/relabel, /board_move, which drops the other lists' labels). quoted: the text is GraphQL or JSON
// source, where a name sits between escaped quotes, so any label set or removal is refused.
export function quickCategory(text: string, allow: boolean, quoted = false) {
  for (const [, raw = '', args = ''] of text.matchAll(quoted ? QUOTED : QUICK)) {
    const name = raw.toLowerCase();
    if ((QUICK_MERGE.has(name) || (name === 'submit_review' && /\bapprove\b/i.test(args))) && held('gitlab-merge')) return 'gitlab-merge';
    if (QUICK_RELEASE.has(name) && held('gitlab-release')) return 'gitlab-release';
    if (QUICK_DISPATCH.has(name) && held('gitlab-dispatch')) return 'gitlab-dispatch';
    if (!allow && QUICK_REMOVAL.has(name) && held('gitlab-removal')) return 'gitlab-removal';
    if (name === 'copy_metadata' && held('gitlab-owner-label')) return 'gitlab-owner-label';
    const unlabel = QUICK_UNLABEL.has(name);
    if ((!QUICK_LABEL.has(name) && !unlabel) || !held('gitlab-owner-label')) continue;
    if (quoted || filled(args) || name === 'relabel' || name === 'board_move') return 'gitlab-owner-label';
    const names = [...args.matchAll(QUICK_NAMES)].map(([, quoted, bare]) => quoted ?? bare ?? '');
    if (names.some((n) => /^\d+$/.test(n)) || (unlabel ? !names.length || riskLabelIn(names) : ownerLabel(names))) return 'gitlab-owner-label';
  }
  return null;
}

// Whether a value may be one the shell fills in: the shell reader keeps a word as written, where a substitution or variable shows as
// $ or a backtick, as does a literal $ in single quotes, which reads as filled too.
export const filled = (value: string) => /[$`]/.test(value) || value.includes(FILLED);
