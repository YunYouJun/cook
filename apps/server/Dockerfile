FROM node:24-bookworm-slim AS builder
WORKDIR /workspace
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY docs/package.json docs/package.json
COPY packages/cook/package.json packages/cook/package.json
COPY packages/data/package.json packages/data/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN pnpm --filter @yunyoujun/cook-server... install --frozen-lockfile --ignore-scripts

COPY apps/server apps/server
COPY cloudfunctions/cook-user-data/user-data.cjs cloudfunctions/cook-user-data/user-data.cjs
COPY cloudfunctions/cook-feedback/support.js cloudfunctions/cook-feedback/support.js
COPY cloudfunctions/cook-ai-intent cloudfunctions/cook-ai-intent
COPY cloudfunctions/cook-ai-guidance cloudfunctions/cook-ai-guidance
COPY cloudfunctions/cook-fridge-vision cloudfunctions/cook-fridge-vision

RUN pnpm -C apps/server run build && pnpm --filter @yunyoujun/cook-server --prod deploy /app/deploy --legacy

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=builder /app/deploy ./
COPY --from=builder /workspace/apps/server/dist ./dist
COPY --from=builder /workspace/apps/server/migrations ./migrations
COPY --from=builder /workspace/cloudfunctions/cook-user-data/user-data.cjs ./cloudfunctions/cook-user-data/user-data.cjs
COPY --from=builder /workspace/cloudfunctions/cook-feedback/support.js ./cloudfunctions/cook-feedback/support.js
COPY --from=builder /workspace/cloudfunctions/cook-ai-intent ./cloudfunctions/cook-ai-intent
COPY --from=builder /workspace/cloudfunctions/cook-ai-guidance ./cloudfunctions/cook-ai-guidance
COPY --from=builder /workspace/cloudfunctions/cook-fridge-vision ./cloudfunctions/cook-fridge-vision

USER node
EXPOSE 3000
CMD ["node", "dist/entry-node.js"]
