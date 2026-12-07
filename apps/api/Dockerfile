# DBDente API (Express + tsx) — production image
# migration ของ drizzle รันอัตโนมัติตอน API start (src/store.ts)
FROM node:22-bookworm-slim
WORKDIR /app
ENV TZ=Asia/Bangkok
COPY package.json package-lock.json ./
RUN npm ci && npm cache clean --force
COPY . .
RUN mkdir -p data && chown -R node:node /app/data
ENV NODE_ENV=production PORT=4000
USER node
EXPOSE 4000
CMD ["npx", "tsx", "src/server.ts"]
