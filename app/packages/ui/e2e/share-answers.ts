import type { Request } from '@playwright/test';
import type { Answers } from './fixtures.ts';
import { extensionFixture, projectAnswers, settingsRead, topicReads } from './view-fixtures.ts';

const REPO = 'acme/app';
const ENTRY = ['repos', REPO];

type Held = Record<string, unknown>;
const isHeld = (value: unknown): value is Held => typeof value === 'object' && value !== null;
// `from` with `value` at the path, null for none.
const withAt = (from: Held, [key = '', ...rest]: string[], value: unknown): Held => {
  const { [key]: held, ...others } = from;
  const next = rest.length === 0 ? value : withAt(isHeld(held) ? held : {}, rest, value);
  return next === null ? others : { ...others, [key]: next };
};

// The fixture's settings of a project, each of the entry of acme/app, or of its cedarloom.json where that sets `limits`.
const projectOf = (own: Held, { limits }: Held): Held => {
  const site = extensionFixture('project.json');
  if (!isHeld(site) || !isHeld(site['settings'])) throw new Error('project.json holds no settings');
  const settings = Object.entries(site['settings']).map(([name, setting]) => {
    const nested = name.split('.').reduce<unknown>((at, key) => (isHeld(at) ? at[key] : undefined), own);
    const [held, narrowed] = [nested, isHeld(limits) ? limits[name] : undefined];
    return [
      name,
      {
        ...(isHeld(setting) ? setting : {}),
        key: [...ENTRY, name],
        ...(held !== undefined && { value: held, layer: 'local' }),
        ...(narrowed !== undefined && { value: narrowed, layer: 'project' }),
      },
    ];
  });
  return { ...site, repo: REPO, settings: Object.fromEntries(settings) };
};

/**
 * The answers of the pages of acme/app, whose user set a limit cedarloom.json can hold, one that is looser than the default and
 * one the file never holds; without a local copy unless `cloned`. Each change is `sent` and holds in the configs; `commit` and
 * `merge` do so with the file.
 */
export const shareAnswers = ({ cloned = true } = {}) => {
  const sent: unknown[] = [];
  let own: Held = { maxWorkers: 3, maxOpenPullRequests: 40, maxTokensPerWeek: 5_000_000 };
  let file: Held = {};
  let committed: Held = {};
  let merged: Held = {};
  const read = () => ({
    ...settingsRead,
    repo: cloned ? REPO : null,
    values: { ...settingsRead.values, user: { repos: { [REPO]: own } }, local: {}, project: file },
  });
  const bodyOf = (request: Request): Held => {
    const body: unknown = request.postDataJSON();
    sent.push(body);
    return isHeld(body) ? body : {};
  };
  const answers: Answers = {
    ...projectAnswers,
    ...topicReads,
    'GET /api/settings/overrides': () => [200, { overrides: [], findings: [] }],
    'GET /api/watcher/repos': () => [
      200,
      { repos: [{ repo: REPO, workMode: 'active', clone: cloned ? '/work/app' : null }], findings: [] },
    ],
    'GET /api/projects/settings': () => [200, projectOf(own, file)],
    'POST /api/projects/setting': (request) => {
      const { setting, value } = bodyOf(request);
      own = withAt(own, String(setting).split('.'), value);
      return [200, { saved: true }];
    },
    'GET /api/settings': () => [200, read()],
    'GET /api/settings/file': () => [200, { committed, merged }],
    'POST /api/settings': (request) => {
      const { path, value } = bodyOf(request);
      file = withAt(file, Array.isArray(path) ? path.map(String) : [], value);
      return [200, read()];
    },
  };
  return {
    answers,
    sent,
    commit: () => {
      committed = file;
    },
    merge: () => {
      merged = file;
    },
  };
};
