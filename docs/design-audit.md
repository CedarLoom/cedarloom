# Design audit of the CedarLoom sites

The CedarLoom sites, READMEs and organization profile, compared with one reference design, with every difference a visitor would notice and how each is resolved.

## Reference

The reference is the design this repository states in [Development](development.md#site): `brand/tokens.json` holds the palette and font, `brand/tokens.css` is generated from it, and the site in `site/` imports it. The site's own stylesheet, `site/src/css/custom.css`, adds the line, raised and tinted-band tokens and the shared component rules.

| Element | Reference value |
|---|---|
| Build | Docusaurus 3 (classic preset), npm in `site/`; `pages.yml` builds on pull requests and deploys the newest release at the root and `main` under `/next/` with `actions/deploy-pages` |
| Color scheme | Follows the system, with a toggle |
| Surface, ink, muted ink (light) | `#f6f5f3`, `#17181a`, `#535659` (`oklch` in `tokens.json`) |
| Surface, ink, muted ink (dark) | `#121416`, `#f2f2ef`, `#b5b8ba` |
| Accent, mark node | `#2e5e4e`, `#a4472e` light; `#7fbfa6`, `#e08566` dark |
| Lines, raised surface | `oklch(0.88 0.004 250)`, `oklch(0.94 0.003 95)` light; `oklch(0.31 0.005 250)`, `oklch(0.23 0.004 250)` dark |
| Font | Albert Sans, self-hosted from `brand/fonts/`, with a metric-matched Arial fallback; weights 300 display, 400 body, 600 strong |
| Type | Line height 1.7; doc `h1` 2.4rem at weight 300; `h2` with a rule above; running text at a 38rem measure |
| Radius | 0.6rem |
| Logo and favicon | `brand/cedarloom-icon.svg` in the navbar and as favicon; the wordmark SVGs in READMEs; `theme-color` set to the surface |
| Header | 3.75rem navbar on the surface, translucent with blur, a bottom line; icon and site name; links in ink, the current one in the accent; a More menu with the other sites; the repository as an outlined button on the raised surface |
| Footer | Top line on the surface; link columns, the last one "More from CedarLoom" with the other sites |
| Links and buttons | Links in ink, underlined in running text; Infima buttons with the accent as primary |
| Code | Prism `github` and `dracula`; inline code on the tinted band with a line border; tables with a tinted header band, rounded, no stripes |

## Surfaces against the reference

| Surface | Build | Tokens | Font | Logo, favicon | Header, footer | Cross-links | Result |
|---|---|---|---|---|---|---|---|
| [cedarloom](https://cedarloom.github.io/cedarloom/) | Reference | Reference | Reference | Reference | Reference | Navbar and footer link App and Directory | No change |
| [app](https://cedarloom.github.io/app/) | Docusaurus 3, npm in `site/`, same Pages workflow | Same palette (a copy of `brand/tokens.css` at commit `1da3ae2`), without the site tokens and component rules | Same | Same icon and favicon; README without the logo | Infima defaults: navbar shadow, no lines, plain repository button | Footer links the plugins only; no Directory link, no More menu | Aligned |
| [directory](https://cedarloom.github.io/directory/) | TanStack Start (React, Vite, prerendered), Mantine 9, pnpm workspace; Pages from `pages.yml` and the daily refresh | Own DTCG tokens through Terrazzo: same accent, cool blue-grey neutrals | Inter | No icon, no favicon, no `theme-color`; README without the logo | Name in the accent, links in the accent, header and footer on a tinted band | None | Aligned |
| [Organization profile](https://github.com/CedarLoom) and community files | Markdown | n/a | n/a | Wordmark from `brand/` | n/a | Links every project and its site | No change |

## Differences a visitor would notice

App site, before alignment:

1. Tables are striped with square corners and no header band.
2. Inline code has no tinted band; code is 95 % instead of 90 %.
3. The navbar has a drop shadow instead of a bottom line, and the footer has no top line.
4. The repository button has a plain border and a fixed 8px radius instead of the raised surface and 0.6rem.
5. Running text spans the full column instead of the 38rem measure; the line height is tighter.
6. The home hero has no tinted glow, and its lead is in ink rather than muted ink.
7. No More menu and no link to the Directory.
8. The README opens without the CedarLoom logo.

Directory site, before alignment:

1. Neutrals are cool blue-grey (`#ffffff` page, `#1d2130` ink; `#10121b` page in dark) instead of the warm reference surfaces.
2. Inter instead of Albert Sans.
3. Square corners on tiles, the glance box, badges and fields.
4. No logo in the header, no favicon (the browser default shows), no `theme-color`.
5. The site name and every header link are in the accent; the header and footer sit on a tinted band between two lines.
6. The `h1` is heavier (650) than the reference headings (600, the strong weight; only the 2.4rem doc `h1` takes the 300 display weight).
7. No link to the other CedarLoom sites.
8. The README opens without the CedarLoom logo.

Organization profile: the wordmark is 360 px wide against 400 px in the READMEs, and its license badge reads "open source MIT" in green where the repositories show "license MIT" in blue. Both stay: the profile has no license file of its own to link, and the width is not noticeable.

## Differences that stay

- Directory type scale: a 1.5rem `h1` at weight 600, not the 2.4rem doc `h1` at 300, and 0.8125 to 1.25rem text sizes, as the Directory is a dense table site and 300 reads too light at 1.5rem.
- Directory links in the accent: the item names in tables and tiles rely on the color to read as links without an underline.
- Directory header: no More menu, as its header already wraps on phones; the footer carries the links to the other sites.
- Directory line height: 1.55 for body text against 1.7, which keeps the tables and tiles dense.
- Directory header height: about 45 px against 3.75rem, as the header carries more links and wraps on phones.
- Directory font stack: `"Albert Sans", "Albert Sans Fallback", system-ui, sans-serif`. The generated token line has to fit Biome's 120 columns, and `system-ui` covers the platform fonts of the reference stack.
- App home hero: the site name as text, not the wordmark.

## Follow-ups

- Directory repository link: plain text with counts, where the reference shows the outlined button on the raised surface. `apps/site/src/layout/RepoWidget.tsx` already renders the link, so this is a stylesheet change.
- Directory focus ring: the accent in the light scheme (Mantine's primary color), where the reference uses the ink. Both pass WCAG.

## One source for the tokens

`brand/` is already served by the reference site, as `site/docusaurus.config.ts` lists `../brand` as a static directory: [tokens.css](https://cedarloom.github.io/cedarloom/tokens.css), the fonts under `/cedarloom/fonts/` and [the icon](https://cedarloom.github.io/cedarloom/cedarloom-icon.svg). All three sites share the origin `cedarloom.github.io`, so a site could load that stylesheet and its fonts at runtime without CORS settings.

Proposal: keep the copies for now. Loading the reference at runtime would let a deploy of this repository change the other sites without their builds, the Directory's contrast lint and its visual tests. Four copies exist:

- the app's `brand/tokens.css`, which names the commit it was taken from;
- the shared rules of `site/src/css/custom.css` that the app's own `custom.css` repeats, with no source note;
- the Directory's Albert Sans faces and font files, the faces with a source line;
- the Directory's palette in `apps/site/tokens/*.tokens.json`, a hand conversion of `brand/tokens.json` and the reference site tokens to sRGB hex, with no source note.

A drift check that compares each copy with its source on `main` would catch a stale one: CedarLoom/cedarloom#397.

## End of this file

This file describes the state of the sites around the alignment. Once the drift check of CedarLoom/cedarloom#397 exists, the reference table and the differences that stay move to [Development](development.md#site), and this file is removed.
