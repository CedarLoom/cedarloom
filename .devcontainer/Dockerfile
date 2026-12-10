# node:26.13.0-bookworm-slim, so local runs cover the current Node line and CI (checks.yml and others) Node 22.24.0.
FROM docker.io/library/node:26.13.0-bookworm-slim@sha256:bc0a2afd3b74ce12222fc8bab99271e66257f021078f5f4a5d687a77d280c1d9

# shortcut: exact Debian versions stop resolving after the next bookworm security release; bump them when the build fails
RUN apt-get update \
  && apt-get install -y --no-install-recommends git=1:2.39.5-0+deb12u3 ca-certificates=20250419~deb12u2 \
    ripgrep=13.0.0-4+b2 procps=2:4.0.2-3 \
  && rm -rf /var/lib/apt/lists/*

# pnpm at the version that packageManager in package.json pins, for the installs of check.mjs and the site.
RUN npm install --global pnpm@12.28.0 --no-audit --no-fund

USER node
