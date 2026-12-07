# Brand

This folder holds the CedarLoom name and logos, the social previews, the palette and font tokens, and the capability list.

## Capabilities

`capabilities.json` lists what CedarLoom itself does. The CedarLoom Directory fetches the file at a pinned commit and labels each of its items as one that complements CedarLoom, overlaps it or may conflict with it. A change here reaches the Directory once it moves its pin.

- `version`: rises when the shape of the file changes.
- `capabilities`: one entry per capability, each with:
  - `id`: a stable kebab-case name the Directory refers to.
  - `text`: one plain sentence on what the capability does.
  - `owner`: the plugin that owns it, or `@cedarloom/cli` for the `cedarloom` command.

The list names no other product. `.github/scripts/brand-capabilities.test.mjs` checks its shape in CI.
