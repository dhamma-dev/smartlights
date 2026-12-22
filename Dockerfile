# The smart-lights server as a small container: Node, the one package the pages need (three.js,
# which the server hands to the browser), and openssl to make the https certificate that phones
# insist on before they allow the camera.

# The packages are fetched on the machine doing the build, whatever kind of machine the image is
# for: there is nothing in them to compile. (three.js's own source tree is not served, so it goes.)
FROM --platform=$BUILDPLATFORM node:26-alpine AS packages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && rm -rf node_modules/three/src

FROM node:26-alpine
RUN apk add --no-cache openssl su-exec && mkdir /data && chown node:node /data
WORKDIR /app
# Everything the server saves (scans, the certificate, what was last playing) goes in /data.
ENV NODE_ENV=production DATA_DIR=/data
# Which commit this was built from: the server reports it at /api/health. It is written into
# the image as a file, not left as a setting: a container made afresh from a newer image can
# keep the old container's settings, and would then go on naming the old build.
ARG BUILD=unknown
COPY --from=packages /app/node_modules ./node_modules
COPY package.json server.js player.js wled.js store.js home.js mapper.js sun.js places.js ./
COPY public ./public
RUN printf '%s' "$BUILD" > build.txt
# Starts as root only long enough to make sure /data can be written to, then runs the server as
# an ordinary user (see the script).
COPY docker-entrypoint.sh /usr/local/bin/
VOLUME /data
# 8443: the phone app (https). 8080: the same without https, and the simulator at /sim.
EXPOSE 8080 8443
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s \
  CMD wget -q -O /dev/null http://127.0.0.1:${PORT:-8080}/api/config || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.js"]
