// The issue providers (docs/decisions/0009-providers-by-capability.md): issues, their labels and comments, their events and timelines,
// and the issues that block one. GitHub, in github.mts beside this file, is the one implementation, which ISSUE_PROVIDERS lists for
// the registry. A repository is the repository provider's path (providers/repository/contract.mts). GitHub serves a pull request's
// comments and labels as its issue's: the label, comment, event and timeline operations take a pull request's number too. A GraphQL
// query of the caller's own shape, issues among its fields, goes through the repository provider's graphql. A <T> operation hands
// back GitHub's JSON, typed by the caller. One that takes jq shapes GitHub's answer with that gh filter, one JSON value per line. With cached, it reads by a conditional request, which
// a 304 answer, uncounted by GitHub, serves. Each operation throws the runner's error, with gh's stderr, on a failed call.
import type { HostedProvider } from '../../core/registry.mts';
import { GH_ENV } from '../repository/contract.mts';

// The issue providers by name: whether each is experimental, whether the guard refuses its owner steps (guarded), and the variables
// of its CLI.
export const ISSUE_PROVIDERS: Record<string, HostedProvider> = { github: { experimental: false, guarded: true, env: GH_ENV } };

// A pull request that closes an issue: its state is OPEN, CLOSED or MERGED; a fork's is cross-repository.
export type ClosingPullRequest = { number: number; state: string; headRefName: string; headRefOid: string; isCrossRepository: boolean };

// An issue's or pull request's label names and its newest 50 label additions, oldest first, each with the label as it is now
// (labelUpdatedAt: the label's last change, so a label renamed since shows its new name), when it was added and by whom (null: a
// deleted account).
export type LabelHistory = { labels: string[]; added: { label: string; labelUpdatedAt: string; at: string; actor: string | null }[] };

export type IssueProvider = {
  // The issues of repo in state, newest first, with the gh issue list fields; label and search (GitHub's search syntax) filter them,
  // limit caps them.
  list<T>(repo: string, filter: { state: 'open' | 'closed' | 'all'; label?: string; search?: string; limit: number }, fields: string): T[];
  // The issues and pull requests of repo updated after since (an ISO time), at most limit of them: each one's title, author and label names.
  updatedSince(repo: string, since: string, limit: number): { title: string; user: { login: string | null }; labels: string[] }[];
  // One issue with the gh issue view fields, and one issue or pull request as the REST API gives it.
  view<T>(repo: string, n: number, fields: string): T;
  read<T>(repo: string, n: number): T;
  // Its state, OPEN or CLOSED, its label names and the pull requests that close it, closed ones too; null for an issue that is deleted,
  // moved or no issue.
  closing(repo: string, n: number): { state: string; labels: string[]; closedBy: ClosingPullRequest[] } | null;
  // Its state, title, body, creation and last update (ISO times), label names and the first 50 pull requests that close it, without
  // closed ones, each with its state and whether it comes from a fork; null for an issue that is deleted, moved or no issue.
  issue(repo: string, n: number): { state: string; title: string; body: string; createdAt: string; updatedAt: string; labels: string[]; closedBy: { state: string; isCrossRepository: boolean }[] } | null;
  // In one read, the label history of each of items; null for an item the answer lacks, as one deleted. The read fails as a whole
  // only where it gives no answer.
  labelled(items: { repo: string; number: number }[]): (LabelHistory | null)[];
  // Its REST id, which the dependency calls take, and the body of its last comment, '' with none.
  id(repo: string, n: number): string;
  lastComment(repo: string, n: number): string;

  // Files an issue with labels and returns its link.
  create(repo: string, title: string, labels: string[], body: string): string;
  // Changes an issue's title, body, labels or milestone (null: none).
  edit(repo: string, n: number, change: { title?: string; body?: string; addLabels?: string[]; removeLabels?: string[]; milestone?: string | null }): void;
  // Closes an issue with a reason or as a duplicate of another, comment posted with the close; reopens one. canCloseAsDuplicate: whether
  // the close takes duplicateOf.
  close(repo: string, n: number, how: { reason?: string; duplicateOf?: number; comment?: string }): void;
  reopen(repo: string, n: number): void;
  canCloseAsDuplicate(): boolean;

  // Adds a label to an issue or pull request; repo gets the label where it has none of that name. Removes one, and throws an HTTP 404
  // where it has none. Creates a label in repo; force updates one of that name.
  addLabel(repo: string, n: number, name: string): void;
  removeLabel(repo: string, n: number, name: string): void;
  createLabel(repo: string, label: { name: string; description: string; color?: string }, force?: boolean): void;

  // The comments of an issue or pull request through jq; a comment on an issue and on a pull request, each returning its link.
  comments<T>(repo: string, n: number, jq: string, cached: boolean): T[];
  comment(repo: string, n: number, body: string): string;
  commentPullRequest(repo: string, n: number, body: string): string;
  // The events and the timeline of an issue or pull request through jq.
  events<T>(repo: string, n: number, jq: string, cached: boolean): T[];
  timeline<T>(repo: string, n: number, jq: string): T[];

  // The issues that block an issue through jq; a blocker added or removed by its REST id (id above).
  blockers<T>(repo: string, n: number, jq: string, cached: boolean): T[];
  addBlocker(repo: string, n: number, id: string): void;
  removeBlocker(repo: string, n: number, id: string): void;
};
