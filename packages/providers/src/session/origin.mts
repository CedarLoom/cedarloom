// The origin URL of a sandboxed worker's repository: whether it carries a credential, the https URL a GitHub SSH origin becomes, and the
// repository a GitHub App's token may be minted for.
import { execFileSync } from 'node:child_process';
import { executable } from '@cedarloom/shared/git';
import { links, originMatch } from '../registry.mts';
import { normalizeHost } from '../tracker/github/app.mts';
import { git, refusal } from './worker.mts';

// The time ssh -G gets to resolve an SSH origin.
const SSH_MS = 10_000;

// Whether an origin URL carries a credential: an http(s) URL with any user part, or a URL with a password. An SSH user name, as git@,
// carries none.
export const credentialed = (url: string) => /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(url) && (/^https?:/i.test(url) || /^[a-z][a-z0-9+.-]*:\/\/[^/?#@]*:[^/?#]*@/i.test(url));

type SshDestination = { dest: string; user: string; port?: string; path: string };

// Extracts the [user@]host destination, optional port and repository path from an ssh://, git+ssh:// or scp-style remote URL.
function sshDestination(url: string): SshDestination | null {
  if (/^(?:ssh|git\+ssh):\/\//i.test(url)) {
    const m = /^(?:ssh|git\+ssh):\/\/(([^@/:?#\\\s]*@)?[^@/:?#\\\s]+)(?::(\d*))?\/(.*)$/i.exec(url);
    if (!m) return null;
    return { dest: m[1]!, user: m[2] ?? '', ...(m[3] ? { port: m[3] } : {}), path: m[4]! };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\/|^[a-z]:[\\/]/i.test(url)) return null;
  const scp = /^(([^@/:\s]+@)?[^@/:\s]+):(.*)$/.exec(url);
  if (!scp) return null;
  return { dest: scp[1]!, user: scp[2] ?? '', path: scp[3]! };
}

// Resolves an SSH destination's target hostname via `ssh -G` (connecting nowhere) within deadline.
function resolveSshHost(sshDest: { dest: string; port?: string }, deadline: number, refuse: (why: string) => Error): string {
  const ssh = executable('ssh');
  if (!ssh) throw refuse(`ssh is in no absolute folder of PATH, and origin's ssh destination ${sshDest.dest} is ssh's to resolve`);
  const left = deadline - Date.now();
  if (left <= 0) throw refuse(`no time was left to resolve origin's ssh destination ${sshDest.dest}`);
  try {
    return /^hostname (\S+)$/m.exec(
      execFileSync(ssh, ['-G', ...(sshDest.port ? ['-p', sshDest.port] : []), '--', sshDest.dest], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: left,
        killSignal: 'SIGKILL',
        windowsHide: true,
      }),
    )?.[1]?.toLowerCase() ?? '';
  } catch (e) {
    throw refuse(`ssh -G could not resolve origin's ssh destination ${sshDest.dest}: ${(e as Error).message.split('\n')[0] ?? ''}`);
  }
}

// A sandboxed worker on another host than GitHub pushes over https to its provider's origin alone (srt.mts gitEnv), so a clone whose
// origin is no https URL there is refused at its start, not at its push.
export function refuseOtherOrigin(url: string, provider: string) {
  if (provider === 'github') return;
  const want = links(provider).origin();
  let at = '';
  try { const parsed = new URL(url); if (parsed.protocol === 'https:') at = parsed.origin; } catch { /* no URL: refused below */ }
  if (!want.startsWith('https:')) throw refusal(`refused start: a sandboxed worker pushes over https alone, and ${provider}'s host is ${want}: name an https host in its host variable`);
  if (at !== want) throw refusal(`refused start: a sandboxed worker pushes over https to ${want} alone, and the origin of the clone is ${url}: set an https origin on that host`);
}

// The origin URL a sandboxed worker's repository of its own takes for url, the origin of repo's clone under the repository provider:
// a GitHub SSH origin becomes its HTTPS clone URL (cloneOriginUrl), unless repo's git config sets core.sshCommand.
export function sandboxOrigin(repo: string, url: string, provider: string): string {
  return provider === 'github' && sshDestination(url) !== null && !ownerSshCommand(repo) ? cloneOriginUrl(url, provider) : url;
}

// Whether the owner's git config sets core.sshCommand (which can override ssh -G's default config).
// Returns false only when git exits 1 (key unset); other errors fail closed so the rewrite is skipped.
function ownerSshCommand(repo: string): boolean {
  try { return git(repo, 'config', 'core.sshCommand').length > 0; } catch (e) {
    return (e as { status?: number }).status !== 1;
  }
}

// Rewrites a GitHub SSH origin (including ~/.ssh/config host aliases such as github-work:owner/repo) to GitHub's HTTPS clone URL
// once ssh -G confirms the destination resolves to the gh host, so a sandboxed job clone pushes with its job token.
export function cloneOriginUrl(url: string, provider: string): string {
  if (provider !== 'github' || process.env['GIT_SSH_COMMAND'] || process.env['GIT_SSH']) return url;
  const sshDest = sshDestination(url);
  if (!sshDest) return url;
  let want = '';
  let goes = '';
  try {
    want = normalizeHost(process.env['GH_HOST'] || 'github.com').replace(/:\d+$/, '');
    goes = resolveSshHost(sshDest, Date.now() + SSH_MS, (why) => new Error(why));
  } catch {
    return url;
  }
  if (!goes || (goes !== want && !(want === 'github.com' && goes === 'ssh.github.com'))) return url;
  const gh = links('github');
  const repo = gh.parseRepository(`${sshDest.user}gh-alias:${sshDest.path}`);
  if (!repo) return url;
  try {
    const httpsUrl = gh.cloneUrl(repo);
    const parsed = new URL(httpsUrl);
    return parsed.protocol === 'https:' && !credentialed(httpsUrl) ? httpsUrl : url;
  } catch {
    return url;
  }
}

// The owner/repo of repo's origin that a GitHub App's token may be minted for: only a GitHub repository (provider, the repository
// provider of its repos entry) on the host gh asks. A repository of another host by the same owner/repo, or one behind an SSH alias
// of another forge, would get a token for GitHub's namesake. git exits 2 without an origin and 128 outside a repository.
export function appRepository(repo: string, provider: string, deadline: number, refuse: (why: string) => Error): string {
  let url = '';
  try { url = git(repo, 'remote', 'get-url', 'origin'); } catch (e) {
    const { status, stderr } = e as { status?: number; stderr?: string | Buffer };
    if (status !== 2 && status !== 128) throw refuse(`git could not read origin's URL: ${(String(stderr ?? '').trim() || (e as Error).message).split('\n')[0] ?? ''}`);
  }
  if (provider !== 'github' || !url) throw refuse(`the origin of ${repo} names no repository on the host gh asks, and the App's token is limited to it`);
  // An ssh origin, scp-form or ssh://, counts only where ssh sends it, by ssh -G with git's user, host and port, which connects nowhere:
  // an alias, or a Match block, may name another forge.
  const sshDest = sshDestination(url);
  if (!sshDest && /^(?:ssh|git\+ssh):\/\//i.test(url)) throw refuse('origin\'s ssh URL holds a user, host or port ssh -G cannot be given');
  if (sshDest !== null) {
    let want = '';
    try { want = normalizeHost(process.env['GH_HOST'] || 'github.com').replace(/:\d+$/, ''); } catch (e) { throw refuse((e as Error).message); }
    const goes = resolveSshHost(sshDest, deadline, refuse);
    if (goes !== want && !(want === 'github.com' && goes === 'ssh.github.com')) throw refuse(`origin's ssh destination ${sshDest.dest} goes to ${goes || 'no host'}, not to ${want}, the host gh asks`);
    const parsed = links('github').parseRepository(`${sshDest.user}gh-alias:${sshDest.path}`);
    if (!parsed) throw refuse(`the origin of ${repo} names no repository on the host gh asks, and the App's token is limited to it`);
    return parsed;
  }
  const origin = originMatch(url);
  if (!origin || origin.links !== links('github')) throw refuse(`the origin of ${repo} names no repository on the host gh asks, and the App's token is limited to it`);
  return origin.repo;
}
