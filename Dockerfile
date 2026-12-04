# API de pedidos do personalizador (server/index.js) — usado no Google Cloud Run
FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY server ./server

# Cloud Run injeta PORT (8080); o servidor já lê process.env.PORT
EXPOSE 8080
CMD ["node", "server/index.js"]
