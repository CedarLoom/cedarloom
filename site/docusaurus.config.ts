import {themes as prismThemes} from 'prism-react-renderer';
import type {Config} from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import {cpSync, readFileSync} from 'node:fs';
import {dirname, relative, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {referencePages, repoLinks, repoRef} from './repo-links';
import {repoFacts} from './scripts/repo-facts.mts';

const slug = 'CedarLoom/cedarloom';
const repo = `https://github.com/${slug}`;
const root = resolve(__dirname, '..');
const site = 'https://cedarloom.github.io/cedarloom/';
// Set by pages.yml: the newest release tag, which the site root is built from, and SITE_NEXT=true for the
// build of main served under /next/.
const releaseTag = process.env.SITE_RELEASE_TAG || undefined;
const next = process.env.SITE_NEXT === 'true';
const ref = repoRef({next, releaseTag});
// The brand files of @cedarloom/brand: its folder, as the package exports its files and not its manifest.
const brand = dirname(require.resolve('@cedarloom/brand/products.json'));
// The product switcher every CedarLoom site shares: each main product of products.json in the brand package, in its order
// and in the same tab. The navbar shows its menu name with its line, the footer its name.
const {products}: {products: {name: string; menu?: string; line?: string; docs: string; status?: 'experimental'; main?: true}[]} = JSON.parse(
  readFileSync(resolve(brand, 'products.json'), 'utf8'),
);
// This site's own entry is the home page of this build, /next/ included.
const switcher = products.filter(({main}) => main).map(({name, menu = name, line, docs, status}) => {
  const tag = status === 'experimental' ? ' (Experimental)' : '';
  const link = docs === site ? {to: '/'} : {href: docs, target: '_self', className: 'site-link'};
  return {
    menu: {html: `<span>${menu}${tag} <span class="product-line">${line}</span></span>`, ...link},
    footer: {label: `${name}${tag}`, ...link},
  };
});
// The GitHub code theme with its light token colors darkened to 4.5:1 on its background, the contrast pages.yml checks.
const darker: Record<string, string> = {'#999988': '#6a6a5a', '#e3116c': '#c80f5f', '#36acaa': '#1f7a78', '#00a4db': '#00749c', '#d73a49': '#c22d3c'};
const lightCode = {
  ...prismThemes.github,
  styles: prismThemes.github.styles.map((s) => ({...s, style: {...s.style, color: darker[s.style.color ?? ''] ?? s.style.color}})),
};

// The supported agents by name, from the registry the plugin reads (packages/hosts/src/registry.mts), as one phrase.
async function agentNames(): Promise<string> {
  const {AGENTS, HOSTS} = (await import(pathToFileURL(resolve(root, 'packages/hosts/src/registry.mts')).href)) as {AGENTS: string[]; HOSTS: Record<string, {name: string}>};
  return new Intl.ListFormat('en-GB').format(AGENTS.map((agent) => HOSTS[agent]!.name));
}

// The CedarLoom hub's page on giving money to the project.
const sponsor = 'https://cedarloom.github.io/sponsor';

// An async config creator, so the build can read the agents' names and the repository facts first.
export default async (): Promise<Config> => ({
  title: 'CedarLoom',
  tagline: `A workflow for ${await agentNames()}, sized to the risk of each task.`,
  favicon: 'cedarloom-icon.svg',
  future: {v4: true},
  url: 'https://cedarloom.github.io',
  baseUrl: next ? '/cedarloom/next/' : '/cedarloom/',
  // noindex on every page of /next/, and no sitemap there: search engines index the release.
  noIndex: next,
  organizationName: 'CedarLoom',
  projectName: 'cedarloom',
  trailingSlash: false,
  onBrokenLinks: 'throw',
  onBrokenAnchors: 'throw',
  markdown: {
    // .md files are CommonMark (the repository docs), .mdx files are MDX (the guide pages with components).
    format: 'detect',
    hooks: {onBrokenMarkdownLinks: 'throw'},
    // The reference pages are repository files without front matter: their slug and label come from referencePages.
    parseFrontMatter: async (params) => {
      const result = await params.defaultParseFrontMatter(params);
      const page = referencePages[relative(root, params.filePath)];
      return page ? {...result, frontMatter: {...result.frontMatter, ...page}} : result;
    },
  },
  // static/ holds the cedarloom.json schema, written by .github/scripts/skills-doc.mjs. The logos stay in the brand package under their own terms; the site serves them from there.
  staticDirectories: ['static', brand],
  i18n: {defaultLocale: 'en', locales: ['en']},
  presets: [
    [
      'classic',
      {
        // One docs instance over the repository: the guide in site/docs and the repository docs it links to.
        docs: {
          path: '..',
          include: ['site/docs/**/*.mdx', ...Object.keys(referencePages)],
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
          beforeDefaultRemarkPlugins: [repoLinks({root, repo, ref})],
        },
        blog: false,
        theme: {customCss: './src/css/custom.css'},
      } satisfies Preset.Options,
    ],
  ],
  // The Skills page links each SKILL.md at the same ref as the docs; AgentNames prints agentNames.
  customFields: {repoBlob: `${repo}/blob/${ref}`, agentNames: await agentNames()},
  plugins: [
    './skills-plugin.ts',
    './settings-plugin.ts',
    './extension-plugin.ts',
    './flows-plugin.ts',
    './llms-plugin.ts',
    // The published schemas, each at the URL its $id names: the project config's, a flow template's, those of the other file formats
    // (site/schema/, written by .github/scripts/format-schemas.mjs), and the CLI's JSON contract, cli/contract/ (its version, and the schemas of the promised documents and of an extension's providers).
    () => ({
      name: 'schemas',
      postBuild: async ({outDir}) => {
        for (const [from, to] of [
          ['packages/config/src/cedarloom.schema.json', 'cedarloom.json'],
          ['packages/config/src/flow-template.schema.json', 'flow-template.json'],
          ['site/schema', '.'],
          ['cli/contract', 'cli'],
        ] as const) cpSync(resolve(root, from), resolve(outDir, 'schema', to), {recursive: true});
      },
    }),
  ],
  themeConfig: {
    image: 'cedarloom-light-1280x640.png',
    colorMode: {respectPrefersColorScheme: true},
    // the browser bar takes the page surface, light and dark
    metadata: [
      {name: 'theme-color', content: '#f6f5f3', media: '(prefers-color-scheme: light)'},
      {name: 'theme-color', content: '#121416', media: '(prefers-color-scheme: dark)'},
    ],
    navbar: {
      title: 'CedarLoom',
      // the logo and title lead to the CedarLoom home page, on every CedarLoom site
      logo: {alt: '', src: 'cedarloom-icon.svg', href: 'https://cedarloom.github.io/', target: '_self'},
      items: [
        // The home page of this build, /next/ included, active on every page but the guides' and the app's.
        {label: 'Workflow', to: '/', activeBaseRegex: '^/cedarloom/(?!(next/)?(app|guides)(/|$))', position: 'left'},
        {label: 'Guides', to: '/guides', position: 'left'},
        {label: 'App', to: '/app', position: 'left'},
        {type: 'dropdown', label: 'Products', position: 'left', items: switcher.map(({menu}) => menu)},
        // The two builds link each other. Plain links: each build is a separate site to the router.
        {
          type: 'dropdown',
          label: next ? 'next' : (releaseTag ?? 'release'),
          position: 'right',
          items: [
            {type: 'html', value: `<a class="dropdown__link" href="${site}">Latest release${releaseTag ? ` (${releaseTag})` : ''}</a>`},
            {type: 'html', value: `<a class="dropdown__link" href="${site}next/">Next (main, unreleased)</a>`},
          ],
        },
        {label: 'Sponsor', href: sponsor, target: '_self', position: 'right', className: 'site-link sponsor-link'},
        // read once per build, the browser makes no request to GitHub; the release is the tag the root is built from
        {type: 'custom-repo', repo: slug, facts: {...(await repoFacts(slug)), tag: releaseTag}, position: 'right'},
      ],
    },
    footer: {
      links: [
        {
          title: 'In depth',
          items: [
            {label: 'Get started', to: '/reference'},
            {label: 'The plugin', to: '/reference/plugins'},
            {label: 'Skills', to: '/reference/skills'},
            {label: 'Stack', to: '/reference/stack'},
          ],
        },
        {
          title: 'Project',
          items: [
            {label: 'GitHub', href: repo},
            {label: 'Sponsor', href: sponsor, target: '_self', className: 'site-link sponsor-link'},
            {label: 'Security', to: '/reference/security'},
            {label: 'License', href: `${repo}/blob/${ref}/LICENSE`},
          ],
        },
        {title: 'CedarLoom', items: switcher.map(({footer}) => footer)},
      ],
      copyright: 'Code and docs under the MIT license. The CedarLoom name and logos are not.',
    },
    prism: {theme: lightCode, darkTheme: prismThemes.dracula},
  } satisfies Preset.ThemeConfig,
});
