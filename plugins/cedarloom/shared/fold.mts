// A name as a reader that ignores case compares it: a macOS disk opens a long s (U+017F) as s, a ligature as its letters and a
// decomposed accent as the composed one, and gh matches a label with a long s as one with s. Lower case first, as only that takes a
// capital sharp s (U+1E9E) on to ss.
export const fold = (text: string): string => text.normalize('NFKC').toLowerCase().toUpperCase().toLowerCase();
// A path as this machine's disk compares it: Linux's disks tell every spelling apart, macOS' and Windows' fold by default.
export const diskFold = (path: string): string => (process.platform === 'linux' ? path : fold(path));
