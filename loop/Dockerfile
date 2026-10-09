FROM node:22-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
      git postgresql-client curl jq ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN npm install -g @anthropic-ai/claude-code
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npm install -g playwright && playwright install --with-deps chromium \
    && chmod -R a+rwX /ms-playwright
RUN mkdir -p /home/node/.claude && chown node:node /home/node/.claude
USER node
WORKDIR /work
ENV CLAUDE_CONFIG_DIR=/home/node/.claude
