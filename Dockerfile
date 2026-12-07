FROM node:26-alpine

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/timetracker.db

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public
COPY scripts ./scripts

# Каталог тома должен принадлежать пользователю node, иначе база не создастся
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000

CMD ["node", "src/server.js"]
