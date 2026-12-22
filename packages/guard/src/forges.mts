// The guard modules of the forges but GitHub, each loaded only for a command that may reach its forge (judges.mts loadForges). A module
// that cannot load fails the guard, which then refuses the call.
type Modules = {
  gitlab: typeof import('@cedarloom/tracker-gitlab/guard');
  gitea: typeof import('@cedarloom/tracker-gitea/guard');
  azure: typeof import('@cedarloom/tracker-azure/guard');
  linear: typeof import('@cedarloom/tracker-linear/guard');
  jira: typeof import('@cedarloom/tracker-jira/guard');
};
export type Forge = keyof Modules;
const LOAD: { [F in Forge]: () => Promise<Modules[F]> } = {
  gitlab: () => import('@cedarloom/tracker-gitlab/guard'),
  gitea: () => import('@cedarloom/tracker-gitea/guard'),
  azure: () => import('@cedarloom/tracker-azure/guard'),
  linear: () => import('@cedarloom/tracker-linear/guard'),
  jira: () => import('@cedarloom/tracker-jira/guard'),
};
export const FORGES = Object.keys(LOAD) as Forge[];

const loaded: Partial<Modules> = {};
const loadOne = async <F extends Forge>(name: F) => { loaded[name] ??= await LOAD[name](); };
export const load = async (names: Forge[]) => { await Promise.all(names.map((name) => loadOne(name))); };
/** The guard module of a forge; throws where the command's reading did not load it, so the call is refused. */
export function forge<F extends Forge>(name: F): Modules[F] {
  const found = loaded[name];
  if (!found) throw new Error(`the guard module of ${name} is not loaded`);
  return found;
}
