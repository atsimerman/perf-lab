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

# --- Phase 4 (Lighthouse / Playwright collector), NOT installed yet -------------------
# Chromium needs system libraries. The simplest way is to let Playwright install them:
#   RUN npx -y playwright@<pinned> install-deps chromium
# which pulls in, among others: libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2
#   libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2
#   libpango-1.0-0 libcairo2 fonts-liberation fonts-noto-color-emoji
# The browser binary itself should go to a named volume (PLAYWRIGHT_BROWSERS_PATH) and be
# installed by `npx playwright install chromium` in postCreateCommand, not baked in here.
# Chromium also needs more shared memory than Docker's 64 MB default: add to the `app`
# service in docker-compose.yml either `shm_size: 1gb` or `ipc: host`.
# --------------------------------------------------------------------------------------
