# Headlamp plugin image: the built plugin in /plugins/konstruct. Headlamp's
# initContainer copies it into its plugins folder
# (tenants/platform/headlamp/base/helm-values.yaml). Built by
# .github/workflows/build-headlamp-plugin.yaml for linux/amd64 and linux/arm64.

# The bundle is plain JavaScript, so it is built once on the build platform.
FROM --platform=$BUILDPLATFORM node:22.21-alpine AS builder
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npm run build \
 && mkdir -p /out/konstruct \
 && cp dist/main.js package.json /out/konstruct/

FROM busybox:1.37
COPY --from=builder --chown=65532:65532 /out/konstruct /plugins/konstruct
USER 65532:65532
