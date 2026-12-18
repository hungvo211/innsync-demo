# Innsync test deployment: web app + shared-state API (+ Channex connector when configured)
FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY index.html guest.html manifest.webmanifest icon.svg icon-192.png icon-512.png sw.js ./web/
COPY ocr ./web/ocr
ENV NODE_ENV=production WEB_ROOT=/app/web DB_PATH=/tmp/innsync.db
USER node
EXPOSE 10000
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.mjs"]
