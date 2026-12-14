import type {HTMLAttributes} from 'react';
import Head from '@docusaurus/Head';
import useBaseUrl from '@docusaurus/useBaseUrl';
import useIsBrowser from '@docusaurus/useIsBrowser';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'pagefind-config': HTMLAttributes<HTMLElement> & {'bundle-path': string; 'base-url': string};
      'pagefind-modal-trigger': HTMLAttributes<HTMLElement>;
      'pagefind-modal': HTMLAttributes<HTMLElement>;
    }
  }
}

/**
 * The search button and dialog of Pagefind's component UI. `pnpm run build` writes the index and the UI to
 * build/pagefind after the Docusaurus build (scripts/search-index.mts), so `docusaurus start` serves no search. A module script has no
 * document.currentScript to find its bundle by, and the index holds paths from the build root, so the config names
 * both under the base URL (/next/ included). The elements render after hydration only: Pagefind fills them as soon
 * as its script runs, and React would find children it did not render.
 */
export default function SearchBar() {
  const base = useBaseUrl('/');
  const bundle = `${base}pagefind/`;
  const isBrowser = useIsBrowser();
  return (
    <>
      <Head>
        <link rel="stylesheet" href={`${bundle}pagefind-component-ui.css`} />
        <script type="module" src={`${bundle}pagefind-component-ui.js`} />
      </Head>
      {isBrowser && (
        <>
          <pagefind-config bundle-path={bundle} base-url={base} />
          <pagefind-modal-trigger />
          <pagefind-modal />
        </>
      )}
    </>
  );
}
