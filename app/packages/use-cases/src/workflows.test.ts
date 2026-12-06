import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { definitionFindings } from './definition-checks.ts';
import { fresh } from './test-fixtures.ts';
import { listWorkflows, showWorkflow } from './workflows.ts';

const folder = (): string => realpathSync(fresh());

const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

// A project with a plugin root whose generator accepts every definition and writes nothing; what the doctor refuses
// in it.
const setup = () => {
  const project = folder();
  mkdirSync(join(project, '.git'));
  const plugin = folder();
  put(join(plugin, 'generator', 'generate.mjs'), "console.log('[]');\n");
  mkdirSync(join(plugin, 'definitions'));
  const request = { cwd: project, env: {}, home: folder(), pluginRoot: plugin };
  const define = (file: string, text: string) => put(join(project, '.cedarloom', 'workflows', file), text);
  const doctor = () =>
    definitionFindings({ project, root: plugin, temp: folder(), timeoutMs: 20_000, env: {} }).definitions.map(
      ({ code, params }) => ({ code, params }),
    );
  return { project, request, define, doctor };
};

const mismatch = (file: string, name: string) => ({
  code: 'definition.name-mismatch',
  params: { file: `.cedarloom/workflows/${file}`, name },
});

it('finds Build.json by no other spelling and refuses its name alike in show and the doctor, where the volume folds case', ({
  skip,
}) => {
  const { project, request, define, doctor } = setup();
  define('Build.json', '{ "name": "build" }');
  if (!existsSync(join(project, '.cedarloom', 'workflows', 'build.json'))) skip('this volume tells the cases apart');
  const notFound = { code: 'definition.not-found', params: { name: 'build', source: 'project' } };
  expect([showWorkflow({ ...request, root: project }, 'build', false).refusals, doctor()]).toEqual([
    [notFound],
    [mismatch('Build.json', 'build')],
  ]);
});

it('lists a definition named outside the name form with a workflow.name-invalid warning', () => {
  const { project, define, request } = setup();
  define('Release_Flow.json', '{ "name": "Release_Flow" }');
  const listed = listWorkflows({ ...request, root: project });
  expect(listed.result).toMatchObject({ workflows: [{ name: 'Release_Flow', source: 'project' }] });
  expect(listed.findings.filter(({ code }) => code.startsWith('workflow.'))).toEqual([
    { code: 'workflow.name-invalid', severity: 'warning', params: { name: 'Release_Flow', longest: 166 } },
  ]);
});
