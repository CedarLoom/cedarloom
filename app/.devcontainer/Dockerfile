# Node.js 26, the line CI runs.
FROM docker.io/library/node:26.13.0-bookworm-slim@sha256:add5c17c14752c54d2f3d519ec46a3815684d41c33f198bcb09fb998f7dcbf68

# uv at the version of tools/uv-requirements.txt, for the gate tools scripts/check.sh runs through uvx.
COPY --from=ghcr.io/astral-sh/uv:0.13.13@sha256:b22461f453ec935bce4a4c3f81f6a0b108868936a28d19ba268187a561bb27af /uv /uvx /usr/local/bin/

# shortcut: exact Debian versions stop resolving after the next bookworm security release; bump them when the build fails
RUN apt-get update \
  && apt-get install -y --no-install-recommends git=1:2.39.5-0+deb12u3 ca-certificates=20250419~deb12u2 \
  && rm -rf /var/lib/apt/lists/*

# pnpm at the version and integrity of .github/pnpm/package-lock.json, as in CI.
COPY .github/pnpm/package.json .github/pnpm/package-lock.json /opt/pnpm/
RUN npm ci --prefix /opt/pnpm --no-audit --no-fund
ENV PATH=/opt/pnpm/node_modules/.bin:$PATH

USER node
