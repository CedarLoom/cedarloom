// The extensions a project asks for that are missing or not approved.
import { directoryFile, directoryIndex, githubRepo, type IndexItem, type Rating, ratingOf } from './directory.mts';
import { type Check } from './doctor.mts';
import { scriptIn } from './plugin.mts';
import { started } from './process.mts';
import { isObject, LIMITS, printable, same } from './values.mts';

const EXT_ID = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
const SAFE_SHELL_ARG = /^[A-Za-z0-9._:/@-]+$/;
const shellArg = (s: string) => (SAFE_SHELL_ARG.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);
const normGitUrl = (u: string) => {
  const trimmed = u.trim().replace(/\/+$/, '').replace(/\.git$/, '');
  const gh = githubRepo(trimmed);
  if (gh) return `github:${gh.toLowerCase()}`;
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/]*)(.*)$/.exec(trimmed);
  if (scheme) return `${scheme[1]!.toLowerCase()}${scheme[2]!.toLowerCase()}${scheme[3]!}`;
  const scp = /^([^/:@]+@[^/:]+):(.*)$/.exec(trimmed);
  if (scp) return `${scp[1]!.toLowerCase()}:${scp[2]!}`;
  return trimmed;
};
const urlIdOf = (url: string) => {
  const raw = url.trim().replace(/\/+$/, '').replace(/\.git$/i, '').split(/[/:]/).pop()?.toLowerCase() ?? '';
  if (EXT_ID.test(raw)) return raw;
  const cleaned = raw.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return EXT_ID.test(cleaned) ? cleaned : 'extension';
};
// Doctor and setup advice for extensions requested by a project's cedarloom.json: reports each missing or unapproved extension
// with its Directory rating from doctor's cache (or none when unlisted/unavailable). Never installs or approves anything.
export async function extensionFindings(folder: string, requested: string[]): Promise<Check[]> {
  if (!requested.length) return [];
  const extScript = scriptIn(folder, 'packages/extensions/src/ext.mts');
  const [listRes, catRes] = await Promise.all([
    started(process.execPath, [extScript, 'list', '--json'], LIMITS),
    started(process.execPath, [extScript, 'list', '--catalog', '--json'], LIMITS),
  ]);
  if (listRes.status !== 0) {
    return [{ id: 'extension', status: 'skipped', text: printable(`requested extensions not checked: ${listRes.stderr.split('\n')[0] || `ext list exited ${listRes.status}`}`) }];
  }
  type ExtRow = { id: string; source: string; commit: string; approved: boolean };
  type CatRow = { id: string; repository: string; commit: string };
  let installedExts: ExtRow[] = [];
  let catalogExts: CatRow[] = [];
  try { installedExts = (JSON.parse(listRes.stdout) as unknown[]).filter(isObject) as unknown as ExtRow[]; } catch { /* empty */ }
  if (catRes.status === 0) {
    try { catalogExts = (JSON.parse(catRes.stdout) as unknown[]).filter(isObject) as unknown as CatRow[]; } catch { /* empty */ }
  }
  let listed: IndexItem[] = [];
  try {
    listed = (await directoryFile('index.json', 32 * 2 ** 20, directoryIndex)).items;
  } catch { /* offline or uncached Directory leaves extensions with no rating */ }

  const checks = await Promise.all(requested.map(async (req): Promise<Check | null> => {
    const isId = EXT_ID.test(req);
    const match = isId
      ? installedExts.find((e) => e.id === req)
      : installedExts.find((e) => normGitUrl(e.source) === normGitUrl(req));
    if (match?.approved) return null;

    const reqId = isId ? req : (match?.id ?? urlIdOf(req));
    const cat = catalogExts.find((c) => (isId ? c.id === req : normGitUrl(c.repository) === normGitUrl(req)));
    const sourceUrl = match?.source || cat?.repository || (isId ? '' : req);
    const ghRepo = githubRepo(sourceUrl) ?? null;

    const entry = listed.find((item) => {
      if (item.kind !== 'extension') return false;
      if (sourceUrl) return Boolean(ghRepo && item.owner && item.repo && same(`${item.owner}/${item.repo}`, ghRepo));
      return item.id === reqId || same(item.name ?? '', reqId);
    });
    let rating: Rating | null = null;
    if (entry) {
      try { rating = await ratingOf('extension', entry.id, entry); } catch { rating = null; }
    }
    const ratingText = rating ? `score ${rating.score}, ${rating.flags.length ? `flags ${rating.flags.join(', ')}` : 'no flags'}` : 'no rating';
    const text = match
      ? `Extension ${reqId}: not approved (${ratingText}); run cedarloom ext approve ${shellArg(reqId)}`
      : `Extension ${reqId}: missing (${ratingText}); run cedarloom ext add ${shellArg(req)}`;
    return {
      id: `extension:${reqId}`,
      status: 'advice',
      text: printable(text),
      directory: { source: ghRepo ?? (sourceUrl || null), installedCommit: match?.commit || null, rating },
    };
  }));
  return checks.filter((c): c is Check => c !== null);
}
