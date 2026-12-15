# Python 3.14, the line CI runs, to install uv from tools/uv-requirements.txt with --require-hashes.
FROM docker.io/library/python:3.14.11-slim-bookworm@sha256:b295aff0442bf828c71e01c8e6f4eab2076635fd84acc31099132efda6baffb7 AS uv
COPY tools/uv-requirements.txt /tmp/uv-requirements.txt
RUN python -m pip install --no-cache-dir --require-hashes --no-deps --prefix /opt/uv -r /tmp/uv-requirements.txt

# Node.js 26, the line CI runs.
FROM docker.io/library/node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c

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
