/** The facts the navbar's repository widget shows. Each is absent when unknown. */
export interface RepoFacts {
  /** The release the site root is built from, which the build passes in. */
  tag?: string
  stars?: number
  forks?: number
}

/** The widget's own request, the build's `fetch` unless a test passes one. */
type Fetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * Stars and forks of a GitHub repository, read at build time so the site makes no request to
 * GitHub from the browser. Any failure (offline, rate limit, timeout) leaves them out and never
 * fails the build. `token` lifts the anonymous rate limit.
 */
export async function repoFacts(
  repo: string,
  token = process.env.GITHUB_TOKEN,
  request: Fetch = fetch,
): Promise<RepoFacts> {
  // `any`: the few fields read below are checked by type
  const info: any = await request(`https://api.github.com/repos/${repo}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    signal: AbortSignal.timeout(5000),
  })
    .then((response) => (response.ok ? response.json() : undefined))
    .catch(() => undefined)
  const facts: RepoFacts = {}
  if (typeof info?.stargazers_count === 'number') facts.stars = info.stargazers_count
  if (typeof info?.forks_count === 'number') facts.forks = info.forks_count
  return facts
}
