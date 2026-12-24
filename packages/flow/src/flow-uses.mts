// What of the config starts a flow, by its id: cedarloom flow show and delete name it before the flow goes.
import { type Resolved, resolveConfig } from '@cedarloom/config/resolve';
import { readJson, userFile } from '@cedarloom/config/files';

// chains: the chains that run it. triggers: the triggers that start it, or fire when a run of it ends. defaults: the flow keys that pick
// it (flow.default, flow.select, flow.batch.flow). unread: the configs that were refused, so what they use is not known. A name only the
// config of another owner or repository gives is led by it.
export type FlowUses = { chains: string[]; triggers: string[]; defaults: string[]; unread: string[] };
type Uses = Pick<FlowUses, 'triggers' | 'defaults'>;

const usesIn = (id: string, { flow }: Resolved): Uses => ({
  triggers: Object.entries(flow.triggers).filter(([, t]) => t.flow === id || t.filter?.templates?.includes(id)).map(([name]) => name),
  defaults: [
    ...(flow.default === id ? ['flow.default'] : []),
    ...(flow.select.some((rule) => rule.template === id) ? ['flow.select'] : []),
    ...(Object.values(flow.batch.flow).includes(id) ? ['flow.batch.flow'] : []),
  ],
});

const reason = (e: unknown) => (e as Error).message.split('\n')[0] ?? '';

// The uses of id in the config of the current folder and, for a flow of the owner's, in the one of each owner and repository the user
// config names, a repository's own file too where its watch entry has a path: a repository's project flow is its own alone.
export function configUses(id: string, owners: boolean, w: { readonly project: string | null; env: NodeJS.ProcessEnv }): Omit<FlowUses, 'chains'> {
  let own: Uses;
  const named = new Map<string, string | undefined>();
  try {
    const here = resolveConfig(w.project === null ? { project: null, skipProject: true, env: w.env } : { project: w.project, env: w.env });
    own = usesIn(id, here);
    if (owners) {
      const user = readJson(userFile(w.env)) as { owners?: object; repos?: object } | undefined;
      for (const name of [...Object.keys(user?.owners ?? {}), ...Object.keys(user?.repos ?? {})]) if (!name.startsWith('//')) named.set(name, undefined);
      for (const [repo, { path }] of [...Object.values(here.watch.owners).flatMap((o) => Object.entries(o.repos ?? {})), ...Object.entries(here.watch.repos)]) named.set(repo, path);
    }
  } catch (e) { return { triggers: [], defaults: [], unread: [reason(e)] }; }
  const found = { triggers: [...own.triggers], defaults: [...own.defaults], unread: [] as string[] };
  for (const [name, path] of named) {
    try {
      // An owner's section holds for each of its repositories, whatever its name.
      const there = usesIn(id, resolveConfig({ ...(path === undefined ? { project: null, skipProject: true } : { project: path }), repo: name.includes('/') ? name : `${name}/-`, env: w.env }));
      for (const key of ['triggers', 'defaults'] as const) found[key].push(...there[key].filter((use) => !own[key].includes(use)).map((use) => `${name}: ${use}`));
    } catch (e) { found.unread.push(`${name}: ${reason(e)}`); }
  }
  return found;
}

// The uses as lines of text, none where nothing uses the flow.
export const usedText = (uses: FlowUses): string[] => (['chains', 'triggers', 'defaults', 'unread'] as const).filter((k) => uses[k].length).map((k) => `${k === 'unread' ? 'configs not read' : `used by ${k}`}: ${uses[k].join(', ')}`);
