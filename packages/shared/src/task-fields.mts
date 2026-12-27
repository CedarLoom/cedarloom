// The fields `cedarloom tasks --json --fields` keeps of each record. No Node import, so the app's tests read it too.

// value with only the fields the dotted paths name, those below an array taken of each item; a field it lacks is left out.
export function pickFields(value: unknown, paths: readonly string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => pickFields(item, paths));
  if (value === null || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>, picked: Record<string, unknown> = {};
  for (const [key, named] of Map.groupBy(paths, (path) => path.split('.', 1)[0]!)) {
    if (!Object.hasOwn(record, key)) continue;
    picked[key] = named.includes(key) ? record[key] : pickFields(record[key], named.map((path) => path.slice(key.length + 1)));
  }
  return picked;
}
