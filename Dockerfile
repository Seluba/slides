# syntax=docker/dockerfile:1

FROM --platform=$BUILDPLATFORM oven/bun:1-slim AS bun-bin

FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS builder

ARG TARGETARCH
ARG PNPM_VERSION=12.0.0

COPY --from=bun-bin /usr/local/bin/bun /usr/local/bin/bun

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH

RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate

WORKDIR /src

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/cli/package.json packages/cli/package.json
COPY packages/deck-model/package.json packages/deck-model/package.json
COPY packages/deck-store/package.json packages/deck-store/package.json
COPY packages/mcp-server/package.json packages/mcp-server/package.json
COPY packages/slide-renderer/package.json packages/slide-renderer/package.json

RUN pnpm install --frozen-lockfile

COPY . .

RUN case "${TARGETARCH}" in \
      amd64) SLIDES_TARGET="linux-x64" ;; \
      arm64) SLIDES_TARGET="linux-arm64" ;; \
      *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
    && bun scripts/build-binary.ts --target "${SLIDES_TARGET}" \
    && cp "dist/slides-${SLIDES_TARGET}" /usr/local/bin/slides \
    && chmod 0755 /usr/local/bin/slides

FROM debian:bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      chromium \
      fonts-liberation \
      fonts-noto-color-emoji \
      tini \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /tmp/*

COPY --from=builder /usr/local/bin/slides /usr/local/bin/slides

ENV HOST=0.0.0.0 \
    PORT=4321 \
    SLIDES_ROOT=/work \
    SLIDES_CHROMIUM_PATH=/usr/bin/chromium \
    SLIDES_CHROMIUM_NO_SANDBOX=1 \
    XDG_CACHE_HOME=/opt/slides-cache

# Pre-extract the embedded @napi-rs/canvas native addon so non-root UIDs (`docker run -u ...`) work read-only
RUN mkdir -p /opt/slides-cache /work \
    && slides --version \
    && chmod -R a+rX /opt/slides-cache

WORKDIR /work
EXPOSE 4321

ENTRYPOINT ["/usr/bin/tini", "--", "slides"]
CMD ["serve"]
