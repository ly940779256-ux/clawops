FROM mcr.microsoft.com/azurelinux/base/nodejs:24@sha256:2a3f16227988c4ac3900224e04189fde22abdd79acaa2ee7e1616775068dbba0 AS dependencies

WORKDIR /app
RUN tdnf install -y python3 make gcc gcc-c++ \
  && tdnf clean all
COPY package.json package-lock.json ./
COPY packages/contract/package.json packages/contract/package.json
COPY apps/cloud-server/package.json apps/cloud-server/package.json
COPY apps/agent-plugin/package.json apps/agent-plugin/package.json
COPY apps/sidecar/package.json apps/sidecar/package.json
COPY tools/mock-server/package.json tools/mock-server/package.json
RUN npm ci --omit=dev --workspace @clawops/cloud-server --workspace @clawops/mock-server --workspace @clawops/sidecar \
  && PREBUILD="linux-$(node -p process.arch).node" \
  && find node_modules/better-sqlite3/prebuilds -type f ! -name "$PREBUILD" -delete \
  && rm -rf node_modules/better-sqlite3/deps \
    node_modules/better-sqlite3/src \
    node_modules/better-sqlite3/build \
    node_modules/better-sqlite3/binding.gyp \
  && npm cache clean --force


FROM mcr.microsoft.com/azurelinux/base/nodejs:24@sha256:2a3f16227988c4ac3900224e04189fde22abdd79acaa2ee7e1616775068dbba0 AS runtime

LABEL org.opencontainers.image.source="https://github.com/ly940779256-ux/clawops"
LABEL org.opencontainers.image.title="ClawOps"
LABEL org.opencontainers.image.description="ClawOps OpenClaw cloud operations fallback service"

WORKDIR /app
RUN tdnf install -y tar gzip \
  && tdnf clean all
COPY --from=dependencies /app/node_modules node_modules
COPY package.json package-lock.json ./
COPY packages/contract packages/contract
COPY apps/cloud-server apps/cloud-server
COPY apps/agent-plugin apps/agent-plugin
COPY apps/sidecar apps/sidecar
COPY tools/mock-server tools/mock-server
COPY tools/onboard tools/onboard
COPY tsconfig.base.json tsconfig.base.json

RUN node tools/onboard/build-bundle.mjs /app/clawops-connector.tar.gz \
  && echo "clawops:x:10001:10001:ClawOps:/tmp:/sbin/nologin" >> /etc/passwd \
  && echo "clawops:x:10001:" >> /etc/group \
  && mkdir -p /data \
  && chown -R 10001:10001 /data

ENV NODE_ENV=production
ENV PORT=4100
ENV CLAWOPS_DATA_DIR=/data
ENV CLAWOPS_CONNECTOR_ARCHIVE=/app/clawops-connector.tar.gz
ENV HOME=/tmp

USER clawops
EXPOSE 4100
CMD ["node", "apps/cloud-server/src/index.ts"]
