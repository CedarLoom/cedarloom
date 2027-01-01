// The Directory's rating of each installed third-party skill and plugin.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { codexTables } from '@cedarloom/hosts/agent/codex';

import { DIRECTORY_ID, directoryItems, githubRepo, type IndexItem, type Rating, ratingOf, SHA } from '@cedarloom/extensions/directory';
import { PLUGIN_ID } from '@cedarloom/hosts/host';
import { sameRepo } from '@cedarloom/shared/repository';
import { codexFolder, installedList } from './installed.mts';
import { isObject } from '@cedarloom/shared/is-object';

// A Directory id segment, as the Directory's collector writes it: `_`, `.` and `/` escaped as `_5f`, `_2e` and `_2f`.
const idSegment = (part: string) => part.replace(/[._/]/g, (c) => `_${c.charCodeAt(0).toString(16)}`);
// A relative path without `.` segments and slashes at its ends; '' is the root.
const cleanPath = (path: string) => path.split('/').filter((p) => p && p !== '.').join('/');
// The id gh.<owner>.<repo>[.<path segments>] of a location, path clean.
const locationId = (repo: string, path: string) => `gh.${[...repo.split('/'), ...(path ? path.split('/') : [])].map(idSegment).join('.')}`.toLowerCase();

// A file that lists installed items: undefined while missing; unreadable or invalid, it throws, so the ratings are skipped with its name.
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
  const inMarket = typeof source === 'string' || (!!repo && sameRepo(repo, marketRepo));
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
    if (plugin === PLUGIN_ID || !plugin.includes('@') || !record) continue;
    const market = isObject(markets) ? markets[plugin.slice(plugin.lastIndexOf('@') + 1)] : undefined;
    const source = isObject(market) && isObject(market['source']) ? market['source']['repo'] ?? market['source']['url'] : undefined;
    const location = isObject(market) && typeof market['installLocation'] === 'string' ? market['installLocation'] : undefined;
    items.push(pluginItem('Claude Code', plugin, source, location && join(location, '.claude-plugin', 'marketplace.json'), record['gitCommitSha']));
  }
  const tables = codexTables();
  for (const header of tables.keys()) {
    const plugin = /^plugins\."([^"]+@[^"/]+)"$/.exec(header)?.[1];
    if (!plugin || plugin === PLUGIN_ID) continue;
    const market = plugin.slice(plugin.lastIndexOf('@') + 1);
    // Codex clones each marketplace there, with the commit it installed from.
    const clone = join(codexFolder(), '.tmp', 'marketplaces', market);
    const revision = (readListing(join(clone, '.codex-marketplace-install.json')) as { revision?: unknown } | undefined)?.revision;
    items.push(pluginItem('Codex', plugin, tables.get(`marketplaces.${market}`)?.['source']?.replace(/^"|"$/g, ''), join(clone, '.claude-plugin', 'marketplace.json'), revision, true));
  }
  return items;
}

// The advice per installed third-party item: its Directory score and safety flags, a note when the installed commit is not the rated
// one, or that it is unrated. A skip line says what the Directory did not give.
export async function directoryAdvice(): Promise<string[]> {
  let items: Installed[], listed: IndexItem[];
  try {
    items = installedItems();
    if (!items.length) return [];
    listed = await directoryItems();
  } catch (e) {
    return [`skip Directory ratings not read: ${(e as Error).message}`];
  }
  return Promise.all(items.map(async ({ kind, name, agent, source, id, commit }) => {
    const label = `Directory: ${name} (${kind}${agent ? ` in ${agent}` : ''}${source ? `, ${source}` : ''})`;
    const entry = id && DIRECTORY_ID.test(id) ? listed.find((i) => i.kind === kind && i.id === id) : undefined;
    if (!entry) return `note ${label}: unrated`;
    let rating: Rating;
    try { rating = await ratingOf(entry); } catch (e) { return `skip ${label}: rating not read: ${(e as Error).message}`; }
    const differs = rating.ratedCommit && commit && rating.ratedCommit !== commit ? `, installed commit ${commit.slice(0, 12)} is not the rated ${rating.ratedCommit.slice(0, 12)}` : '';
    return `note ${label}: score ${rating.score}, ${rating.flags.length ? `flags ${rating.flags.join(', ')}` : 'no flags'}${differs}`;
  }));
}
