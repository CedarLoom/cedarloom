// An issue as cedarloom answer reads it again before it posts the owner's choice (contract.mts questionRead), built from the issue
// provider's own operations; GitHub's provider reads it in one GraphQL call instead. The trust rules are core/question.mts's: a post
// can be the question only when its author is the viewer, so a post that anyone but the viewer edited names no author here.
import { byAgent } from '../../core/thread.mts';
import type { IssuePost, IssueProvider, QuestionRead } from './contract.mts';

export function questionReadOf(issues: Pick<IssueProvider, 'login' | 'viewerPermission' | 'read' | 'comments' | 'events'>): IssueProvider['questionRead'] {
  return (repo, n, label) => {
    const viewer = issues.login(repo);
    const item = issues.read(repo, n, true);
    const same = (name: string | null) => name?.toLowerCase() === label.toLowerCase();
    let labelled: string | null = null;
    let unlabelled: string | null = null;
    for (const e of issues.events(repo, n, false)) {
      if (!same(e.label)) continue;
      if (e.event === 'labeled' && (labelled === null || e.at > labelled)) labelled = e.at;
      if (e.event === 'unlabeled' && (unlabelled === null || e.at > unlabelled)) unlabelled = e.at;
    }
    const post = (p: IssuePost) => ({
      id: p.url,
      url: p.url,
      author: p.author !== null && p.editors.every((e) => e.author?.toLowerCase() === viewer.toLowerCase()) ? p.author : null,
      association: p.association,
      body: p.body,
      at: p.at,
    });
    // An edit by another account leaves the post a plain text: it counts as a reply, never as the question.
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
      comments: issues.comments(item.repo, n, false).map(asText),
      reviews: [],
    } satisfies QuestionRead;
  };
}
