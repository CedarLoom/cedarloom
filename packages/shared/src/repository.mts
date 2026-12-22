// Repository names (owner/name) are case-insensitive on every tracker: this is the one comparison of two of them. A name that is
// absent (null or undefined) equals only another absent name.
export const sameRepo = (a: string | null | undefined, b: string | null | undefined): boolean => a?.toLowerCase() === b?.toLowerCase();
