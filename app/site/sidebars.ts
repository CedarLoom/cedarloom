import type { SidebarsConfig } from '@docusaurus/plugin-content-docs';

const sidebars: SidebarsConfig = {
  guide: [
    'index',
    'getting-started',
    'web-ui',
    { type: 'link', label: 'Command line', href: 'https://github.com/CedarLoom/cedarloom/tree/main/cli' },
  ],
};

export default sidebars;
