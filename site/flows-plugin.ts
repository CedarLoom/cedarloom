import {execFileSync} from 'node:child_process';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {LoadContext, Plugin} from '@docusaurus/types';
import type {FlowFacts} from './scripts/flow-facts.mts';

// Reads what the flow picker shows from the shipped flows, the gates and the autonomy levels the watcher runs by, so the page cannot drift from them.
export default function flowsPlugin(context: LoadContext): Plugin<FlowFacts> {
  const script = join(context.siteDir, 'scripts/flow-facts.mts');
  const root = resolve(context.siteDir, '..');
  return {
    name: 'cedarloom-flows',
    async loadContent() {
      // A process of its own: Docusaurus loads modules as CommonJS, which has no import.meta.
      const print = 'process.stdout.write(JSON.stringify((await import(process.argv[1])).flowFacts()))';
      return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', print, pathToFileURL(script).href], {encoding: 'utf8'})) as FlowFacts;
    },
    contentLoaded({content, actions}) {
      actions.setGlobalData(content);
    },
    getPathsToWatch() {
      return [script, join(root, 'plugins/cedarloom/skills/workflow/assets/flows/*.json'), join(root, 'packages/config/src/flow-gates.mts'), join(root, 'packages/config/src/gates.mts'), join(root, 'packages/shared/src/ranks.mts')];
    },
  };
}
