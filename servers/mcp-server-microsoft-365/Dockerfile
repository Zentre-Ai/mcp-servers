FROM node:22-alpine AS builder
WORKDIR /app
RUN apk add --no-cache python3 py3-pip
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src/ ./src/
COPY parser/ ./parser/
RUN npm run build && npm prune --omit=dev && rm -rf node_modules/.cache

FROM node:22-alpine
RUN apk add --no-cache python3
WORKDIR /app
COPY --from=builder /app/build ./build
COPY --from=builder /app/node_modules ./node_modules
COPY package*.json ./
USER node
EXPOSE 3000
HEALTHCHECK CMD wget -q --spider http://127.0.0.1:${PORT:-3000}/health || exit 1
CMD ["node", "build/index.js"]
