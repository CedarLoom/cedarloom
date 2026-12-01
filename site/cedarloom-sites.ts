// The CedarLoom sites, linked from each of them with the same labels and in the same order.
type Site = {label: string; href: string};

const orcaPlugins: Site[] = [
  {label: 'orca-cedarloom', href: 'https://cedarloom.github.io/orca-cedarloom/'},
  {label: 'orca-cswap', href: 'https://cedarloom.github.io/orca-cswap/'},
  {label: 'orca-ponytail', href: 'https://cedarloom.github.io/orca-ponytail/'},
];

const sites: Site[] = [
  {label: 'CedarLoom', href: 'https://cedarloom.github.io/cedarloom/'},
  {label: 'App', href: 'https://cedarloom.github.io/app/'},
  {label: 'Directory', href: 'https://cedarloom.github.io/directory/'},
];

const title = 'More from CedarLoom';

/** The footer column that links the other CedarLoom sites; `current` is the label of this site, marked and not linked. */
export function cedarloomSitesColumn(current: string) {
  const link = ({label, href}: Site) =>
    label === current
      ? `<strong class="footer__link-item" aria-current="page">${label}</strong>`
      : `<a class="footer__link-item" href="${href}">${label}</a>`;
  const items = [...sites.map(link), `Orca plugins: ${orcaPlugins.map(link).join(', ')}`];
  // An html item, as the theme's column gives its list no accessible name.
  const nav = `<nav aria-label="${title}"><ul class="clean-list">${items.map((item) => `<li class="footer__item">${item}</li>`).join('')}</ul></nav>`;
  return {title, items: [{html: nav}]};
}
