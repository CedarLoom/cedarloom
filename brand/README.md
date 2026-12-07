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

`sites.json` lists each CedarLoom site with its `label`, `url` and `order`, the order of its link in every navbar. The plugins docs build their navbar and footer links from it, leaving out their own entry. `sites.test.mjs` checks its shape.

Other CedarLoom sites fetch `sites.json` from `raw.githubusercontent.com` at a pinned commit during their build, as they fetch the tokens. Keep its path and shape stable: those builds name them.
