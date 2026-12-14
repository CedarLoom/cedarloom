# Brand

This folder holds the CedarLoom name and logos, the social previews, the palette and font tokens, the capability list and the list of the CedarLoom sites.

## Capabilities

`capabilities.json` lists what CedarLoom itself does. The CedarLoom Directory fetches the file at a pinned commit and labels each of its items as one that complements CedarLoom, overlaps it or may conflict with it. A change here reaches the Directory once it moves its pin.

- `version`: rises when the shape of the file changes.
- `capabilities`: one entry per capability, each with:
  - `id`: a stable kebab-case name the Directory refers to.
  - `text`: one plain sentence on what the capability does.
  - `owner`: the plugin that owns it, or `@cedarloom/cli` for the `cedarloom` command.

The list names no other product. `.github/scripts/brand-capabilities.test.mjs` checks its shape in CI.

## Sites

`sites.json` lists the items of the top bar every CedarLoom site shares, each with its `label`, `url` and `order`, the order of its link in the bar: Home, Workflow, CLI, App, Directory and Integrations. The logo and title also link to Home on every site. Each site shows all items, its own entry as active, and opens each link in the same tab. The plugins docs build their top bar and a footer column from it: Workflow and CLI are their pages, with CLI active on the CLI page and Workflow on every other page. `sites.test.mjs` checks its shape.

Other CedarLoom sites fetch `sites.json` from `raw.githubusercontent.com` at a pinned commit during their build, as they fetch the tokens. Keep its path and shape stable: those builds name them.

## Package

`package.json` packs the files the CedarLoom sites share as `@cedarloom/design-tokens`: `tokens.css`, `tokens.json`, `sites.json` and `fonts/`, each under its own export path, as in `@cedarloom/design-tokens/tokens.css`. `tokens.css` loads the fonts by relative path, so the two stay together. Its dark values apply under `[data-theme="dark"]` (Docusaurus) and `[data-mantine-color-scheme="dark"]` (Mantine). The package is private, so npm never publishes it, and release-please sets its version with each release.
