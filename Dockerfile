FROM mcr.microsoft.com/devcontainers/typescript-node:22-bookworm@sha256:1496646b51a0aef4e76367a6bd5607a2b2bfeadfdd92026b9f2ec691bc0d25d9

LABEL org.opencontainers.image.source="https://github.com/ly940779256-ux/clawops"
LABEL org.opencontainers.image.title="ClawOps"
LABEL org.opencontainers.image.description="ClawOps OpenClaw cloud operations fallback service"

WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contract/package.json packages/contract/package.json
COPY apps/cloud-server/package.json apps/cloud-server/package.json
COPY apps/agent-plugin/package.json apps/agent-plugin/package.json
COPY tools/mock-server/package.json tools/mock-server/package.json
RUN npm ci

COPY tsconfig.base.json ./
COPY packages/contract packages/contract
COPY apps/cloud-server apps/cloud-server
COPY tools/mock-server tools/mock-server

ENV NODE_ENV=production
ENV PORT=4100
ENV CLAWOPS_DATA_DIR=/data
RUN mkdir -p /data && chown -R node:node /data

USER node
EXPOSE 4100
CMD ["npm", "run", "start", "-w", "@clawops/cloud-server"]
