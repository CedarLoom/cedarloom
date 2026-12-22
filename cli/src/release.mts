// The latest release of CedarLoom.
import { REPO_SOURCE } from './plugin.mts';

// The tag of the newest CedarLoom release, from GitHub's REST API without a login, as the plugin is released there whatever host the
// user's repositories are on: within limit ms, a failure thrown.
export async function releasedTag(limit: number): Promise<string> {
  const answer = await fetch(`https://api.github.com/repos/${REPO_SOURCE}/releases/latest`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(limit) });
  if (!answer.ok) throw new Error(`the latest release of ${REPO_SOURCE} not read: HTTP ${answer.status}`);
  const tag = ((await answer.json()) as { tag_name?: unknown } | null)?.tag_name;
  if (typeof tag !== 'string') throw new Error(`the latest release of ${REPO_SOURCE} names no tag`);
  return tag;
}
