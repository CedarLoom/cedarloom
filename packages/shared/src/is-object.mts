// An object that is no array and not null; T is what its values are taken as. Imports nothing: the app's UI holds it too.
export const isObject = <T = unknown,>(value: unknown): value is Record<string, T> => typeof value === 'object' && value !== null && !Array.isArray(value);
