FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build:esm

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && mkdir /app/data \
    && chown node:node /app/data
COPY --from=build /app/dist ./dist
COPY examples/desk ./examples/desk
USER node
EXPOSE 3210
CMD ["node", "examples/desk/server.mjs"]
