FROM node:24-bookworm-slim

ARG PNPM_VERSION=12.0.0
ARG PLAYWRIGHT_VERSION=1.64.0

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      git \
      openssh-client \
      sudo \
    && corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate \
    && npx -y playwright@${PLAYWRIGHT_VERSION} install --with-deps chromium \
    && chmod -R a+rX /opt/pw-browsers \
    && apt-get clean && rm -rf /var/lib/apt/lists/* /root/.npm /root/.cache /tmp/*

# Allow the default node user passwordless sudo inside the devcontainer
RUN echo "node ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/node \
    && chmod 0440 /etc/sudoers.d/node

USER node
WORKDIR /workspaces/slides
