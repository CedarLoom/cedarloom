# Python, to install uv from app/tools/uv-requirements.txt with --require-hashes.
FROM mirror.gcr.io/library/python:3.15.3-slim-bookworm@sha256:d774b04182cb28e408cc2857045ca7de23fcd4e813e901ea7c7038c0f43c8017 AS uv
COPY app/tools/uv-requirements.txt /tmp/uv-requirements.txt
RUN python -m pip install --no-cache-dir --require-hashes --no-deps --prefix /opt/uv -r /tmp/uv-requirements.txt

# node:26.15.1-bookworm-slim, the Node.js 26.15.1 that CI runs; CI also runs the plugin tests on the 22.18.0 floor before a release.
FROM mirror.gcr.io/library/node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214

# shortcut: exact Debian versions stop resolving after the next bookworm security release; bump them when the build fails
RUN apt-get update \
  && apt-get install -y --no-install-recommends git=1:2.39.5-0+deb12u3 ca-certificates=20250419~deb12u2 \
    ripgrep=13.0.0-4+b2 procps=2:4.0.2-3 \
  && rm -rf /var/lib/apt/lists/*

# uv at the version and hashes of app/tools/uv-requirements.txt, for typos, which the app's check runs through uvx.
COPY --from=uv /opt/uv/bin/uv /opt/uv/bin/uvx /usr/local/bin/

# pnpm by the hash in ci/tools/package-lock.json, for the installs of check.mjs and the site.
COPY ci/tools/package.json ci/tools/package-lock.json /opt/tools/
# Linked into /usr/local/bin, which a login shell keeps on PATH too.
RUN npm ci --prefix /opt/tools --no-audit --no-fund && ln -s /opt/tools/node_modules/.bin/* /usr/local/bin/
# The esbuild of the host plugins (.github/scripts/build.mjs) is a package, not an executable: Node finds it here.
ENV NODE_PATH=/opt/tools/node_modules

USER node
