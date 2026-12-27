import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    // The notices of the third-party code the bundle inlines, which the MIT and ISC licenses require beside it.
    license: { fileName: 'THIRD-PARTY-LICENSES.md' },
    // Every browser the UI supports has modulepreload, so the bundle leaves out its polyfill.
    modulePreload: { polyfill: false },
    rolldownOptions: {
      output: {
        // React, the largest library every view needs, is a script of its own that the browser fetches and compiles beside the app's.
        codeSplitting: {
          groups: [
            { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            // Zod and its setup, so the setup runs before a schema of any other script is made.
            { name: 'zod', test: /[\\/](?:node_modules[\\/]zod[\\/].*|zod-jitless\.ts)$/ },
          ],
        },
      },
      // Mantine marks its modules "use client" for React Server Components, which a browser bundle has no use for.
      onwarn: (warning, warn) => {
        if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
      },
    },
  },
});
