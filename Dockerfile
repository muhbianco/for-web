# ============================================
# What this build can see, one line per file: docker/build-if-changed.sh hashes it to tell whether
# the image has to be built again. Only runs with --target inputs; nothing here reaches the image.
# ============================================
FROM node:24-alpine AS inputs-list
RUN --mount=type=bind,target=/ctx cd /ctx \
  && find . -type f -exec sha256sum {} + > /list \
  && find . ! -type d -exec stat -c '%a %N' {} + >> /list \
  && LC_ALL=C sort /list > /inputs

FROM scratch AS inputs
COPY --from=inputs-list /inputs /inputs

# ============================================
# Stage 1: Build the web client
#
# Ordered from what changes least to what changes in every push, so a push that only touches the
# client reuses the downloaded packages and the two SDKs. The daily prune on the host drops cache
# unused for 24 h; then everything runs again, with the same result.
# ============================================
FROM node:24-alpine AS builder

RUN apk add --no-cache git python3 make g++ patch

# Install pnpm
RUN corepack enable && corepack prepare pnpm@11.3.0 --activate

# Otherwise every `pnpm exec` below sees the copied files as newer than the install and repeats it
# (and the client's panda codegen with it).
ENV pnpm_config_verify_deps_before_run=false

WORKDIR /build

# Packages: only the lockfile decides them.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches/ patches/
RUN pnpm fetch

# The two SDKs (submodules).
COPY packages/client/package.json packages/client/
COPY packages/space-client/package.json packages/space-client/
COPY packages/space-core/package.json packages/space-core/
COPY packages/space-server/package.json packages/space-server/
COPY packages/stoat.js/ packages/stoat.js/
COPY packages/solid-livekit-components/ packages/solid-livekit-components/

# VoiceCallUpdate lives in our fork overlay: packages/stoat.js is still the
# upstream submodule, which VPS `git submodule update` resets to a clean SHA.
COPY docker/overlays/stoat.js-voice.patch /tmp/stoat.js-voice.patch
RUN grep -q 'voiceCallUpdate' packages/stoat.js/src/Client.ts || \
  patch -p1 -d packages/stoat.js < /tmp/stoat.js-voice.patch

RUN pnpm install --offline --frozen-lockfile --filter "stoat.js" --filter "solid-livekit-components" && \
  pnpm --filter stoat.js build && \
  pnpm --filter solid-livekit-components build

# The client and the Espaço packages. The install links them and runs the client's "prepare"
# (panda codegen).
COPY packages/client/ packages/client/
COPY packages/space-client/ packages/space-client/
COPY packages/space-core/ packages/space-core/
RUN pnpm install --offline --frozen-lockfile --filter "client..." && \
  pnpm --filter client exec node scripts/copyAssets.mjs

# Without the extract, a new message shows up as its hash in production.
RUN pnpm --filter client exec lingui extract && \
  pnpm --filter client exec lingui compile --typescript

# Build the client with placeholder env vars for runtime injection 
# these are replaced by inject.js at container run startup
ENV VITE_HOST=__VITE_HOST__
ENV VITE_API_URL=__VITE_API_URL__
ENV VITE_DEV_WS_URL=__VITE_WS_URL__
ENV VITE_DEV_MEDIA_URL=__VITE_MEDIA_URL__
ENV VITE_DEV_PROXY_URL=__VITE_PROXY_URL__
ENV VITE_DEV_GIFBOX_URL=__VITE_GIFBOX_URL__
ENV VITE_RNNOISE_WORKLET_CDN_URL=__VITE_RNNOISE_WORKLET_CDN_URL__
ENV VITE_DEEPFILTERNET_CDN_URL=__VITE_DEEPFILTERNET_CDN_URL__
ENV VITE_SILERO_VAD_CDN_URL=__VITE_SILERO_VAD_CDN_URL__

ARG BASE_PATH=/
ARG PWA_SCOPE
ENV BASE_PATH=${BASE_PATH}
ENV PWA_SCOPE=${PWA_SCOPE}

RUN pnpm --filter client exec vite build

# ============================================
# Stage 2: Minimal runtime image
# ============================================
FROM node:24-alpine

WORKDIR /app

# Copy the server package and install dependencies
COPY docker/package.json docker/inject.js ./
RUN npm install --omit=dev

# Copy built static assets stage 1
COPY --from=builder /build/packages/client/dist ./dist

# The hash of the inputs above. Built by hand it stays "unknown", which matches nothing.
ARG INPUTS=unknown
LABEL br.com.muhbianco.inputs=${INPUTS}

EXPOSE 5000

CMD ["npm", "start"]
