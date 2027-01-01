FROM oven/bun:1.4.3-debian AS bun
FROM node:24.11.0-bookworm-slim

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
ENV HOME=/home/node CODEX_HOME=/home/node/.codex PLAYWRIGHT_BROWSERS_PATH=/opt/browsers TZ=UTC
WORKDIR /benchmark
ARG PLAYWRIGHT_VERSION
RUN apt-get update && apt-get install -y --no-install-recommends git ripgrep ca-certificates \
    && npm install -g @openai/codex@0.170.0 \
    && npm install --no-save "playwright@${PLAYWRIGHT_VERSION}" \
    && ./node_modules/.bin/playwright install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* /home/node/.npm \
    && mkdir -p /app /output /packages /home/node/.agents/skills /home/node/.codex \
    && chown -R node:node /app /output /packages /home/node

USER node
WORKDIR /app
RUN git init -q
CMD ["sleep", "infinity"]
