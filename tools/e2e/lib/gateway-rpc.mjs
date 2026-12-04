// Minimal Gateway WebSocket client for the two operator calls the drills need:
// `connect` and `sessions.abort`. Uses the WebSocket global built into Node 22+.

const DEFAULT_SCOPES = [
  "operator.read",
  "operator.write",
  "operator.admin",
  "operator.approvals",
  "operator.pairing",
];

export function gatewayRequest({
  url,
  token,
  method,
  params = {},
  scopes = DEFAULT_SCOPES,
  timeoutMs = 20_000,
}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    let nextId = 0;
    let settled = false;

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // ignore
      }
      if (error) reject(error);
      else resolve(value);
    };

    const timer = setTimeout(
      () => finish(new Error(`gateway RPC timed out: ${method}`)),
      timeoutMs,
    );

    const send = (name, payload) => {
      const id = `clawops-e2e-${++nextId}`;
      const response = new Promise((resolveCall, rejectCall) => {
        pending.set(id, { resolve: resolveCall, reject: rejectCall });
      });
      socket.send(JSON.stringify({ type: "req", id, method: name, params: payload }));
      return response;
    };

    socket.addEventListener("message", (event) => {
      let frame;
      try {
        frame = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (frame.type === "event" && frame.event === "connect.challenge") {
        send("connect", {
          minProtocol: 4,
          maxProtocol: 4,
          client: {
            id: "cli",
            version: "0.1.0",
            platform: process.platform,
            mode: "cli",
          },
          role: "operator",
          scopes,
          caps: [],
          commands: [],
          permissions: {},
          auth: { token },
          locale: "en-US",
          userAgent: "clawops-e2e/0.1.0",
        })
          .then(() => send(method, params))
          .then((response) => finish(null, response.payload))
          .catch((error) => finish(error));
        return;
      }
      if (frame.type === "res" && pending.has(frame.id)) {
        const call = pending.get(frame.id);
        pending.delete(frame.id);
        if (frame.ok) call.resolve(frame);
        else {
          const detail = frame.error?.message ?? "unknown gateway error";
          const type = frame.error?.type ?? "ERROR";
          call.reject(new Error(`${type}: ${detail}`));
        }
      }
    });

    socket.addEventListener("error", () => {
      finish(new Error(`gateway WebSocket error at ${url}`));
    });

    socket.addEventListener("close", () => {
      if (!settled) finish(new Error(`gateway WebSocket closed before ${method}`));
    });
  });
}

export async function abortSession({ url, token, sessionKey, runId }) {
  const params = { key: sessionKey };
  if (runId) params.runId = runId;
  return gatewayRequest({ url, token, method: "sessions.abort", params });
}

export async function sessionsList({ url, token, limit = 50 }) {
  return gatewayRequest({ url, token, method: "sessions.list", params: { limit } });
}
