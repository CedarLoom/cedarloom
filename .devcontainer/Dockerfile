# node:26.13.0-bookworm-slim, the Node.js 26.13.0 that CI runs; CI also runs the plugin tests on the 22.18.0 floor.
FROM mirror.gcr.io/library/node:26.13.0-bookworm-slim@sha256:bc0a2afd3b74ce12222fc8bab99271e66257f021078f5f4a5d687a77d280c1d9

# shortcut: exact Debian versions stop resolving after the next bookworm security release; bump them when the build fails
RUN apt-get update \
  && apt-get install -y --no-install-recommends git=1:2.39.5-0+deb12u3 ca-certificates=20250419~deb12u2 \
    ripgrep=13.0.0-4+b2 procps=2:4.0.2-3 \
  && rm -rf /var/lib/apt/lists/*

# pnpm by the hash in .github/tools/package-lock.json, for the installs of check.mjs and the site.
COPY .github/tools/package.json .github/tools/package-lock.json /opt/tools/
# Linked into /usr/local/bin, which a login shell keeps on PATH too.
RUN npm ci --prefix /opt/tools --no-audit --no-fund && ln -s /opt/tools/node_modules/.bin/* /usr/local/bin/

USER node
