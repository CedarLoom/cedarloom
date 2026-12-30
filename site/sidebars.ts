import type {SidebarsConfig} from '@docusaurus/plugin-content-docs';

// Doc IDs are paths from the repository root: the concept pages live in site/docs, the in-depth pages are the repository docs.
// Two sidebars: the guides, which the top bar's Guides opens, and one for every other docs page: the top bar holds the product
// switcher, so the site's own pages are here.
const sidebars: SidebarsConfig = {
  guides: ['site/docs/guides/index', 'site/docs/guides/your-first-change', 'site/docs/guides/let-cedarloom-build-your-tickets', 'site/docs/guides/write-a-ticket', 'site/docs/guides/change-two-repositories', 'site/docs/guides/decide-how-much-gets-checked', 'site/docs/guides/step-away-and-come-back', 'site/docs/guides/when-a-check-turns-red', 'site/docs/guides/keep-the-last-word', 'site/docs/guides/learn-from-mistakes', 'site/docs/guides/use-another-agent', 'site/docs/guides/see-what-is-going-on', 'site/docs/guides/add-a-project', 'site/docs/guides/follow-a-ticket', 'site/docs/guides/answer-what-waits-for-you', 'site/docs/guides/see-what-it-costs', 'site/docs/guides/change-a-setting', 'site/docs/guides/file-tickets-from-alerts', 'site/docs/guides/answer-from-telegram', 'site/docs/guides/answer-from-discord', 'site/docs/guides/answer-from-slack'],
  docs: [
    'site/docs/index',
    {
      type: 'category',
      label: 'Concepts',
      items: ['site/docs/concepts', 'site/docs/who-acts', 'site/docs/principles', 'site/docs/alongside', 'site/docs/recommended-setup', 'site/docs/skills', 'site/docs/lifecycle', 'site/docs/settings', 'site/docs/file-formats', 'site/docs/experimental', 'site/docs/what-1-0-keeps'],
    },
    {
      type: 'category',
      label: 'Extensions',
      link: {type: 'doc', id: 'site/docs/extensions/index'},
      items: ['site/docs/extensions/your-first-extension', 'site/docs/extensions/where-to-hook-in', 'site/docs/extensions/test-and-debug', 'site/docs/extensions/publish-and-update', 'site/docs/extensions/reference'],
    },
    'cli/README',
    {
      type: 'category',
      label: 'App',
      link: {type: 'doc', id: 'site/docs/app/index'},
      items: ['site/docs/app/getting-started', 'site/docs/app/web-ui'],
    },
    {
      type: 'category',
      label: 'In depth',
      items: [
        'README',
        'docs/install',
        {
          type: 'category',
          label: 'The plugin',
          link: {type: 'doc', id: 'docs/plugins/index'},
          items: ['docs/plugins/rules', 'docs/plugins/questions', 'docs/plugins/github', 'docs/plugins/guard', 'docs/plugins/bench', 'docs/plugins/scorers', 'docs/plugins/suites', 'docs/plugins/claude-code', 'docs/plugins/copilot'],
        },
        'docs/skills',
        'docs/workflow',
        'docs/review-loop',
        'docs/questions',
        'docs/working-rules',
        {
          type: 'category',
          label: 'The watcher',
          link: {type: 'doc', id: 'docs/watcher/index'},
          items: ['docs/watcher/start-order', 'docs/watcher/follow-ups', 'docs/watcher/scheduled', 'docs/watcher/intake', 'docs/watcher/chat', 'docs/watcher/batch', 'docs/watcher/stacks', 'docs/watcher/config'],
        },
        {
          type: 'category',
          label: 'Providers',
          link: {type: 'doc', id: 'docs/providers/index'},
          items: ['docs/providers/session', 'docs/providers/sandbox', 'docs/providers/accounts', 'docs/providers/models', 'docs/providers/orca', 'docs/providers/matrix'],
        },
        'docs/monitor',
        'docs/architecture',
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
