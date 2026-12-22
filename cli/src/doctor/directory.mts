// The Directory's rating of each installed third-party skill and plugin.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DIRECTORY_ID, directoryFile, directoryIndex, githubRepo, type IndexItem, type Rating, ratingOf, SHA } from '../directory.mts';
import { type Check, type CheckModule } from '../doctor.mts';
import { codexHome, installedList, MARKETPLACE, PLUGIN } from '../plugin.mts';
import { tomlTables } from '../skills-bundle.mts';
import { isObject, printable, same } from '../values.mts';

// A Directory id segment, as the Directory's collector writes it: `_`, `.` and `/` escaped as `_5f`, `_2e` and `_2f`.
const idSegment = (part: string) => part.replace(/[._/]/g, (c) => `_${c.charCodeAt(0).toString(16)}`);
// A relative path without `.` segments and slashes at its ends; '' is the root.
const cleanPath = (path: string) => path.split('/').filter((p) => p && p !== '.').join('/');
// The id gh.<owner>.<repo>[.<path segments>] of a location, path clean.
const locationId = (repo: string, path: string) => `gh.${[...repo.split('/'), ...(path ? path.split('/') : [])].map(idSegment).join('.')}`.toLowerCase();

// A file that lists installed items: undefined while missing; unreadable or invalid, it throws, so doctor skips the Directory with its name.
const readListing = (file: string): unknown => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${file}: not read: ${(e as Error).message}`); }
  return undefined;
};
// An installed item: its GitHub location as owner/repo/path and its Directory id, both null where it has none, and the installed
// commit where its agent records one.
type Installed = { kind: 'skill' | 'plugin'; name: string; agent?: string; source: string | null; id: string | null; commit: string | null };
// A plugin of a marketplace, located and identified as the Directory's collector does: by its GitHub location, unless that is the
// marketplace's own or it has none, then by marketplace and name. Unlisted in its catalog or off GitHub, it has no id. A sha of the
// marketplace's clone is the plugin's commit only where the plugin sits in the marketplace's repository.
function pluginItem(agent: string, plugin: string, marketSource: unknown, catalogFile: string | undefined, sha: unknown, shaOfMarket = false): Installed {
  const name = plugin.slice(0, plugin.lastIndexOf('@'));
  const marketRepo = githubRepo(marketSource);
  const listed = catalogFile ? (readListing(catalogFile) as { plugins?: unknown } | undefined)?.plugins : undefined;
  const source = Array.isArray(listed) ? listed.filter(isObject).find((p) => p['name'] === name)?.['source'] : undefined;
  const repo = typeof source === 'string' ? marketRepo : isObject(source) ? githubRepo(source['repo'] ?? source['url']) : undefined;
  const path = cleanPath(typeof source === 'string' ? source : isObject(source) && typeof source['path'] === 'string' ? source['path'] : '');
  const location = repo && locationId(repo, path), own = marketRepo && locationId(marketRepo, '');
  const inMarket = typeof source === 'string' || (!!repo && marketRepo !== undefined && same(repo, marketRepo));
  return {
    kind: 'plugin', name: plugin, agent, source: repo ? (path ? `${repo}/${path}` : repo) : null,
    id: source === undefined ? null : location && location !== own ? location : own ? `${own}._.${idSegment(name).toLowerCase()}` : null,
    commit: typeof sha === 'string' && SHA.test(sha) && (!shaOfMarket || inMarket) ? sha : null,
  };
}
// The third-party skills of the skills CLI's lock file and the plugins of Claude Code and Codex, CedarLoom's own aside.
// shortcut: reads no agent outside a plugin and no Codex catalog but the Claude Code format, as the Directory rates; add them once
// either records a source.
function installedItems(): Installed[] {
  const items: Installed[] = [];
  const own = `${PLUGIN}@${MARKETPLACE}`;
  const lock = readListing(join(homedir(), '.agents', '.skill-lock.json'));
  for (const [name, s] of Object.entries(isObject(lock) && isObject(lock['skills']) ? lock['skills'] : {})) {
    if (!isObject(s) || s['sourceType'] === 'local') continue;
    const repo = s['sourceType'] === 'github' ? githubRepo(s['source']) : undefined;
    const path = typeof s['skillPath'] === 'string' ? cleanPath(dirname(s['skillPath'])) : undefined;
    // The lock keeps the skill folder's tree hash, not a commit.
    items.push({
      kind: 'skill', name, source: repo ? (path ? `${repo}/${path}` : repo) : typeof s['source'] === 'string' ? s['source'] : null,
      id: repo && path !== undefined ? locationId(repo, path) : null, commit: null,
    });
  }
  const recordsFile = installedList();
  const records = readListing(recordsFile), markets = readListing(join(dirname(recordsFile), 'known_marketplaces.json'));
  for (const [plugin, list] of Object.entries(isObject(records) && isObject(records['plugins']) ? records['plugins'] : {})) {
    const installs = Array.isArray(list) ? list.filter(isObject) : [];
    const record = installs.find((r) => r['scope'] === 'user') ?? installs[0];
    if (plugin === own || !plugin.includes('@') || !record) continue;
    const market = isObject(markets) ? markets[plugin.slice(plugin.lastIndexOf('@') + 1)] : undefined;
    const source = isObject(market) && isObject(market['source']) ? market['source']['repo'] ?? market['source']['url'] : undefined;
    const location = isObject(market) && typeof market['installLocation'] === 'string' ? market['installLocation'] : undefined;
    items.push(pluginItem('Claude Code', plugin, source, location && join(location, '.claude-plugin', 'marketplace.json'), record['gitCommitSha']));
  }
  const codex = codexHome();
  let tables = new Map<string, Record<string, string>>();
  try { tables = tomlTables(readFileSync(join(codex, 'config.toml'), 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${join(codex, 'config.toml')}: not read: ${(e as Error).message}`); }
  for (const header of tables.keys()) {
    const plugin = /^plugins\."([^"]+@[^"/]+)"$/.exec(header)?.[1];
    if (!plugin || plugin === own) continue;
    const market = plugin.slice(plugin.lastIndexOf('@') + 1);
    // Codex clones each marketplace there, with the commit it installed from.
    const clone = join(codex, '.tmp', 'marketplaces', market);
    const revision = (readListing(join(clone, '.codex-marketplace-install.json')) as { revision?: unknown } | undefined)?.revision;
    items.push(pluginItem('Codex', plugin, tables.get(`marketplaces.${market}`)?.['source'], join(clone, '.claude-plugin', 'marketplace.json'), revision, true));
  }
  return items;
}

