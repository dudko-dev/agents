# syntax=docker/dockerfile:1
#
# The swarm's image for ECS Fargate (and for a local run). One image, two roles; the role is the
# argument:
#
#   docker build -f examples/swarm-aws/Dockerfile -t agent-swarm-aws .   # context = the monorepo root
#   docker run --rm -p 8080:8080 --env-file .env agent-swarm-aws gateway
#   docker run --rm --env-file .env agent-swarm-aws worker
#
# (The Lambda functions do not use it: they are a zip of dist/lambda - README "Deploying".)
#
# No secret is baked in: the provider key and the gateway's tokens come from Secrets Manager at
# run time (the task definition's `secrets`, or <NAME>_SECRET_ID). Runs as `node` (uid 1000) and
# needs no writable root filesystem - only a writable /tmp (the agent's per-run sandbox
# directory): locally `--read-only --tmpfs /tmp`; on ECS `readonlyRootFilesystem` and a volume at
# /tmp (deploy/terraform/ecs.tf).
#
# The runtime is distroless (glibc, no shell, no package manager): Node's binary from the official
# image, and the app. The app runs its TypeScript sources as they are (Node strips the types) -
# no bundle: the core's worker-thread subagents and its `run_js` sandbox load files of their own
# from node_modules.

# Node 22: the major of the Lambda functions' runtime (nodejs22.x, deploy/terraform/lambda.tf),
# so that a role runs on the same Node whichever way it is deployed. Pinned by tag, as the sibling
# ports' images are; for a build you ship, pin both by digest
# (`docker buildx imagetools inspect node:22-bookworm-slim`) with --build-arg.
ARG NODE_IMAGE=node:22-bookworm-slim
# Debian 12 (the glibc of node:*-bookworm), with libgcc and libstdc++ (what node needs).
ARG RUNTIME_IMAGE=gcr.io/distroless/cc-debian12:nonroot

FROM ${NODE_IMAGE} AS build
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /repo
# pnpm in the version package.json's `packageManager` names.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm --version
# The manifests of the projects the swarm needs, then the install: this layer stays cached until a
# dependency changes. (@dudko.dev/test-servers is a dev dependency of the agent and of this
# example; swarm-shared is the swarm's platform-independent part.)
COPY packages/agent/package.json packages/agent/
COPY packages/test-servers/package.json packages/test-servers/
COPY examples/swarm-shared/package.json examples/swarm-shared/
COPY examples/swarm-aws/package.json examples/swarm-aws/
RUN pnpm install --frozen-lockfile --filter "swarm-aws..."
# The sources: the agent and swarm-shared are built from this tree (workspace:*; swarm-shared ships
# JS - node_modules gets a copy of it below, and Node strips no types there).
COPY packages/agent packages/agent
COPY examples/swarm-shared examples/swarm-shared
COPY examples/swarm-aws examples/swarm-aws
RUN pnpm --filter @dudko.dev/agent build && pnpm --filter swarm-shared build
# A pruned production install of the swarm alone - its sources, its production dependencies, the
# agent's and swarm-shared's dist - resolved from the workspace lockfile. `deploy` copies workspace
# packages (injected); the repo keeps them linked for development, so the setting is given here
# only.
RUN pnpm --filter swarm-aws deploy --prod --config.inject-workspace-packages=true /out \
  && rm -rf /out/README.md
# The runtime's user: `node`, uid 1000 (as in the official image), with no shell.
RUN mkdir -p /rootfs/etc \
  && printf 'root:x:0:0:root:/root:/sbin/nologin\nnobody:x:65534:65534:nobody:/nonexistent:/sbin/nologin\nnode:x:1000:1000:node:/home/node:/sbin/nologin\n' > /rootfs/etc/passwd \
  && printf 'root:x:0:\nnogroup:x:65534:\nnode:x:1000:\n' > /rootfs/etc/group

FROM ${NODE_IMAGE} AS node

FROM ${RUNTIME_IMAGE} AS runtime
ENV NODE_ENV=production TMPDIR=/tmp HOME=/tmp
COPY --from=build /rootfs/etc/passwd /rootfs/etc/group /etc/
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
# Owned by root, read by `node`: the process cannot change its own code.
COPY --from=build /out /app
USER 1000:1000
# The gateway's port (PORT, or GATEWAY_PORT locally). The worker listens on nothing.
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/node", "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "/app/src/main.ts"]
