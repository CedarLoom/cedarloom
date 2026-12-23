// Whose text of an issue counts: the one rule for every start, step and brief that reads an issue of a repository's own or an outside tracker.
import type { Editor, IssuePost, Post } from '@cedarloom/contracts/tracker';
import { authorLogin, trusts } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';
import { workerTools } from '@cedarloom/providers/session/registry';
import { type Config, labelsOf, message } from './common.mts';

type Comment = Post & { editors?: Editor[] };
export type IssueTrust = {
  // Whether every account that edited the issue's title or body counts; one the tracker cannot name never does.
  edits: (item: IssuePost) => boolean;
  // Whether the issue's title and body count: its author's and every editor's do.
  issue: (item: IssuePost) => boolean;
  // Whether a post by itself counts: a comment, or in the repository's own tracker an issue by its author alone.
  post: (post: Comment) => boolean;
  // Whether the issue does not count while the App bot login is unread, and a bot wrote or edited it: it may be the App's, so the issue
  // waits for the next poll.
  waits: (item: IssuePost) => boolean;
};

// The rule for the issues of home, repo itself or an outside tracker whose issues build in repo: trustedAuthors count, and in repo's own
// tracker its owner and the accounts with write access to it (writes). An outside tracker's owners and admins own nothing here, and its
// accounts are no logins of repo, as those of an own tracker on another host than the repository's are not. The App's bot (appBot,
// undefined while unread) posts in a repository's own GitHub tracker only.
export function issueTrust({ repo, home, cfg: { trustedAuthors, providers }, appBot, writes }: {
  repo: string; home: string; cfg: Pick<Config, 'trustedAuthors' | 'providers'>; appBot?: string | null | undefined; writes: (login: string | undefined) => boolean;
}): IssueTrust {
  const inside = sameRepo(home, repo) && providers.issues === providers.repository, github = inside && providers.issues === 'github';
  const counts = trusts({ trustedAuthors: github && appBot ? [...trustedAuthors, appBot] : trustedAuthors }, inside ? writes : () => false);
  const outsider = (account: Editor) => counts({ ...account, association: 'NONE' });
  // No tracker says how an editor is tied to the repository, so its host is asked for their access.
  const editor = (e: Editor) => counts({ ...e, association: inside ? 'COLLABORATOR' : 'NONE' });
  const author = inside ? counts : outsider;
  const edits = (item: IssuePost) => item.editors.every(editor);
  const issue = (item: IssuePost) => author(item) && edits(item);
  return {
    edits,
    issue,
    post: (post) => author(post) && (inside || (post.editors?.every(outsider) ?? false)),
    waits: (item) => github && appBot === undefined && !issue(item) && [item, ...item.editors].some((a) => authorLogin(a.author).endsWith('[bot]')),
  };
}

// The App bot's login for a command run by hand, as the watcher's poll reads it (resolveAppBot): null without an App or on another host, undefined,
// with a line on stderr, where it was not read.
export function appBotOf({ providers }: Pick<Config, 'providers'>): string | null | undefined {
  if (providers.issues !== 'github' || providers.repository !== 'github') return null;
  try {
    const app = workerTools.configuredApp();
    return app ? workerTools.appBotLogin(app) : null;
  } catch (e) {
    console.error(`the GitHub App bot login was not read: ${message(e)}`);
    return undefined;
  }
}

// Why an issue whose text does not count goes no further, and what its owner can do.
export const UNTRUSTED = 'its title and body are not by trusted accounts alone; work on it in a session of your own, or list the accounts you trust in `trustedAuthors`';
// How the owner starts an issue whose text does not count, for the comment that hands it over: again adds it once more.
export const startAnyway = (home: string, item: IssuePost, again: string) => `To start it all the same, work on it in a session of your own${[item, ...item.editors].some((a) => a.author === null) ? ': the tracker does not name each account that wrote or edited it' : `, or, if you trust each account that wrote or edited it, list them in \`trustedAuthors\`, remove \`${labelsOf(home).needsHuman}\` and ${again}`}.`;
