// Whose text of an issue counts, and whose label: the one rule for every start, step and brief that reads an issue of a repository's own or an outside tracker.
import { type Editor, type Post, UNNAMED_WRITER } from '@cedarloom/contracts/tracker';
import { authorLogin, trusts } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';
import { fromOutside, OUTSIDE_LINE } from '@cedarloom/shared/thread';
import { workerTools } from '@cedarloom/providers/session/registry';
import { type Config, labelsOf, message } from './common.mts';

// An issue's text as a run takes it.
export type IssueText = { title: string; body: string };

// A post with the outside line (packages/shared/src/thread.mts) passes none of the questions about a post, whoever wrote or edited it.
export type IssueTrust = {
  // Whether the author of a post, an issue or a comment, counts, whoever edited it.
  author: (post: Post) => boolean;
  // Whether every account that edited the post, an issue's title too, counts; one the tracker cannot name does only as UNNAMED_WRITER, where
  // the author counts, as the edit may be the author's: in repo's own tracker, or where the issue still has the text of started.
  edits: (post: Post) => boolean;
  // Whether the post counts: its author and every editor do.
  counts: (post: Post) => boolean;
  // Whether a post that counts is a person's who may answer the watcher's question: one with write access, not one trustedAuthors alone
  // lists, but on a tracker whose accounts are no logins of the repository, where only trustedAuthors tells. The App's bot answers nothing,
  // not by an edit either.
  answers: (post: Post) => boolean;
  // Whether an account counts that added a label which starts work: as answers asks of an author.
  labels: (login: string | null) => boolean;
  // Whether an account other than the App's bot counts: trustedAuthors, or write access where the tracker's accounts are the repository's.
  account: (login: string | null) => boolean;
  // Whether the issue does not count while the App bot login is unread, and a bot wrote or edited it: it may be the App's, so the issue
  // waits for the next poll.
  waits: (item: Post) => boolean;
};

// The rule for the issues of home, repo itself or an outside tracker whose issues build in repo: trustedAuthors count, and in repo's own
// tracker its owner and the accounts with write access to it (writes). An outside tracker's owners and admins own nothing here, and its
// accounts are no logins of repo, as those of an own tracker on another host than the repository's are not. The App's bot (appBot,
// undefined while unread) posts in a repository's own GitHub tracker only. started: the title and body that counted as the issue's run
// started (runs/facts.mts startedText): on Forgejo a label, the watcher's own claim too, looks like an edit.
export function issueTrust({ repo, home, cfg: { trustedAuthors, providers }, appBot, writes, started }: {
  repo: string; home: string; cfg: Pick<Config, 'trustedAuthors' | 'providers'>; appBot?: string | null | undefined; writes: (login: string | undefined) => boolean; started?: IssueText | null | undefined;
}): IssueTrust {
  const inside = sameRepo(home, repo) && providers.issues === providers.repository, github = inside && providers.issues === 'github';
  const ruleOf = (authors: string[]) => trusts({ trustedAuthors: authors }, inside ? writes : () => false);
  const listed = ruleOf(trustedAuthors), rule = github && appBot ? ruleOf([...trustedAuthors, appBot]) : listed;
  const person = inside ? ruleOf([]) : (p: Editor) => listed({ ...p, association: 'NONE' });
  // No tracker says how an editor or a label's adder is tied to the repository, so its host is asked for their access.
  const named = (e: Editor): Editor => ({ author: e.author, association: inside ? 'COLLABORATOR' : 'NONE' });
  const author = (post: Post) => !fromOutside(post.body) && rule(inside ? post : { ...post, association: 'NONE' });
  const account = (e: Editor) => listed(named(e));
  const unnamedWriter = (e: Editor) => e.author === null && e.association === UNNAMED_WRITER.association;
  const asStarted = (post: Post & { title?: string }) => !!started && post.title === started.title && post.body === started.body;
  const edits = (post: Post) => !fromOutside(post.body) && post.editors.every((e) => (unnamedWriter(e) && (inside || asStarted(post)) ? author(post) : rule(named(e))));
  const counts = (post: Post) => author(post) && edits(post);
  return {
    author,
    edits,
    counts,
    answers: (post) => !fromOutside(post.body) && person(post) && post.editors.every(account),
    labels: (login) => person(named({ author: login, association: 'NONE' })),
    account: (login) => account({ author: login, association: 'NONE' }),
    waits: (item) => github && appBot === undefined && !fromOutside(item.body) && !counts(item) && [item, ...item.editors].some((a) => authorLogin(a.author).endsWith('[bot]')),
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
// The same for an issue with the outside line.
export const OUTSIDE = `it holds the line \`${OUTSIDE_LINE}\`, so its text is another service's and does not count, whoever wrote or edited it, until you read it and remove the line yourself, which no agent may do for you`;
export const uncounted = (item: Pick<Post, 'body'>) => (fromOutside(item.body) ? OUTSIDE : UNTRUSTED);
// Why a label does not count (labels, account), after its adder's login.
export const NO_LABELER = 'whose labels do not count: it has no write access to the repository or, where its tracker is on another host, is not in `trustedAuthors`';
// How the owner starts an issue whose text does not count, for the comment that hands it over: again adds it once more.
export const startAnyway = (home: string, item: Post, again: string) => `To start it all the same, work on it in a session of your own${[item, ...item.editors].some((a) => a.author === null) ? ': the tracker does not name each account that wrote or edited it' : `, or, if you trust each account that wrote or edited it, list them in \`trustedAuthors\`, remove \`${labelsOf(home).needsHuman}\` and ${again}`}.`;
