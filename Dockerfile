FROM node:24-bookworm-slim AS build
ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH
RUN npm install -g pnpm@12.15.0
WORKDIR /quire
COPY . .
RUN pnpm install --frozen-lockfile --filter quire --filter @quire/shared --filter @quire/server-node --filter @quire/app
RUN pnpm --filter @quire/shared build && pnpm --filter @quire/app build && pnpm --filter @quire/server-node build
WORKDIR /runtime
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/server-node/package.json packages/server-node/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --offline --prod --frozen-lockfile --filter @quire/server-node...

FROM node:24-bookworm-slim
WORKDIR /quire
ENV NODE_ENV=production QUIRE_DATA_DIR=/data QUIRE_PORT=8787
COPY --from=build /runtime ./
COPY --from=build /quire/packages/server-node/dist packages/server-node/dist/
COPY --from=build /quire/packages/shared/dist packages/shared/dist/
COPY --from=build /quire/packages/app/dist packages/app/dist/
COPY --from=build /quire/packages/server-cloudflare/migrations packages/server-cloudflare/migrations/
WORKDIR /quire/packages/server-node
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8787
CMD ["node", "dist/main.js"]
