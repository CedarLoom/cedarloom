// The accessibility check of the site build (pnpm run a11y, after pnpm run build): Lighthouse audits each page in light and
// dark mode, which ?docusaurus-theme= sets, and fails below an accessibility score of 95 or on any color contrast
// failure (axe's color-contrast rule, the WCAG AA contrast minimum).
const pages = ['', 'guides', 'guides/your-first-change', 'concepts', 'who-acts', 'lifecycle', 'principles', 'settings', 'skills', 'reference', 'reference/plugins', 'cli', 'app'];
const base = 'http://localhost:3210/cedarloom/';

module.exports = {
  ci: {
    collect: {
      startServerCommand: 'pnpm exec docusaurus serve --port 3210 --no-open',
      startServerReadyPattern: 'Serving',
      url: pages.flatMap((page) => ['light', 'dark'].map((theme) => `${base}${page}?docusaurus-theme=${theme}`)),
      numberOfRuns: 1,
      // Every other host is refused at once, as in scripts/built-site.mts.
      settings: {onlyCategories: ['accessibility'], chromeFlags: '--host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE localhost"'},
    },
    assert: {
      assertions: {
        'categories:accessibility': ['error', {minScore: 0.95}],
        'color-contrast': ['error', {minScore: 1}],
      },
    },
  },
};
