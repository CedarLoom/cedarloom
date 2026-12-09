import { themes as prismThemes } from 'prism-react-renderer';
import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import { repoFacts } from './scripts/repo-facts.mts';
import { cedarloomSites } from './scripts/sites.mts';

const slug = 'CedarLoom/app';
const repo = `https://github.com/${slug}`;
const origin = 'https://cedarloom.github.io';
const baseUrl = '/app/';

type SiteLink = { label: string; href: string; target: '_self'; className: 'site-link' };

const presets: Config['presets'] = [
  [
    'classic',
    {
      docs: { routeBasePath: '/', sidebarPath: './sidebars.ts' },
      blog: false,
      theme: { customCss: './src/css/custom.css' },
    } satisfies Preset.Options,
  ],
];

// This site's own entry is a page of this build, active on every page.
const navbarLinkOf = (link: SiteLink) =>
  link.href === origin + baseUrl
    ? { label: link.label, to: '/', activeBasePath: '/', className: link.className, position: 'left' as const }
    : { ...link, position: 'left' as const };

const footerOf = (siteLinks: SiteLink[]): Preset.ThemeConfig['footer'] => ({
  links: [
    {
      title: 'Guide',
      items: [
        { label: 'Getting started', to: '/getting-started' },
        { label: 'Web UI', to: '/web-ui' },
      ],
    },
    {
      title: 'Project',
      items: [
        { label: 'README', href: `${repo}#readme` },
        { label: 'Development', href: `${repo}/blob/main/AGENTS.md` },
        { label: 'License', href: `${repo}/blob/main/LICENSE` },
      ],
    },
    { title: 'CedarLoom', items: siteLinks },
  ],
  copyright: 'Code and docs under the MIT license. The CedarLoom name and logos are not.',
});

const config = async (): Promise<Config> => {
  const [sites, facts] = await Promise.all([cedarloomSites(), repoFacts(slug)]);
  // Every CedarLoom site shares the same top bar from brand/sites.json, opening links in the same tab.
  const siteLinks: SiteLink[] = sites.map(({ label, url }) => ({
    label,
    href: url,
    target: '_self',
    className: 'site-link',
  }));

  return {
    title: 'CedarLoom app',
    tagline: 'Design, check and write the workflow definitions of a project for the CedarLoom plugins.',
    favicon: 'cedarloom-icon.svg',
    future: { v4: true },
    url: origin,
    baseUrl,
    organizationName: 'CedarLoom',
    projectName: 'app',
    trailingSlash: false,
    onBrokenLinks: 'throw',
    onBrokenAnchors: 'throw',
    markdown: { hooks: { onBrokenMarkdownLinks: 'throw' } },
    // The logos stay in brand/ under their own terms; the site serves them from there.
    staticDirectories: ['static', '../brand'],
    i18n: { defaultLocale: 'en', locales: ['en'] },
    presets,
    themeConfig: {
      image: 'cedarloom-light-1280x640.png',
      colorMode: { respectPrefersColorScheme: true },
      // the browser bar takes the page surface, light and dark
      metadata: [
        { name: 'theme-color', content: '#f6f5f3', media: '(prefers-color-scheme: light)' },
        { name: 'theme-color', content: '#121416', media: '(prefers-color-scheme: dark)' },
      ],
      navbar: {
        title: 'CedarLoom',
        // Logo and title lead to the CedarLoom home page on every CedarLoom site.
        logo: { alt: '', src: 'cedarloom-icon.svg', href: 'https://cedarloom.github.io/', target: '_self' },
        items: [
          ...siteLinks.map(navbarLinkOf),
          // Read once per build: the browser makes no request to GitHub.
          { type: 'custom-repo', repo: slug, facts, position: 'right' },
        ],
      },
      footer: footerOf(siteLinks),
      prism: { theme: prismThemes.github, darkTheme: prismThemes.dracula },
    } satisfies Preset.ThemeConfig,
  };
};

export default config;
