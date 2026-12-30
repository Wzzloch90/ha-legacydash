ARG BUILD_FROM=ghcr.io/home-assistant/base:latest
FROM ${BUILD_FROM}

RUN apk add --no-cache \
      nodejs \
      npm \
      chromium \
      nss \
      freetype \
      harfbuzz \
      ca-certificates \
      ttf-freefont \
      bash \
      dumb-init \
    && (apk add --no-cache font-noto-emoji ttf-dejavu || true) \
    && if [ ! -e /usr/bin/chromium ] && [ -e /usr/bin/chromium-browser ]; then ln -s /usr/bin/chromium-browser /usr/bin/chromium; fi

ENV CHROMIUM_PATH=/usr/bin/chromium \
    PUPPETEER_SKIP_DOWNLOAD=true \
    NODE_ENV=production

WORKDIR /app

COPY app/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY app/ ./
COPY run.sh /run.sh
RUN chmod +x /run.sh

EXPOSE 8099

ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["/run.sh"]
