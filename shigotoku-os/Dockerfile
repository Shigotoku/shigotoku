# Shigotoku OS MCP サーバー(v0)。ビルド工程なし(Node 22 の型除去実行)。
# ビルドコンテキストは shigotoku-os/ ディレクトリ。※未ビルド検証(docker 未使用環境で作成)
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/storage/package.json packages/storage/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/bridge/package.json packages/bridge/package.json
COPY apps/server/package.json apps/server/package.json
RUN npm ci --omit=dev --workspace @shigotoku-os/server --include-workspace-root=false

COPY packages packages
COPY apps apps

USER node
EXPOSE 8080
CMD ["node", "apps/server/src/index.ts"]
