import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {Plugin} from '@docusaurus/types';

type Doc = {id: string; title: string; permalink: string; frontMatter: {description?: string}};
type Docs = {loadedVersions: [{docs: Doc[]; sidebars: unknown}]};

// Each section of llms.txt with the pages it holds, by their ids. The rest of site/docs/ is Docs.
const SECTIONS: [string, RegExp][] = [
  ['Docs', /^site\/docs\/(?!guides\/|app\/|extensions\/)/],
  ['Guides', /^site\/docs\/guides\//],
  ['App', /^site\/docs\/app\//],
  ['Extensions', /^site\/docs\/extensions\//],
  ['In depth', /^(?!site\/)/],
];

// Writes llms.txt, the list of the site's pages for language models, in sidebar order. A repository doc has no description
// of its own, and the excerpt Docusaurus makes of one loses its links' words, so its title stands alone.
export default function llmsPlugin(): Plugin {
  return {
    name: 'llms-txt',
    async postBuild({outDir, plugins, siteConfig: {title, tagline, url}}) {
      const [{docs, sidebars}] = (plugins.find((p) => p.name === 'docusaurus-plugin-content-docs')!.content as Docs).loadedVersions;
      const order = JSON.stringify(sidebars);
      const sorted = [...docs].sort((a, b) => order.indexOf(`"${a.id}"`) - order.indexOf(`"${b.id}"`));
      const line = (d: Doc) => `- [${d.title}](${url}${d.permalink})${d.frontMatter.description ? `: ${d.frontMatter.description}` : ''}`;
      const sections = SECTIONS.map(([name, ids]) => `## ${name}\n\n${sorted.filter((d) => ids.test(d.id)).map(line).join('\n')}\n`);
      writeFileSync(join(outDir, 'llms.txt'), [`# ${title}\n`, `> ${tagline}\n`, ...sections].join('\n'));
    },
  };
}
