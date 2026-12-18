# Python 3.14, the line CI runs, to install uv from tools/uv-requirements.txt with --require-hashes.
FROM mirror.gcr.io/library/python:3.15.3-slim-bookworm@sha256:703fe652e2a2e47adbeaad9e7513221004a80f013c7c2e01a5ddccf2854c43cc AS uv
COPY tools/uv-requirements.txt /tmp/uv-requirements.txt
RUN python -m pip install --no-cache-dir --require-hashes --no-deps --prefix /opt/uv -r /tmp/uv-requirements.txt

# Node.js 26, the line CI runs.
FROM mirror.gcr.io/library/node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f

# uv at the version and hashes of tools/uv-requirements.txt, for the gate tools scripts/check.sh runs through uvx.
COPY --from=uv /opt/uv/bin/uv /opt/uv/bin/uvx /usr/local/bin/

# shortcut: exact Debian versions stop resolving after the next bookworm security release; bump them when the build fails
RUN apt-get update \
  && apt-get install -y --no-install-recommends git=1:2.39.5-0+deb12u3 ca-certificates=20250419~deb12u2 \
  && rm -rf /var/lib/apt/lists/*

# pnpm at the version and integrity of tools/pnpm/package-lock.json, as in CI.
COPY tools/pnpm/package.json tools/pnpm/package-lock.json /opt/pnpm/
RUN npm ci --prefix /opt/pnpm --no-audit --no-fund
ENV PATH=/opt/pnpm/node_modules/.bin:$PATH

USER node
