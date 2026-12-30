// The repository an origin URL names, by the URL rules of each forge and without its provider's code: what the config loader and the registry
// ask on every start. The host is the one the forge's variable names (GH_HOST, GITLAB_HOST, GITEA_HOST, FORGEJO_HOST,
// AZURE_DEVOPS_ORG_URL), else its default. Each forge's repository provider parses its own origins through its rule here.

// A path without the slashes around it.
const unslashed = (path: string) => {
  let from = 0, to = path.length;
  while (path[from] === '/') from++;
  while (to > from && path[to - 1] === '/') to--;
  return path.slice(from, to);
};

// GitHub.

// A GitHub repository's name: owner/repo, with no . or .. as the repository.
export const GITHUB_NAME = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;
// A host as gh names it: in lower case, and a subdomain of github.com (www., ssh.) as github.com.
const normal = (name: string) => { const lower = name.toLowerCase(); return lower.endsWith('.github.com') ? 'github.com' : lower; };
// The host CedarLoom's GitHub links use and gh asks outside a clone: GH_HOST, else github.com.
export const githubHost = () => normal(process.env['GH_HOST'] || 'github.com');
// Whether a URL's host is the one gh asks, www. aside.
export const onGithub = (name: string) => normal(name).replace(/^www\./, '') === githubHost().replace(/^www\./, '');
// As gh reads a remote: a URL with a scheme, or the scp form [user@]host:path, whose path is exactly owner/repo once the slashes
// around it and a .git suffix are dropped. An scp host without a dot, or gh's host with a -suffix, is an ssh alias of it.
// ssh.github.com, github.com's ssh endpoint on port 443, is github.com.
export function githubOrigin(url: string): string | undefined {
  const scheme = /^(?:https?|ssh|git|git\+ssh|git\+https):\/\/(?:[^@/?#\\\s]*@)?([a-z0-9._-]*)(?::\d*)?(\/.*)?$/i.exec(url);
  const scp = scheme || /^[a-z][a-z0-9+.-]*:\/\/|^[a-z]:[\\/]/i.test(url) ? null : /^(?:[^@/:\s]+@)?([^@/:\s]+):(.*)$/.exec(url);
  const named = (scheme?.[1] ?? scp?.[1])?.toLowerCase();
  const gh = githubHost();
  const alias = scp !== null && named !== undefined && !(named.startsWith(`${gh}-`) ? named.slice(gh.length) : named).includes('.');
  if (!(named !== undefined && onGithub(named)) && !alias) return undefined;
  const parts = unslashed((scheme ? scheme[2] : scp?.[2]) ?? '').split('/');
  if (parts.length !== 2) return undefined;
  const name = `${parts[0]}/${parts[1]?.replace(/\.git$/, '')}`;
  return GITHUB_NAME.test(name) ? name : undefined;
}

// GitLab, and Gitea and Forgejo.

// The repository of a URL with a scheme or the scp form [user@]host:path on the host of base, by its path below that URL's, where isName
// takes it; undefined for another, or where base cannot be read.
const below = (url: string, base: () => URL, isName: (name: string) => boolean): string | undefined => {
  let own: URL;
  try { own = base(); } catch { return undefined; }
  const scheme = /^(https?|ssh|git|git\+ssh|git\+https):\/\/(?:[^@/?#\\\s]*@)?([^@/:?#\\\s]+)(?::(\d+))?\/([^?#\s]*)$/i.exec(url);
  const scp = scheme ? null : /^(?:[^@/:\s]+@)?([^@/:\s]+):(?!\/\/)([^?#\s]*)$/.exec(url);
  const matchedHost = (scheme?.[2] ?? scp?.[1])?.toLowerCase();
  if (!matchedHost || matchedHost !== own.hostname.toLowerCase()) return undefined;
  const proto = scheme?.[1]?.toLowerCase() ?? '';
  const isHttp = proto === 'http' || proto === 'https' || proto === 'git+https';
  if (isHttp) {
    const port = scheme?.[3] ?? '';
    const norm = (proto === 'http' && port === '80') || ((proto === 'https' || proto === 'git+https') && port === '443') ? '' : port;
    if (norm !== own.port) return undefined;
  }
  const root = unslashed(own.pathname);
  const path = unslashed(scheme?.[4] ?? scp?.[2] ?? '');
  if (isHttp && root && !path.startsWith(`${root}/`)) return undefined;
  const name = (isHttp && root ? path.slice(root.length + 1) : path).replace(/\.git$/, '');
  return isName(name) ? name : undefined;
};

// A project in its group, which may sit in up to 19 others: 2 to 21 parts, none starting with - or . or ending in .git or .atom.
export const GITLAB_NAME = /^(?!.*\.(git|atom)(\/|$))[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*){1,20}$/;
// GitLab's base URL, without a slash at its end. GITLAB_SUBFOLDER supplies a subpath when GITLAB_HOST has none.
export const gitlabBase = () => {
  const named = process.env['GITLAB_HOST'] || 'gitlab.com';
  const url = new URL((/^https?:\/\//i.test(named) ? named : `https://${named}`).replace(/\/+$/, ''));
  const sub = unslashed(process.env['GITLAB_SUBFOLDER'] ?? '');
  const pathname = url.pathname.replace(/\/+$/, '') || (sub ? `/${sub}` : '');
  url.pathname = pathname || '/';
  return { url, base: `${url.origin}${pathname}` };
};
export const gitlabOrigin = (url: string): string | undefined => below(url, () => gitlabBase().url, (name) => GITLAB_NAME.test(name));

export type GiteaFlavor = 'gitea' | 'forgejo';
export const GITEA_PART = /^(?!\.\.?$)[A-Za-z0-9._-]+$/;
// The variables of each flavor's host and token, and its default host.
export const giteaVars = (flavor: GiteaFlavor) => ({
  hostVar: flavor === 'forgejo' ? 'FORGEJO_HOST' : 'GITEA_HOST',
  tokenVar: flavor === 'forgejo' ? 'FORGEJO_TOKEN' : 'GITEA_TOKEN',
  defaultHost: flavor === 'forgejo' ? 'https://codeberg.org' : 'https://gitea.com',
});
// Base URL of the configured host without a trailing slash.
export function giteaBase(flavor: GiteaFlavor): { url: URL; base: string } {
  const { hostVar, defaultHost } = giteaVars(flavor);
  const raw = (process.env[hostVar] || defaultHost).trim().replace(/\/+$/, '');
  const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const pathname = url.pathname.replace(/\/+$/, '');
  url.pathname = pathname || '/';
  return { url, base: `${url.origin}${pathname}` };
}
export const isGiteaName = (name: string) => {
  const parts = name.split('/');
  return parts.length === 2 && GITEA_PART.test(parts[0] ?? '') && GITEA_PART.test(parts[1] ?? '');
};
export const giteaOrigin = (url: string, flavor: GiteaFlavor): string | undefined => below(url, () => giteaBase(flavor).url, isGiteaName);

// The host of Linear's API.
export const linearHost = () => (process.env['LINEAR_HOST'] || 'api.linear.app').replace(/^https?:\/\//i, '').replace(/\/+$/, '');

// Azure DevOps.

// The name of a project or repository, in any script, with the characters Azure DevOps refuses left out
// (https://learn.microsoft.com/en-us/azure/devops/organizations/settings/naming-restrictions) and a space only between others.
export const AZURE_SEGMENT = /^(?! |\.\.?$)(?!.*[^\P{Z} ])[^\p{C}\\/:*?"<>;#${},+=[\]|]+(?<! )$/u;
// The first name of a repository, which no program may read as an option or a hidden file.
export const AZURE_FIRST = new RegExp(`^(?![-.])${AZURE_SEGMENT.source.slice(1)}`, 'u');

export type AzureConfig =
  | { kind: 'services-default'; origin: string; host: string; hasOrg: false }
  | { kind: 'services-org'; origin: string; host: string; org: string; baseUrl: string; hasOrg: true }
  | { kind: 'services-vs'; origin: string; host: string; org: string; baseUrl: string; hasOrg: true }
  | { kind: 'server'; origin: string; host: string; hostname: string; baseUrl: string; collectionSegs: string[]; hasOrg: true };

export function azureConfig(): AzureConfig {
  const raw = process.env['AZURE_DEVOPS_ORG_URL']?.trim().replace(/\/+$/, '');
  if (!raw) return { kind: 'services-default', origin: 'https://dev.azure.com', host: 'dev.azure.com', hasOrg: false };
  const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const rawSegs = parsed.pathname.split('/').filter(Boolean);
  const segs = rawSegs.map((s) => {
    const decoded = decodeSegment(s);
    if (decoded === undefined) throw new Error(`Invalid AZURE_DEVOPS_ORG_URL path encoding: ${s}`);
    return decoded;
  });
  const hostLower = parsed.host.toLowerCase();
  const hostnameLower = parsed.hostname.toLowerCase();
  if (hostnameLower === 'dev.azure.com') {
    if (segs.length === 0) return { kind: 'services-default', origin: parsed.origin, host: hostLower, hasOrg: false };
    const org = segs[0]!;
    return { kind: 'services-org', origin: parsed.origin, host: hostLower, org, baseUrl: `${parsed.origin}/${encodeURIComponent(org)}`, hasOrg: true };
  }
  const vs = /^([a-z0-9-]+)\.visualstudio\.com$/i.exec(hostnameLower);
  if (vs?.[1]) {
    const baseUrl = segs.length ? `${parsed.origin}/${segs.map(encodeURIComponent).join('/')}` : parsed.origin;
    return { kind: 'services-vs', origin: parsed.origin, host: hostLower, org: vs[1], baseUrl, hasOrg: true };
  }
  const baseUrl = segs.length ? `${parsed.origin}/${segs.map(encodeURIComponent).join('/')}` : parsed.origin;
  return { kind: 'server', origin: parsed.origin, host: hostLower, hostname: hostnameLower, baseUrl, collectionSegs: segs, hasOrg: true };
}

export function azureSegments(parts: string[]): boolean {
  if (parts.length < 2 || parts.length > 3) return false;
  if (!AZURE_FIRST.test(parts[0]!)) return false;
  for (let i = 1; i < parts.length; i++) if (!AZURE_SEGMENT.test(parts[i]!)) return false;
  if (/\.git$/i.test(parts.at(-1)!)) return false;
  return true;
}

function stripGitSuffix(name: string): string {
  return name.replace(/\.git$/i, '');
}

export function azurePair(a: string, b: string): string | undefined {
  const cleanB = stripGitSuffix(b);
  if (!cleanB || !azureSegments([a, cleanB])) return undefined;
  return `${a}/${cleanB}`;
}

export function azureTriple(a: string, b: string, c: string): string | undefined {
  const cleanC = stripGitSuffix(c);
  if (!cleanC || !azureSegments([a, b, cleanC])) return undefined;
  return `${a}/${b}/${cleanC}`;
}

function matchPrefix(segs: string[], prefix: string[]): string[] | undefined {
  if (segs.length < prefix.length) return undefined;
  for (let i = 0; i < prefix.length; i++) {
    if (segs[i]!.toLowerCase() !== prefix[i]!.toLowerCase()) return undefined;
  }
  return segs.slice(prefix.length);
}

function parseSshServices(path: string, cfg: AzureConfig): string | undefined {
  const segs = path.replace(/^\/+/, '').split('/').filter(Boolean).map(decodeSegment);
  if (segs.some((s) => s === undefined)) return undefined;
  const parts = segs as string[];
  if (parts.length !== 4 || parts[0]!.toLowerCase() !== 'v3') return undefined;
  const [, org, project, repo] = parts;
  if (cfg.kind === 'services-default') return azureTriple(org!, project!, repo!);
  if ((cfg.kind === 'services-org' || cfg.kind === 'services-vs') && org!.toLowerCase() === cfg.org.toLowerCase()) {
    return azurePair(project!, repo!);
  }
  return undefined;
}

function parseSshServer(host: string, path: string, cfg: AzureConfig): string | undefined {
  if (cfg.kind !== 'server' || host.toLowerCase() !== cfg.hostname) return undefined;
  const raw = path.replace(/^\/+/, '').split('/').filter(Boolean).map(decodeSegment);
  if (raw.some((s) => s === undefined)) return undefined;
  const rest = matchPrefix(raw as string[], cfg.collectionSegs);
  if (!rest || rest.length !== 3 || rest[1]!.toLowerCase() !== '_git') return undefined;
  return azurePair(rest[0]!, rest[2]!);
}

function decodeSegment(s: string): string | undefined {
  try { return decodeURIComponent(s); } catch { return undefined; }
}

// Extracts the post-org/post-collection path segments for an HTTP(S) Azure DevOps URL, plus the org when on services-default.
export function azureRest(u: URL, cfg: AzureConfig): { org?: string; rest: string[] } | undefined {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
  const raw = u.pathname.split('/').filter(Boolean).map(decodeSegment);
  if (raw.some((s) => s === undefined)) return undefined;
  const segs = raw as string[];
  const hostnameLower = u.hostname.toLowerCase();
  const vs = /^([a-z0-9-]+)\.visualstudio\.com$/i.exec(hostnameLower);

  if (cfg.kind === 'services-default') {
    if (hostnameLower === 'dev.azure.com' && segs.length >= 2) {
      return { org: segs[0]!, rest: segs.slice(1) };
    }
    if (vs?.[1]) {
      const rest = segs[0]?.toLowerCase() === 'defaultcollection' ? segs.slice(1) : segs;
      return { org: vs[1], rest };
    }
    return undefined;
  }
  if (cfg.kind === 'services-org' || cfg.kind === 'services-vs') {
    if (hostnameLower === 'dev.azure.com' && segs[0]?.toLowerCase() === cfg.org.toLowerCase()) {
      return { rest: segs.slice(1) };
    }
    if (vs?.[1]?.toLowerCase() === cfg.org.toLowerCase()) {
      const rest = segs[0]?.toLowerCase() === 'defaultcollection' ? segs.slice(1) : segs;
      return { rest };
    }
    return undefined;
  }
  // Azure DevOps Server: match host (with port if specified) and full collection path.
  if (u.host.toLowerCase() !== cfg.host) return undefined;
  const rest = matchPrefix(segs, cfg.collectionSegs);
  return rest ? { rest } : undefined;
}

// The project/repo or org/project/repo an Azure DevOps origin URL names, in the form AZURE_DEVOPS_ORG_URL asks for.
export function azureOrigin(url: string): string | undefined {
  const trimmed = url.trim();
  if (!trimmed || /[\p{Cc}\p{Cf}]/u.test(trimmed)) return undefined;
  let cfg: AzureConfig;
  try { cfg = azureConfig(); } catch { return undefined; }

  // SCP-style SSH: git@ssh.dev.azure.com:v3/org/project/repo or git@host:collection/project/_git/repo
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(trimmed);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    const [, host = '', path = ''] = scp;
    if (host.toLowerCase() === 'ssh.dev.azure.com') return parseSshServices(path, cfg);
    return parseSshServer(host, path, cfg);
  }

  let u: URL;
  try { u = new URL(trimmed); } catch { return undefined; }

  if (u.protocol === 'ssh:') {
    if (u.hostname.toLowerCase() === 'ssh.dev.azure.com') return parseSshServices(u.pathname, cfg);
    return parseSshServer(u.hostname, u.pathname, cfg);
  }

  const matched = azureRest(u, cfg);
  if (!matched) return undefined;
  const { org, rest } = matched;
  // Standard form: /{project}/_git/{repo}
  if (rest.length === 3 && rest[1]!.toLowerCase() === '_git') {
    return org !== undefined ? azureTriple(org, rest[0]!, rest[2]!) : azurePair(rest[0]!, rest[2]!);
  }
  // Short form when repo name equals project name: /_git/{project}
  if (rest.length === 2 && rest[0]!.toLowerCase() === '_git') {
    return org !== undefined ? azureTriple(org, rest[1]!, rest[1]!) : azurePair(rest[1]!, rest[1]!);
  }
  return undefined;
}

// A host name srt's allowedDomains takes, in lowercase: labels of letters, digits and -, a dot between them, a letter first in the last
// one, and srt's own wildcard, *., in front at most. No scheme, port, path or IP address.
export const HOST_NAME = /^(?=.{1,253}$)(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
