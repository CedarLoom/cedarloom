/** The query key of the changes of the watched clone `clone`, or of the project the server started in without one. */
export const changesKey = (clone: string | undefined, ...rest: string[]): (string | null)[] => [
  'changes',
  clone ?? null,
  ...rest,
];

/** The query of a request over the changes of the watched clone `clone`; none for the project the server started in. */
export const cloneQuery = (clone: string | undefined): { clone?: string } => (clone === undefined ? {} : { clone });
