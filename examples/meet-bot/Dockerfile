# syntax=docker/dockerfile:1
#
# The Meet server with its browser.
#
#   docker build -f examples/meet-bot/Dockerfile -t meet-bot .     # context = the monorepo root
#
# No secret and no config is baked in: keys come from the environment, the config is mounted
# (README, "Run it"). Runs as `node` (uid 1000) and writes nothing but to /tmp.

ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS build
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm --version
COPY packages/agent/package.json packages/agent/
COPY packages/agent-web/package.json packages/agent-web/
COPY packages/agent-web-ui/package.json packages/agent-web-ui/
COPY packages/test-servers/package.json packages/test-servers/
COPY examples/meet-bot/package.json examples/meet-bot/
RUN pnpm install --frozen-lockfile --filter "meet-bot..."
COPY packages/agent packages/agent
COPY packages/agent-web packages/agent-web
COPY packages/agent-web-ui packages/agent-web-ui
COPY examples/meet-bot examples/meet-bot
RUN pnpm --filter @dudko.dev/agent --filter @dudko.dev/agent-web build \
  && pnpm --filter @dudko.dev/agent-web-ui build \
  && pnpm --filter meet-bot deploy --prod --config.inject-workspace-packages=true /out

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production HOME=/tmp HOST=0.0.0.0 PORT=8080 \
  MEET_BOT_CONFIG=/config/meet-bot.json PLAYWRIGHT_BROWSERS_PATH=/browsers
WORKDIR /app
# Owned by root, read by `node`: the process cannot change its own code.
COPY --from=build /out /app
# The browser of the Playwright that is installed, and the system packages it needs.
RUN node node_modules/playwright/cli.js install --with-deps --only-shell chromium \
  && apt-get install -y --no-install-recommends tini \
  && rm -rf /var/lib/apt/lists/*
USER 1000:1000
EXPOSE 8080
# Every browser leaves orphans behind: as PID 1 tini collects them, Node does not.
ENTRYPOINT ["tini", "--", "node", "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "/app/src/main.ts"]
