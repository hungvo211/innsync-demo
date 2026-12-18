# Innsync - VPS image: web app + shared-state API. Build context = repo root.
FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY index.html guest.html manifest.webmanifest icon.svg icon-192.png icon-512.png sw.js ./web/
COPY ocr ./web/ocr
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production WEB_ROOT=/app/web DB_PATH=/data/innsync.db PORT=10000
USER node
VOLUME /data
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:10000/healthz || exit 1
CMD ["node","--disable-warning=ExperimentalWarning","src/server.mjs"]
