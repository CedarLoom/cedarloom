import type {SidebarsConfig} from '@docusaurus/plugin-content-docs';

// Doc IDs are paths from the repository root: the guide lives in site/docs, the reference in the repository docs.
// One sidebar on every docs page: the top bar holds the CedarLoom sites, so the site's own pages are here.
const sidebars: SidebarsConfig = {
  docs: [
    'site/docs/concepts',
    'site/docs/principles',
    'site/docs/skills',
    'site/docs/lifecycle',
    'site/docs/settings',
    {
      type: 'category',
      label: 'Reference',
      items: [
        'README',
        'docs/plugins',
        'docs/skills',
        'docs/watcher',
        'docs/runtime-adapters',
        'docs/stack',
        'docs/development',
        'docs/authoring',
        'docs/releasing',
        'SECURITY',
      ],
    },
  ],
};

export default sidebars;
