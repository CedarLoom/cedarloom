import type { Pages } from '../github-page.ts';

/** The pages the GitHub provider names for `repos`. */
export const githubPages = (...repos: readonly string[]): Pages =>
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
