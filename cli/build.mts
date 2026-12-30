// The JavaScript of the npm package: dist/ holds the command, one file per command and per doctor check, which the CLI finds by
// folder, and the code they share. The workspace packages they import are not on npm, so the build bundles them.
import { globSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
type Esbuild = { buildSync(options: object): { metafile: { inputs: Record<string, unknown> } } };
let esbuild: Esbuild;
try { esbuild = createRequire(new URL('../ci/tools/package.json', import.meta.url))('esbuild') as Esbuild; } catch (error) {
  throw new Error(`esbuild is not installed: run npm ci --prefix ci/tools (${(error as Error).message})`);
}
rmSync(new URL('dist', import.meta.url), { recursive: true, force: true });
const { metafile } = esbuild.buildSync({
  absWorkingDir: root,
  // bin.js checks the Node.js version and is the command; it imports the rest as main.mjs.
  entryPoints: [{ in: 'cli/src/bin.js', out: 'cedarloom' }, { in: 'cli/src/cedarloom.mts', out: 'main' },
    ...globSync('cli/src/{commands,doctor}/*.mts', { cwd: root }).map((file) => ({ in: file, out: file.slice('cli/src/'.length, -'.mts'.length) }))],
  outdir: 'cli/dist', outExtension: { '.js': '.mjs' },
  // Shared code lands in dist/ itself, so a module that reads import.meta.url works only at the root of src/.
  bundle: true, splitting: true, chunkNames: 'shared-[hash]', format: 'esm', platform: 'node', target: 'node22.18', metafile: true, logLevel: 'warning',
});
const others = Object.keys(metafile.inputs).filter((file) => !/^(cli|packages\/[^/]+)\/src\//.test(file));
if (others.length) throw new Error(`the CLI bundles only its own code and the workspace packages, not ${others.join(', ')}`);
