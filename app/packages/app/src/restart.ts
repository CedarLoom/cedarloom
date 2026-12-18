import { sep } from 'node:path';

/** How the running app was started: Node.js, the bin it ran, the command line after it, npm's own script when npm started
 *  it, and the version of the app installed where the bin lies now, null when unreadable. */
export interface StartedAs {
  execPath: string;
  bin: string;
  argv: readonly string[];
  npm: string | undefined;
  installed: string | null;
}

/** A restart at a version: the program and arguments of the app that follows, or why there is none, with the one step that
 *  starts the version by hand. */
export type RestartPlan =
  { kind: 'restart'; command: string; args: string[]; step: string } | { kind: 'manual'; from: string; step: string };

// npm keeps what npx runs below a folder of this name in its cache.
const NPX = `${sep}_npx${sep}`;
// A release version alone: the version comes from cedarloom's output, and in a package spec `npm:` or a URL would name
// another package.
const RELEASE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** How the app at `version` takes over `port`: the same bin when the install it runs from holds that version now, as after
 *  cedarloom update replaced the global app; npm exec at that version when npx started it; else no restart. Null for a
 *  version that is no release version. */
export const restartPlan = (started: StartedAs, version: string, port: number): RestartPlan | null => {
  if (!RELEASE.test(version)) return null;
  const step = `npx @cedarloom/app@${version}`;
  const flags = [
    '--port',
    String(port),
    '--no-open',
    '--resume',
    ...(started.argv.includes('--json') ? ['--json'] : []),
  ];
  if (started.installed === version)
    return { kind: 'restart', command: started.execPath, args: [started.bin, ...flags], step };
  if (started.bin.includes(NPX) && started.npm !== undefined) {
    const exec = ['exec', '--yes', `--package=@cedarloom/app@${version}`, '--', 'cedarloom-app'];
    return { kind: 'restart', command: started.execPath, args: [started.npm, ...exec, ...flags], step };
  }
  return { kind: 'manual', from: started.bin, step };
};
