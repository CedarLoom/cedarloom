// The guard's refusal categories, which every judge names, and what a session does instead of each.
export const MERGE = 'a merge outside the merge path';
export const RELEASE = 'a release';
export const ADMIN = 'a GitHub admin operation';
export const TOKEN = 'a command that prints or changes the gh token';
export const UNREAD = 'a GraphQL query from a file or stdin, which the guard cannot read';
export const GIT_ALIAS = 'a git alias the guard cannot read: from an environment variable, or in a chain of aliases too long';
// Removals, which need the owner's consent unless the user config's allowRemovals is on: closing an issue as not planned or as a
// duplicate, deleting it, and an issue body edit that drops Done when items. BODY: a body edit the guard cannot show keeps them.
// LABEL: an owner's label set by a session: the consent label, unless allowRemovals is on, and the labels that accept a plan
// (plan.mts PLAN_ACCEPTED) and lift a task's usage caps (UNCAPPED), always.
export const REMOVAL = "a removal of an issue without the owner's consent (a close as not planned or as a duplicate, or a delete)";
export const BODY = 'an issue body edit that may drop Done when items';
export const LABEL = "a change that sets an owner's label";
export const CLI_MERGE = "cedarloom merge, the owner's merge of the pull requests they confirm";
export const CONSENT = 'cl:removal-ok';
export const PLAN_ACCEPTED = 'cl:plan-accepted';
export const UNCAPPED = 'cl:uncapped';
// What a session does instead of a refused call, by category.
export const NEXT: Record<string, string> = {
  [REMOVAL]: `Ask the owner: they close it on GitHub, or add the label ${CONSENT} to the issue; then \`gh issue close <n> -R <owner/repo> --reason "not planned"\` (or \`--duplicate-of <m>\`) alone passes. A duplicate passes once its canonical issue holds each of its Done when items, else its body, else its title.`,
  [BODY]: `Edit an issue body only as \`gh issue edit <n> -R <owner/repo> --body-file <absolute path>\` alone: it passes while the new body keeps as many Done when items, or the issue carries the owner's label ${CONSENT}.`,
  [LABEL]: `Only the owner sets ${CONSENT}, ${PLAN_ACCEPTED} and ${UNCAPPED}, on GitHub.`,
  [CLI_MERGE]: 'The owner runs `cedarloom merge` in a terminal: tell them which pull requests wait for it.',
};
// The mark the shell reader puts at the end of a word holding query= or "query" that a substitution or a parameter expansion
// outside single quotes fills in, so a judge counts that query as unread.
export const FILLED = '\0';
