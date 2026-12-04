FROM ghcr.io/openclaw/openclaw:2026.12.1@sha256:0085050fc72d6c4388e1369d189e849a2bce66390134cdd7ddf5568ddda27541

WORKDIR /app
USER root
ENV OPENCLAW_STATE_DIR=/opt/clawops/seed
ENV OPENCLAW_CONFIG_PATH=/opt/clawops/seed/openclaw.json
ENV CLAWOPS_CLOUD_URL=http://host.docker.internal:4200

RUN mkdir -p /opt/clawops/seed /opt/clawops/seed-workspace

RUN --mount=type=secret,id=deepseek_key,required=true \
    openclaw plugins install @openclaw/deepseek-provider --accept-capabilities

RUN --mount=type=secret,id=deepseek_key,required=true \
    openclaw plugins install @openclaw/feishu --accept-capabilities \
    && rm -rf \
      /opt/clawops/seed/extensions/feishu/node_modules/@larksuiteoapi/node-sdk/types \
      /opt/clawops/seed/extensions/feishu/node_modules/@larksuiteoapi/node-sdk/es \
      /opt/clawops/seed/extensions/feishu/node_modules/zod/src

RUN --mount=type=secret,id=deepseek_key,required=true \
    DEEPSEEK_API_KEY="$(cat /run/secrets/deepseek_key)" \
       openclaw onboard \
         --non-interactive --accept-risk --mode local \
         --auth-choice deepseek-api-key --deepseek-api-key "$DEEPSEEK_API_KEY" \
         --secret-input-mode plaintext \
         --gateway-port 18789 --gateway-bind loopback \
         --skip-health --skip-channels --skip-skills --skip-ui \
         --no-install-daemon --workspace /opt/clawops/seed-workspace

COPY tools/fixtures/openclaw-test/scenario-driver.mjs /opt/clawops/scenario-driver.mjs
COPY tools/fixtures/openclaw-test/scenario-1.patch.json /opt/clawops/scenario-1.patch.json
COPY tools/fixtures/openclaw-test/entrypoint.sh /opt/clawops/entrypoint.sh
COPY tools/fixtures/openclaw-test/inject.sh /opt/clawops/inject.sh

RUN chmod +x /opt/clawops/entrypoint.sh /opt/clawops/inject.sh \
  && chown -R node:node /opt/clawops

ENV OPENCLAW_STATE_DIR=/home/node/.openclaw
ENV OPENCLAW_CONFIG_PATH=/home/node/.openclaw/openclaw.json

USER node
EXPOSE 18789
ENTRYPOINT ["/opt/clawops/entrypoint.sh"]
