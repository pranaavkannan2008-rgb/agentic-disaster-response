# Multi-stage edge deployment Dockerfile (Node 22 + Python 3.11)
FROM node:22-bookworm-slim AS builder

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 python3-pip && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY server.ts tsconfig.json ./
COPY disaster_response_ai ./disaster_response_ai

EXPOSE 3000
CMD ["npx", "tsx", "server.ts"]
