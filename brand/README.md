# Brand

The CedarLoom logos, fonts and design tokens, and the list of the CedarLoom sites.

## Sites

`sites.json` lists each CedarLoom site with its `label`, `url` and `order`, the order of its link in every navbar. The plugins docs build their navbar and footer links from it, leaving out their own entry. `sites.test.mjs` checks its shape.

Other CedarLoom sites fetch `sites.json` from `raw.githubusercontent.com` at a pinned commit during their build, as they fetch the tokens. Keep its path and shape stable: those builds name them.
