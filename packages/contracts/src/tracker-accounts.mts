// The accounts a repository provider names (tracker.mts): the one its token acts as, and that of whoever wrote or decided something.

// Who the provider's token acts as. login: null for an app's installation token, which has no user. push: whether it may push to the
// repository, null where the host does not tell for this kind of token. keys: the account's public keys that verify its commits, SSH ones
// as `<type> <key>`, GPG ones by key id; null where they were not read.
export type Identity = { login: string | null; push: boolean | null; keys: { ssh: string[]; gpg: string[] } | null };

// An account at a code host: id, the host's own, stays when the account's login changes.
export type Account = { host: string; id: string; login: string };
