FROM node:24-bookworm-slim AS builder
WORKDIR /workspace
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches patches
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY docs/package.json docs/package.json
COPY packages/cook/package.json packages/cook/package.json

RUN pnpm --filter cook --filter @yunyoujun/cook-server... install --frozen-lockfile --ignore-scripts

COPY apps/server apps/server
COPY packages/cook packages/cook
COPY packages/data/aliases.json packages/data/food.json packages/data/pantry.json packages/data/query.json packages/data/shelf-life.json packages/data/recipe.csv packages/data/incompatible-foods.csv packages/data/video-stats.json packages/data/
COPY cloudfunctions/cook-user-data/user-data.cjs cloudfunctions/cook-user-data/user-data.cjs
COPY cloudfunctions/cook-feedback/package.json cloudfunctions/cook-feedback/support.js cloudfunctions/cook-feedback/
COPY cloudfunctions/cook-ai-intent cloudfunctions/cook-ai-intent
COPY cloudfunctions/cook-ai-guidance cloudfunctions/cook-ai-guidance
COPY cloudfunctions/cook-fridge-vision cloudfunctions/cook-fridge-vision

RUN pnpm -C apps/server run build && pnpm --config.allow-unused-patches=true --filter @yunyoujun/cook-server --prod deploy /app/deploy --legacy

FROM node:24-bookworm-slim AS runtime
WORKDIR /app/cook-server
ENV NODE_ENV=production
ENV PORT=19142

COPY --from=builder /app/deploy ./
COPY --from=builder /workspace/packages/cook/package.json ./node_modules/@yunyoujun/cook/package.json
COPY --from=builder /workspace/packages/cook/dist ./node_modules/@yunyoujun/cook/dist
COPY --from=builder /workspace/apps/server/dist ./dist
COPY --from=builder /workspace/apps/server/migrations ./migrations
COPY --from=builder /workspace/cloudfunctions/cook-user-data/user-data.cjs ./cloudfunctions/cook-user-data/user-data.cjs
COPY --from=builder /workspace/cloudfunctions/cook-feedback ./cloudfunctions/cook-feedback
COPY --from=builder /workspace/cloudfunctions/cook-ai-intent ./cloudfunctions/cook-ai-intent
COPY --from=builder /workspace/cloudfunctions/cook-ai-guidance ./cloudfunctions/cook-ai-guidance
COPY --from=builder /workspace/cloudfunctions/cook-fridge-vision ./cloudfunctions/cook-fridge-vision

USER node
EXPOSE 19142
CMD ["node", "/app/cook-server/dist/entry-node.js"]
