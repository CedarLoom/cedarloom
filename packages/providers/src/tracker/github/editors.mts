// Who edited a GitHub text. REST names no editor, so GraphQL is asked, and only for the texts that may have been edited.
import { type Editor, type Post, UNKNOWN_EDITOR } from '@cedarloom/contracts/tracker';

export type Actor = { __typename?: string; login?: string | null };
// An actor's login as REST writes it, a bot's as <slug>[bot]; null for a deleted account.
export const actorLogin = (actor: Actor | null | undefined): string | null => {
  if (!actor || typeof actor.login !== 'string' || !actor.login) return null;
  return actor['__typename'] === 'Bot' && !actor.login.endsWith('[bot]') ? `${actor.login}[bot]` : actor.login;
};

// A text's edits in GraphQL, and its editors in them: unknown where the answer names no edits or is cut short.
export const EDITS = 'userContentEdits(first: 100) { pageInfo { hasNextPage } nodes { editor { __typename login } } }';
export type Edits = { pageInfo: { hasNextPage: boolean }; nodes: ({ editor: Actor | null } | null)[] } | null | undefined;
export const editorsIn = (edits: Edits): Editor[] => (!edits || edits.pageInfo.hasNextPage ? [UNKNOWN_EDITOR] : edits.nodes.map((e) => ({ author: actorLogin(e?.editor), association: 'NONE' })));
// An issue's or pull request's edits, its title's too, and their editors.
export const ITEM_EDITS = `${EDITS} timelineItems(itemTypes: [RENAMED_TITLE_EVENT], first: 100) { pageInfo { hasNextPage } nodes { ... on RenamedTitleEvent { actor { __typename login } } } }`;
export type ItemEdits = { userContentEdits?: Edits; timelineItems?: { pageInfo: { hasNextPage: boolean }; nodes: ({ actor: Actor | null } | null)[] } | null };
export const itemEditors = (item: ItemEdits | null | undefined): Editor[] => {
  const renames = item?.timelineItems;
  return !renames || renames.pageInfo.hasNextPage ? [UNKNOWN_EDITOR] : [...editorsIn(item.userContentEdits), ...renames.nodes.map((e) => ({ author: actorLogin(e?.actor), association: 'NONE' }))];
};

// The most nodes GitHub takes in one call.
const NODES = 100;
// The editors of the comments and reviews of these node ids; unknown for one the answer lacks. A failed call throws, as a failed read does.
export function editorsOf(gh: (...args: string[]) => string, ids: string[]): Map<string, Editor[]> {
  const found = new Map<string, Editor[]>();
  for (let i = 0; i < ids.length; i += NODES) {
    const part = ids.slice(i, i + NODES);
    const answer = JSON.parse(gh('api', 'graphql', '-f', `query=query { nodes(ids: ${JSON.stringify(part)}) { ... on Comment { ${EDITS} } } }`)) as { data?: { nodes?: ({ userContentEdits?: Edits } | null)[] } | null };
    part.forEach((id, j) => found.set(id, editorsIn(answer.data?.nodes?.[j]?.userContentEdits)));
  }
  return found;
}

// The jq fields of a REST text from which attributed reads its editors: its node, and whether it may have been edited (edited, a jq condition).
export const NODE = (edited: string) => `node: .node_id, edited: (${edited})`;
export const CHANGED = '.updated_at != .created_at';
// REST texts read with NODE, as posts with their editors.
export function attributed<T extends { node: string; edited: boolean }>(gh: (...args: string[]) => string, texts: T[]): (Omit<T, 'node' | 'edited'> & Pick<Post, 'editors'>)[] {
  const editors = editorsOf(gh, texts.filter((t) => t.edited).map((t) => t.node));
  return texts.map(({ node, edited, ...text }) => ({ ...text, editors: edited ? editors.get(node) ?? [UNKNOWN_EDITOR] : [] }));
}
