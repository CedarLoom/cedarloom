// An issue as cedarloom answer reads it again before it posts the owner's choice (packages/contracts/src/tracker.mts questionRead), built from the issue
// provider's own operations; GitHub's provider reads it in one GraphQL call instead. The trust rules are packages/shared/src/question.mts's: a post
// can be the question only when its author is the viewer. Some hosts name only the last editor of a post, so an edited post names no
// author here, whoever edited it.
import { byAgent } from '@cedarloom/shared/thread';
import type { IssuePost, IssueProvider, QuestionRead } from '@cedarloom/contracts/tracker';

// A login the host named; a host that names none is not logged in.
export const named = (login: string | null | undefined, host: string): string => {
  if (!login) throw new Error(`${host} names no authenticated user`);
  return login;
};

export function questionReadOf(issues: Pick<IssueProvider, 'login' | 'viewerPermission' | 'read' | 'comments' | 'events'>): IssueProvider['questionRead'] {
  return (repo, n, label) => {
    const viewer = issues.login(repo);
    const item = issues.read(repo, n, true);
    if (item.pullRequest) throw new Error(`${repo}#${n}: a pull request, whose questions are read on GitHub`);
    const same = (name: string | null) => name?.toLowerCase() === label.toLowerCase();
    let labelled: string | null = null;
    let unlabelled: string | null = null;
    for (const e of issues.events(repo, n, false)) {
      if (!same(e.label)) continue;
      if (e.event === 'labeled' && (labelled === null || Date.parse(e.at) > Date.parse(labelled))) labelled = e.at;
      if (e.event === 'unlabeled' && (unlabelled === null || Date.parse(e.at) > Date.parse(unlabelled))) unlabelled = e.at;
    }
    const post = (p: IssuePost) => ({
      id: p.url,
      url: p.url,
      author: p.editors.length === 0 ? p.author : null,
      association: p.association,
      body: p.body,
      at: p.at,
    });
    // An edited post is a plain text: it counts as a reply, never as the question.
    const asText = (p: IssuePost) => { const out = post(p); return out.author === null && byAgent(p.body) ? { ...out, body: '' } : out; };
    return {
      repo: item.repo,
      viewer,
      viewerPermission: issues.viewerPermission(item.repo) || null,
      kind: 'Issue',
      state: item.state,
      labels: item.labels.map((l) => l.name),
      needsHuman: { label, labelled, unlabelled },
      issue: asText(item),
      comments: issues.comments(item.repo, item.number, false).map(asText),
      reviews: [],
    } satisfies QuestionRead;
  };
}
