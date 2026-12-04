import { lookup } from "node:dns/promises";
import { createConnection } from "node:net";
import { connect as connectTls } from "node:tls";

export type NetworkStage = "dns" | "tcp" | "tls" | "http" | null;

function tcpConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const finish = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function tlsConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connectTls({ host, port, servername: host });
    const finish = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("secureConnect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

export async function probeNetworkStages(
  rawUrl: string,
  timeoutMs = 2_000,
): Promise<NetworkStage> {
  const url = new URL(rawUrl);
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
  try {
    await lookup(url.hostname);
  } catch {
    return "dns";
  }
  if (!(await tcpConnect(url.hostname, port, timeoutMs))) return "tcp";
  if (url.protocol === "https:" && !(await tlsConnect(url.hostname, port, timeoutMs))) {
    return "tls";
  }
  return null;
}
