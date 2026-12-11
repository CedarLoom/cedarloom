// Copies the minified UMD files and license texts of the chart libraries in the root package.json into plugins/cedarloom/vendor/, which the
// usage report inlines into its page. With --check it changes nothing and fails while a copy differs from the installed version.
// Usage: node .github/scripts/vendor-charts.mjs [--check]   (after pnpm install)
import { copyFileSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FILES = {
  'chart.umd.min.js': 'chart.js/dist/chart.umd.min.js',
  'chart.js.LICENSE.md': 'chart.js/LICENSE.md',
  'chartjs-chart-matrix.min.js': 'chartjs-chart-matrix/dist/chartjs-chart-matrix.min.js',
  'chartjs-chart-matrix.LICENSE': 'chartjs-chart-matrix/LICENSE',
};

const check = process.argv.includes('--check');
let stale = 0;
for (const [copy, source] of Object.entries(FILES)) {
  const from = join(root, 'node_modules', source);
  const to = join(root, 'plugins/cedarloom/vendor', copy);
  if (!check) copyFileSync(from, to);
  else if (!readFileSync(from).equals(readFileSync(to))) {
    console.log(`::error::${to} differs from node_modules/${source}: run pnpm install --frozen-lockfile --ignore-scripts && node .github/scripts/vendor-charts.mjs, then commit plugins/cedarloom/vendor/`);
    stale++;
  }
}
process.exit(stale ? 1 : 0);
