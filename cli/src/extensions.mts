// The extensions a project asks for that are missing, not approved, off or at another commit, and what there is to do about the ones that ship with CedarLoom.
import type { ExtensionRequest } from '@cedarloom/config/config';
import { ID, sourceKey } from '@cedarloom/contracts/names';
import { directoryItems, githubRepo, type IndexItem, type Rating, ratingOf } from '@cedarloom/extensions/directory';
import { type Check } from './doctor.mts';
import { scriptIn } from './plugin.mts';
import { onPath, started } from './process.mts';
import { LIMITS, printable, same } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

const SAFE_SHELL_ARG = /^[A-Za-z0-9._:/@-]+$/;
const shellArg = (s: string) => (SAFE_SHELL_ARG.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);
const urlIdOf = (url: string) => {
  const raw = url.trim().replace(/\/+$/, '').replace(/\.git$/i, '').split(/[/:]/).pop()?.toLowerCase() ?? '';
  if (ID.test(raw)) return raw;
  const cleaned = raw.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return ID.test(cleaned) ? cleaned : 'extension';
};
type ExtRow = { id: string; source: string; commit: string; approved: boolean; builtIn?: true; replaces?: string; accounts: string[] };
/** The rows of the plugin in folder's ext list --json, or why they were not read. */
export async function listedExtensions(folder: string): Promise<{ rows: ExtRow[] } | { why: string }> {
  const { status, stdout, stderr } = await started(process.execPath, [scriptIn(folder, 'packages/extensions/src/ext.mts'), 'list', '--json'], LIMITS);
  if (status !== 0) return { why: stderr.split('\n')[0] || `ext list exited ${status}` };
  try { return { rows: (JSON.parse(stdout) as unknown[]).filter(isObject) as unknown as ExtRow[] }; } catch { return { why: 'ext list printed no JSON' }; }
}

// What to do about an extension that ships with CedarLoom: a copy installed before, which it takes the place of; a repository that asks for
// it while it is off; and cswap, off with its tool installed.
function builtInFinding({ id, approved, replaces }: ExtRow, requested: ExtensionRequest[]): Check[] {
  const on = `turn it on with cedarloom config set features.${id} true`;
  // Once the old copy is gone, a request by its URL asks for an extension from outside.
  const byUrl = replaces !== undefined && requested.some((req) => typeof req !== 'string' && sourceKey(req.source) === sourceKey(replaces)) ? `name it ${id} in this repository's extensions, then ` : '';
  const text = replaces !== undefined ? `takes the place of the copy installed from ${replaces} and keeps its settings; ${approved ? '' : `it is off, ${on}; `}${byUrl}delete the old copy with cedarloom ext remove ${id}`
    : approved ? null
      : requested.includes(id) ? `off, and this repository asks for it; ${on}`
        : id === 'cswap' && onPath('cswap') ? `off, and cswap is installed; ${on}, then cedarloom config set accounts.claude cswap/cswap, to see its accounts in the app and run workers on them` : null;
  return text === null ? [] : [{ id: `extension:${id}`, status: 'advice', text: printable(`Extension ${id}: ${text}`) }];
}

// Doctor and setup advice on the built-in extensions, and on the ones a project's cedarloom.json requests: reports each missing or unapproved
// extension with its Directory rating (or none when unlisted/unavailable), and each one installed at another commit. Never installs, updates, approves or turns on anything.
export async function extensionFindings(folder: string, requested: ExtensionRequest[]): Promise<Check[]> {
  const read = await listedExtensions(folder);
  if ('why' in read) return [{ id: 'extension', status: 'skipped', text: printable(`extensions not checked: ${read.why}`) }];
  const builtIn = read.rows.filter((row) => row.builtIn).flatMap((row) => builtInFinding(row, requested));
  // A request by the repository URL of a copy the built-in extension takes the place of asks for that extension.
  const outside = requested.filter((req) => typeof req !== 'string').filter(({ source }) => !read.rows.some(({ replaces }) => replaces !== undefined && sourceKey(replaces) === sourceKey(source)));
  if (!outside.length) return builtIn;
  let listed: IndexItem[] = [];
  try {
    listed = await directoryItems();
  } catch { /* a Directory not read leaves extensions with no rating */ }

  const checks = await Promise.all(outside.map(async ({ source, commit }): Promise<Check | null> => {
    const match = read.rows.find((e) => !e.builtIn && sourceKey(e.source) === sourceKey(source));
    // One installed copy serves every project, and two may ask for different commits: a note, with nothing to run.
    const other = match && match.commit !== commit ? `installed at ${match.commit}, and this repository asks for ${commit}` : null;
    if (match?.approved && other === null) return null;

    const reqId = match?.id ?? urlIdOf(source);
    const ghRepo = githubRepo(source) ?? null;

    const entry = listed.find((item) => item.kind === 'extension' && ghRepo !== null && item.owner && item.repo && same(`${item.owner}/${item.repo}`, ghRepo));
    let rating: Rating | null = null;
    if (entry) {
      try { rating = await ratingOf(entry); } catch { rating = null; }
    }
    const ratingText = rating ? `score ${rating.score}, ${rating.flags.length ? `flags ${rating.flags.join(', ')}` : 'no flags'}` : 'no rating';
    const text = !match ? `missing (${ratingText}); run cedarloom ext add ${shellArg(source)} --commit ${commit}`
      : [...(match.approved ? [] : [`not approved (${ratingText}); run cedarloom ext approve ${shellArg(reqId)}`]), ...(other === null ? [] : [other])].join('; ');
    return {
      id: `extension:${reqId}`,
      status: 'advice',
      text: printable(`Extension ${reqId}: ${text}`),
      directory: { source: ghRepo ?? source, installedCommit: match?.commit || null, rating },
    };
  }));
  return [...builtIn, ...checks.filter((c): c is Check => c !== null)];
}
