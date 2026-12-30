// Whether the commits a login makes here pass a host that requires verified signatures: git signs them, and with a key the host knows as
// the account's (https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Identity } from '@cedarloom/contracts/tracker-accounts';
import { hookFreeGit } from '@cedarloom/shared/git';

// A value of the user's own git config, '' where it sets none: read outside any clone, whose own config may differ.
function userGit(key: string): string {
  try { return hookFreeGit(homedir())('config', '--global', '--includes', '--get', key).trim(); } catch { return ''; }
}
// The type and key of an SSH public key, without its comment.
const bare = (key: string) => key.trim().split(/\s+/).slice(0, 2).join(' ');
function sshKey(named: string): string | null {
  if (/^(key::|ssh-|ecdsa-|sk-)/.test(named)) return bare(named.replace(/^key::/, ''));
  const file = named.replace(/^~(?=\/)/, homedir());
  for (const path of file.endsWith('.pub') ? [file] : [`${file}.pub`, file]) {
    try { const text = readFileSync(path.startsWith('/') ? path : join(homedir(), path), 'utf8'); if (/^(ssh-|ecdsa-|sk-)/.test(text)) return bare(text); } catch { /* no such file */ }
  }
  return null;
}
// Why a commit pushed by who would not count as signed, or cannot be told; null where it would.
export function signingGap(who: Identity, git: (key: string) => string = userGit): string | null {
  if (who.login === null) return 'the host signs what an app commits through its API alone: a commit the app pushes needs a signing key of its own';
  if (!/^(true|yes|on|1)$/i.test(git('commit.gpgsign'))) return "git signs no commit here: set commit.gpgsign and user.signingkey in your git config";
  if (who.keys === null) return `the signing keys of ${who.login} are not readable`;
  const named = git('user.signingkey'), format = git('gpg.format') || 'openpgp';
  if (format === 'x509') return 'git signs with an X.509 certificate, which CedarLoom cannot check';
  if (!named) return `git's user.signingkey names no key, so whether ${who.login} has it at the host is not known`;
  if (format === 'ssh') {
    const key = sshKey(named);
    if (key === null) return "the SSH key of git's user.signingkey cannot be read";
    return who.keys.ssh.some((k) => bare(k) === key) ? null : `git signs with an SSH key that ${who.login} has not added to the host as a signing key`;
  }
  // git takes a key id, a fingerprint, whose last 16 digits are the id, or an address, which the host's list does not hold.
  const id = named.replace(/^0x/i, '').replace(/!$/, '').replace(/\s/g, '').toUpperCase();
  if (!/^[0-9A-F]{8,}$/.test(id)) return `git's user.signingkey is no key id, so whether ${who.login} has it at the host is not known`;
  return who.keys.gpg.some((k) => k.toUpperCase().endsWith(id.slice(-16))) ? null : `git signs with a GPG key that ${who.login} has not added to the host`;
}
