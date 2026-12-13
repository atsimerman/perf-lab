# Node 26 LTS devcontainer base: non-root `node` user (uid 1000, passwordless sudo), Debian 12.
# Pinned to an image release so rebuilds are reproducible; bump deliberately.
FROM mcr.microsoft.com/devcontainers/typescript-node:5.2.7-26-bookworm

# Node >= 25 no longer bundles corepack, and the base image preinstalls a global pnpm.
# Remove that pnpm so the corepack shim (which honours `packageManager` in package.json)
# is the only pnpm on PATH.
RUN npm rm -g pnpm \
  && npm i -g corepack@0.37.0 \
  && corepack enable pnpm

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

# No native build toolchain is needed: there is no native module in the dependency tree
# (@effect/sql-pg speaks the Postgres protocol in TypeScript).

# System libraries and fonts for Chromium (browser and lighthouse collectors). Only the
# libraries live in the image; the browser binary is downloaded by postCreateCommand into
# the `ms_playwright` volume. Keep the version equal to playwright-core in
# packages/browser/package.json (a test checks it).
ARG PLAYWRIGHT_VERSION=1.65.2
RUN npx -y playwright-core@${PLAYWRIGHT_VERSION} install-deps chromium \
  && rm -rf /var/lib/apt/lists/* /root/.npm

# Mount point of the `ms_playwright` volume. Created here, owned by `node`: otherwise Docker
# creates the missing /home/node/.cache as root, and corepack can no longer write its cache.
RUN mkdir -p /home/node/.cache/ms-playwright && chown -R node:node /home/node/.cache
