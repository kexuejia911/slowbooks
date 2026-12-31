FROM node:24.24.0-alpine AS runtime
RUN apk add --no-cache --upgrade 'busybox>=1.38.0-r13' 'musl>=1.2.6-r9' 'musl-utils>=1.2.6-r9'

FROM runtime AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html tsconfig.json ./
COPY public ./public
COPY src ./src
COPY shared ./shared

FROM build AS web-cloudflare
RUN npm run build && npm prune --omit=dev
FROM build AS web-local
RUN npm run build:local

FROM runtime AS base
WORKDIR /app
ENV SLOWBOOKS_CONTAINER=1 NODE_ENV=production
COPY LICENSE NOTICE ./
COPY server ./server
COPY shared ./shared
RUN mkdir /app/data /app/backups && chown node:node /app/data /app/backups && echo '{"type":"module","license":"Apache-2.0"}' > package.json
USER node
EXPOSE 3000

FROM base AS local
COPY --from=web-local /app/node_modules/aws4fetch ./node_modules/aws4fetch
COPY --from=web-local /app/node_modules/saxes ./node_modules/saxes
COPY --from=web-local /app/node_modules/xmlchars ./node_modules/xmlchars
COPY --from=web-local /app/node_modules/csv-parse ./node_modules/csv-parse
COPY --from=web-local /app/dist ./dist
COPY editions/local ./editions/local
CMD ["node","editions/local/start.ts"]

FROM base AS cloudflare
COPY --from=web-cloudflare /app/node_modules ./node_modules
COPY --from=web-cloudflare /app/dist ./dist
COPY editions/cloudflare ./editions/cloudflare
CMD ["node","editions/cloudflare/start.ts"]
