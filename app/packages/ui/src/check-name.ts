import { text } from './message.ts';

// A check's id as `<kind>`, `<kind>:<place>` or `<kind>:<owner/repo>:<part>`: its kind with its part, and its place.
const partsOf = (id: string): { key: string; place: string } => {
  const [kind = '', place = '', part] = id.split(':');
  return { key: (part === undefined ? kind : `${kind}_${part}`).replaceAll('-', '_'), place };
};

/** A setup check in plain words with what it is about, and in how many projects where `count` is over one. */
export const checkName = (id: string, count = 1): string => {
  const { key, place } = partsOf(id);
  const name = text('ui.check.name', { key, id });
  if (count > 1) return text('ui.check.many', { name, count });
  // An unknown check goes by its whole id, which holds its place.
  return place === '' || name === id ? name : `${name}: ${place}`;
};
