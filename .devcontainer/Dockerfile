# Python, to install uv from app/tools/uv-requirements.txt with --require-hashes.
FROM mirror.gcr.io/library/python:3.15.3-slim-bookworm@sha256:703fe652e2a2e47adbeaad9e7513221004a80f013c7c2e01a5ddccf2854c43cc AS uv
COPY app/tools/uv-requirements.txt /tmp/uv-requirements.txt
RUN python -m pip install --no-cache-dir --require-hashes --no-deps --prefix /opt/uv -r /tmp/uv-requirements.txt

# node:26.13.0-bookworm-slim, the Node.js 26.13.0 that CI runs; CI also runs the plugin tests on the 22.18.0 floor.
FROM mirror.gcr.io/library/node:26.13.0-bookworm-slim@sha256:bc0a2afd3b74ce12222fc8bab99271e66257f021078f5f4a5d687a77d280c1d9

# shortcut: exact Debian versions stop resolving after the next bookworm security release; bump them when the build fails
RUN apt-get update \
  && apt-get install -y --no-install-recommends git=1:2.39.5-0+deb12u3 ca-certificates=20250419~deb12u2 \
    ripgrep=13.0.0-4+b2 procps=2:4.0.2-3 \
  && rm -rf /var/lib/apt/lists/*

# uv at the version and hashes of app/tools/uv-requirements.txt, for typos, which the app's check runs through uvx.
COPY --from=uv /opt/uv/bin/uv /opt/uv/bin/uvx /usr/local/bin/

# pnpm by the hash in .github/tools/package-lock.json, for the installs of check.mjs and the site.
COPY .github/tools/package.json .github/tools/package-lock.json /opt/tools/
# Linked into /usr/local/bin, which a login shell keeps on PATH too.
RUN npm ci --prefix /opt/tools --no-audit --no-fund && ln -s /opt/tools/node_modules/.bin/* /usr/local/bin/
# The esbuild of the plugin bundle (.github/scripts/plugin-bundle.mjs) is a package, not an executable: Node finds it here.
ENV NODE_PATH=/opt/tools/node_modules

USER node
