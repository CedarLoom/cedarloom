import { join, resolve } from 'node:path';
import {
  type Finding,
  LONGEST_NAME,
  type Refusal,
  WorkflowName,
  type WorkflowList,
  type WorkflowShown,
  type WorkflowSource,
} from '@cedarloom/core';
import { z } from 'zod';
import {
  definitionBytes,
  definitionFileNames,
  isListed,
  jsonWithin,
  PROJECT_FOLDER,
  SHIPPED_FOLDER,
} from './definition-files.ts';
import { locatePlugin } from './plugin-locator.ts';
import { type ClaudeDirInputs, pluginsRoot } from './plugins-root.ts';
import { sha256 } from './project-files.ts';

export interface WorkflowsRequest extends ClaudeDirInputs {
  /** The --plugin-root folder, relative to cwd or absolute, or null to locate the installed plugin. */
  pluginRoot: string | null;
}

/** What a workflows verb found: its result, or the refusals that stopped it; findings either way. */
export interface Answer<T> {
  result: T | null;
  findings: Finding[];
  refusals: Refusal[];
}

/** Where a source's definitions are read: the folder below base, and the path a result shows for a file in it. */
interface Place {
  source: WorkflowSource;
  base: string;
  folder: string;
  shown: (path: string) => string;
}

const stopped = <T>(refusals: Refusal[], findings: Finding[] = []): Answer<T> => ({
  result: null,
  findings,
  refusals,
});
const notJson = (path: string): Refusal => ({ code: 'definition.not-json', params: { path } });
const Described = z.object({ description: z.string() });

const projectPlace = (project: string): Place => ({
  source: 'project',
  base: project,
  folder: PROJECT_FOLDER,
  shown: (path) => path,
});
// Shipped definitions show by their absolute path, as they lie outside the project.
const shippedPlace = (root: string): Place => ({
  source: 'shipped',
  base: root,
  folder: SHIPPED_FOLDER,
  shown: (path) => join(root, path),
});

// The located plugin's shipped definitions, or null when there is no usable plugin; the locator's findings either way.
const pluginPlace = (request: WorkflowsRequest, project: string): { place: Place | null; findings: Finding[] } => {
  const override = request.pluginRoot === null ? null : resolve(request.cwd, request.pluginRoot);
  const located = locatePlugin({ pluginsRoot: pluginsRoot(request), cwd: request.cwd, project, override });
  return { place: located.plugin === null ? null : shippedPlace(located.plugin.root), findings: located.findings };
};

// A verb that needs the plugin stops on the locator's errors; its other findings say which folder was tried.
const stoppedOn = <T>(findings: Finding[]): Answer<T> =>
  stopped(
    findings.flatMap(({ code, params, severity }) => (severity === 'error' ? [{ code, params }] : [])),
    findings.filter(({ severity }) => severity !== 'error'),
  );

const invalidName = (names: readonly string[]): Refusal | undefined => {
  const name = names.find((each) => !WorkflowName.safeParse(each).success);
  return name === undefined ? undefined : { code: 'workflow.name-invalid', params: { name, longest: LONGEST_NAME } };
};

const descriptionOf = (bytes: Buffer | 'absent' | 'unreadable'): string | null => {
  if (typeof bytes === 'string') return null;
  try {
    const described = Described.safeParse(JSON.parse(bytes.toString('utf8')));
    return described.success ? described.data.description : null;
  } catch {
    return null;
  }
};

const listed = (place: Place): { workflows: WorkflowList['workflows']; findings: Finding[] } => {
  const files = definitionFileNames(place.base, place.folder);
  if (files === 'unreadable') {
    const finding: Finding = { ...notJson(place.shown(place.folder)), severity: 'error' };
    return { workflows: [], findings: [finding] };
  }
  const read = files.map((file) => {
    const path = `${place.folder}/${file}`;
    return { file, path: place.shown(path), bytes: definitionBytes(place.base, path) };
  });
  const workflows = read.map(({ file, path, bytes }) => {
    const description = descriptionOf(bytes);
    return { name: file.slice(0, -'.json'.length), source: place.source, path, description };
  });
  // A file named outside the name form is listed, but no verb takes its name.
  const misnamed = workflows.flatMap(({ name }): Finding[] => {
    const invalid = invalidName([name]);
    return invalid === undefined ? [] : [{ ...invalid, severity: 'warning' }];
  });
  const unreadable = read.flatMap(({ path, bytes }): Finding[] =>
    bytes === 'unreadable' ? [{ ...notJson(path), severity: 'error' }] : [],
  );
  return { workflows, findings: [...misnamed, ...unreadable] };
};

/** The shipped definitions of the located plugin and the project's own; without a usable plugin, the project's alone. */
export const listWorkflows = (request: WorkflowsRequest & { root: string }): Answer<WorkflowList> => {
  const project = request.root;
  const plugin = pluginPlace(request, project);
  const shipped = plugin.place === null ? { workflows: [], findings: [] } : listed(plugin.place);
  const own = listed(projectPlace(project));
  return {
    result: { workflows: [...shipped.workflows, ...own.workflows] },
    findings: [...plugin.findings, ...shipped.findings, ...own.findings],
    refusals: [],
  };
};

/** One definition with its hash, read only. */
export const showWorkflow = (
  request: WorkflowsRequest & { root: string },
  name: string,
  shipped: boolean,
): Answer<WorkflowShown> => {
  const invalid = invalidName([name]);
  if (invalid !== undefined) return stopped([invalid]);
  const project = request.root;
  // A project definition needs no plugin, so the plugin is located only for a shipped one.
  const { place, findings } = shipped ? pluginPlace(request, project) : { place: projectPlace(project), findings: [] };
  if (place === null) return stoppedOn(findings);
  const path = `${place.folder}/${name}.json`;
  const bytes = isListed(place.base, path) ? definitionBytes(place.base, path) : 'absent';
  if (bytes === 'absent')
    return stopped([{ code: 'definition.not-found', params: { name, source: place.source } }], findings);
  if (bytes === 'unreadable') return stopped([notJson(place.shown(path))], findings);
  const definition = jsonWithin(bytes.toString('utf8'));
  if (definition === undefined) return stopped([notJson(place.shown(path))], findings);
  const result = { name, source: place.source, path: place.shown(path), hash: sha256(bytes), definition };
  return { result, findings, refusals: [] };
};
