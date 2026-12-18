/** The query key of the changes of the watched clone `clone`. */
export const changesKey = (clone: string, ...rest: string[]): string[] => ['changes', clone, ...rest];
