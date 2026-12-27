import type { RepoPages } from '@cedarloom/core';

/** The pages the GitHub provider names for `repos`. */
export const githubPages = (...repos: readonly string[]): RepoPages =>
  Object.fromEntries(
    repos.map((repo) => {
      const repository = `https://github.com/${repo}`;
      const issue = `${repository}/issues/{number}`;
      return [
        repo,
        {
          repository,
          issue,
          pullRequest: `${repository}/pull/{number}`,
          item: issue,
          commit: `${repository}/commit/{sha}`,
          rules: `${repository}/settings/rules`,
        },
      ];
    }),
  );
