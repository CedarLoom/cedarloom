# Docs site: release root links repository files at its tag

## Goal

The release root of the docs site links repository files at its release tag, not at `main`.

## Today

Since CedarLoom/cedarloom#521, the site root is built from the newest `cedarloom-v*` release, but its links to repository files still point at `blob/main`: `site/repo-links.ts`, `site/src/components/SkillList.tsx`, the footer License link in `site/docusaurus.config.ts`, and hand-written links in `site/docs/principles.mdx`, `bots.mdx`, `concepts.mdx` and `lifecycle.mdx`. Once `main` renames or removes a file, the release root's link returns 404, and `onBrokenLinks` does not check GitHub URLs.

## Done when

- In the release build (`SITE_RELEASE_TAG` set, `SITE_NEXT` not), every link to a repository file points at `blob/<tag>` or `tree/<tag>`; the `/next/` build keeps `main`.
- The hand-written `.mdx` links go through the same helper, so no page holds a fixed `blob/main` link.
- `docs/releasing.md` says that a release redeploys the site root.
- This lands before the next release.

Size: S. Risk: routine (site links only).

<!-- cedarloom: agent -->

