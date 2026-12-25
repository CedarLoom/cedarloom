// The keys autonomy took the place of. A config that still holds one is refused with one error that says where each stands: a project
// config's unknown key is only left out (layers.mts projectErrors), so a repository's stricter level would hold no more.
import { entries, isObject, shown } from './values.mts';

const OLD = ['needsHuman', 'levels', 'actions'];
// The most places one error names, and the most of a name's characters: a project's file is a stranger's.
const PLACES = 200, NAME_SHOWN = 100;
const inEntry = (entry: unknown, prefix: string): string[] => (isObject(entry) ? OLD.filter((key) => entry[key] !== undefined).map((key) => `${prefix}${key}`) : []);
const inEach = (map: unknown, path: string, of = inEntry): string[] => (isObject(map) ? entries(map).flatMap(([name, entry]) => of(entry, `${path}[${JSON.stringify(shown(name.slice(0, NAME_SHOWN)))}].`)) : []);

// The error of a config file's old keys at its top level and in its watch entries, or none.
export function oldAutonomyErrors(doc: Record<string, unknown>): string[] {
  const watch = isObject(doc['watch']) ? doc['watch'] : {};
  const found = [
    ...inEntry(doc, ''),
    ...inEach(watch['repos'], 'watch.repos'),
    ...inEach(watch['owners'], 'watch.owners', (entry, at) => [...inEntry(entry, at), ...(isObject(entry) ? inEach(entry['repos'], `${at}repos`) : [])]),
  ];
  const more = found.length > PLACES ? ` and ${found.length - PLACES} more` : '';
  return found.length ? [`${found.slice(0, PLACES).join(', ')}${more}: autonomy.level, autonomy.levels and autonomy.actions take the place of needsHuman, levels and actions; the level "always" is now "none", "elevated" "medium", "critical" "high" and "never" "full"; a watch entry's level now goes over the top level, so take out each that is looser than you want`] : [];
}
