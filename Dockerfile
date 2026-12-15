FROM cloudflare/cloudflared:latest AS cloudflared

FROM node:22-alpine
COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/cloudflared
WORKDIR /app
COPY server.js setup.js watcher.js ./
COPY panel ./panel
RUN mkdir /data && chown node:node /data
USER node
ENV DATA_DIR=/data NODE_ENV=production
EXPOSE 7000 7443
CMD ["node", "server.js"]
