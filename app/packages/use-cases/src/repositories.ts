import { z } from 'zod';
import type { Exec, Output, Runner } from './process-output.ts';

export interface RepositoriesRequest {
  exec: Exec;
  cwd: string;
  /** owner/repo names; none reads the repository of the working folder. */
  repositories: readonly string[];
}

const NAME = /^[\w.-]+\/[\w.-]+$/;
const Viewed = z.object({ nameWithOwner: z.string().regex(NAME) });

/** The named repositories, each checked, or the one gh resolves for the working folder. */
export const repositoriesOf = (run: Runner, repositories: readonly string[]): Output<string[]> => {
  const invalid = repositories.find((name) => !NAME.test(name));
  if (invalid !== undefined) return { refusal: { code: 'repository.invalid', params: { repository: invalid } } };
  if (repositories.length > 0) return { value: [...new Set(repositories)] };
  const viewed = run.json('gh', ['repo', 'view', '--json', 'nameWithOwner'], Viewed);
  return 'refusal' in viewed ? viewed : { value: [viewed.value.nameWithOwner] };
};
