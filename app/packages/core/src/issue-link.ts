import { APP_REPO_URL } from './cli-compat.ts';
import type { Params } from './finding.ts';

/** What every report names: versions, the system and the watcher's state, never a repository, path or account. */
export interface IssueInfo {
  app: string;
  cli: string;
  os: string;
  watcher?: string;
}

/** A document the app could not read: the params of its `command.shape` refusal, and the route pattern of the page. */
export interface ShapeFailure {
  params: Params;
  page: string;
}

// The first words whose second word is a subcommand; after any other it may be a value.
const GROUPS = new Set([
  'attention',
  'bench',
  'config',
  'ext',
  'flow',
  'gate',
  'model',
  'proposals',
  'run',
  'search',
  'triggers',
  'watch',
]);

// A command line without the values it holds: its program, its subcommand and its flag names, each flag once.
// shortcut: a word of a value that reads as a flag, such as `--word` in a free text, stays; take the argument list instead of the
// line once a document read passes free text.
const withoutValues = (line: string): string => {
  const words = line.split(' ');
  const named = words.slice(0, GROUPS.has(words[1] ?? '') ? 3 : 2);
  const flags = words.filter((word) => /^--[a-z-]+$/.test(word));
  return [...new Set([...named.filter((word) => /^[a-z-]+$/.test(word)), ...flags])].join(' ');
};

// The form's fields for a document of another shape, in English as the repository's issues are.
const shapeFields = ({ params, page }: ShapeFailure): Record<string, string> => {
  const command = withoutValues(String(params['command']));
  const field = String(params['field']);
  return {
    title: `fix(app): the app cannot read ${field} of ${command}`,
    plain: `The app shows an error in place of data, since it cannot read what \`${command}\` printed.`,
    steps: `1. Open the page \`${page}\` of the app, which runs \`${command}\`.`,
    expected: `\`${field}\`: ${String(params['expected'])}`,
    actual: `\`${field}\`: ${String(params['received'])}`,
    done: `- The app reads \`${field}\` of \`${command}\`. Check: open \`${page}\` in the app`,
  };
};

/**
 * A new issue of the app's repository on GitHub with the fields of its bug form (bug.yml of CedarLoom/.github) filled in, which the
 * person reads there and sends. No `labels`: GitHub answers 404 to a person who may not set them.
 */
export const issueUrl = ({ app, cli, os, watcher }: IssueInfo, failure?: ShapeFailure): string => {
  const program = failure?.params['program'];
  const environment = [
    `- App: ${app}`,
    `- CedarLoom: ${cli}`,
    ...(program === undefined || program === 'cedarloom'
      ? []
      : [`- ${String(program)}: ${String(failure?.params['version'] ?? 'unknown')}`]),
    `- OS: ${os}`,
    ...(watcher === undefined ? [] : [`- Watcher: ${watcher}`]),
  ];
  const fields = {
    template: 'bug.yml',
    ...(failure === undefined ? {} : shapeFields(failure)),
    version: app,
    environment: environment.join('\n'),
  };
  const query = Object.entries(fields).map(([id, value]) => `${id}=${encodeURIComponent(value)}`);
  return `${APP_REPO_URL}/issues/new?${query.join('&')}`;
};
