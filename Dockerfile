FROM node:22-alpine
ENV NODE_ENV=production DB_PATH=/app/data/autoposter.db
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY config ./config
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts", "run"]