// Doctor's advice per installed third-party item: its Directory score and safety flags, a note when the installed commit is not
// the rated one, or that it is unrated. Advice only: a flag fails no check, and a skipped line says what the Directory did not give.
async function directoryFindings(): Promise<Check[]> {
  let items: Installed[], listed: IndexItem[];
  try {
    items = installedItems();
    if (!items.length) return [];
    listed = (await directoryFile('index.json', 32 * 2 ** 20, directoryIndex)).items;
  } catch (e) {
    return [{ id: 'directory', status: 'skipped', text: printable(`Directory ratings not read: ${(e as Error).message}`) }];
  }
  return Promise.all(items.map(async ({ kind, name, agent, source, id, commit }): Promise<Check> => {
    const check = `directory:${kind}:${agent ? `${agent.toLowerCase().replace(' ', '-')}:` : ''}${name}`;
    const label = `Directory: ${name} (${kind}${agent ? ` in ${agent}` : ''}${source ? `, ${source}` : ''})`;
    const entry = id && DIRECTORY_ID.test(id) ? listed.find((i) => i.kind === kind && i.id === id) : undefined;
    let rating: Rating | null = null;
    try {
      if (id && entry) rating = await ratingOf(kind, id, entry);
    } catch (e) {
      return { id: check, status: 'skipped', text: printable(`${label}: rating not read: ${(e as Error).message}`), directory: { source, installedCommit: commit, rating: null } };
    }
    const differs = rating?.ratedCommit && commit && rating.ratedCommit !== commit ? `, installed commit ${commit.slice(0, 12)} is not the rated ${rating.ratedCommit.slice(0, 12)}` : '';
    const text = rating ? `score ${rating.score}, ${rating.flags.length ? `flags ${rating.flags.join(', ')}` : 'no flags'}${differs}` : 'unrated';
    return { id: check, status: 'advice', text: printable(`${label}: ${text}`), directory: { source, installedCommit: commit, rating } };
  }));
}

export default { order: 180, run: directoryFindings } satisfies CheckModule;
