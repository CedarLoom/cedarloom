const healthSlug = (id) => `health-${id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`.slice(0, 80).replace(/-$/, "");
export {
  healthSlug
};
