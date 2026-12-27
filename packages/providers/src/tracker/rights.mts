// The rights a host said, in a 403 that names them, that the token of a repository or issue provider lacks, by the provider's name. A
// token's rights are fixed as it is made, so they stay here until this process ends, and the one that reads a new token starts empty.
export const lackedRights = new Map<string, { token: string; rights: Set<string> }>();

// What the owner does about them; token: the variable that holds the token.
export const rightsText = (token: string, rights: Iterable<string>) =>
  `the token in ${token} lacks the right ${[...rights].join(', ')}: make one with every right https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#gitea-and-forgejo names, put it in the place of the old one, then run cedarloom restart`;
