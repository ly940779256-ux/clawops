import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import type { Command, UplinkEvent } from "@clawops/contract";
import type { SidecarConfig } from "./config.ts";

interface RuntimeState {
  boot_id: string;
  seq: number;
  restarts: number;
  last_fault_ts: number | null;
}

const REQUEST_TIMEOUT_MS = 3_000;

type FetchImplementation = typeof fetch;

export class Uplink {
  private readonly config: SidecarConfig;
  private readonly statePath: string;
  private readonly outboxPath: string;
  private readonly fetchImpl: FetchImplementation;
  private state: RuntimeState;
  private pending: UplinkEvent[];
  private flushing: Promise<void> = Promise.resolve();

  constructor(config: SidecarConfig, fetchImpl: FetchImplementation = fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
    mkdirSync(config.stateDir, { recursive: true });
    this.statePath = resolve(config.stateDir, "runtime.json");
    this.outboxPath = resolve(config.stateDir, "outbox.jsonl");
    this.state = this.loadState();
    this.state.restarts += 1;
    this.pending = this.loadOutbox();
    this.persist();
  }

  private loadState(): RuntimeState {
    if (!existsSync(this.statePath)) {
      return { boot_id: randomUUID(), seq: 0, restarts: 0, last_fault_ts: null };
    }
    try {
      const parsed = JSON.parse(
        readFileSync(this.statePath, "utf8"),
      ) as Partial<RuntimeState>;
      return {
        boot_id:
          typeof parsed.boot_id === "string" && parsed.boot_id.length > 0
            ? parsed.boot_id
            : randomUUID(),
        seq: Number(parsed.seq ?? 0),
        restarts: Number(parsed.restarts ?? 0),
        last_fault_ts:
          typeof parsed.last_fault_ts === "number"
            ? parsed.last_fault_ts
            : null,
      };
    } catch {
      return { boot_id: randomUUID(), seq: 0, restarts: 0, last_fault_ts: null };
    }
  }

  private loadOutbox(): UplinkEvent[] {
    if (!existsSync(this.outboxPath)) return [];
    const events: UplinkEvent[] = [];
    for (const line of readFileSync(this.outboxPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line) as UplinkEvent);
      } catch {
        continue;
      }
    }
    return events;
  }

  private persist(): void {
    writeFileSync(this.statePath, JSON.stringify(this.state, null, 2));
  }

  private rewriteOutbox(): void {
    writeFileSync(
      this.outboxPath,
      this.pending.map((event) => JSON.stringify(event)).join("\n"),
    );
  }

  get seq(): number {
    return this.state.seq;
  }

  get bootId(): string {
    return this.state.boot_id;
  }

  get restarts(): number {
    return this.state.restarts;
  }

  get lastFaultTs(): number | null {
    return this.state.last_fault_ts;
  }

  get outboxDepth(): number {
    return this.pending.length;
  }

  nextSeq(): number {
    this.state.seq += 1;
    return this.state.seq;
  }

  markFault(ts: number): void {
    this.state.last_fault_ts = ts;
    this.persist();
  }

  private authHeaders(contentType = false): Record<string, string> {
    return {
      ...(contentType ? { "content-type": "application/json" } : {}),
      ...(this.config.instanceToken
        ? { authorization: `Bearer ${this.config.instanceToken}` }
        : {}),
    };
  }

  private async send(event: UplinkEvent): Promise<boolean> {
    try {
      const response = await this.fetchImpl(`${this.config.cloudUrl}/api/events`, {
        method: "POST",
        headers: this.authHeaders(true),
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async post(event: UplinkEvent): Promise<boolean> {
    this.pending.push(event);
    appendFileSync(this.outboxPath, `${JSON.stringify(event)}\n`);
    this.persist();

    await this.flush();
    return !this.pending.includes(event);
  }

  async flush(): Promise<void> {
    const run = () => this.flushPending();
    this.flushing = this.flushing.then(run, run);
    return this.flushing;
  }

  private async flushPending(): Promise<void> {
    while (this.pending.length > 0) {
      const event = this.pending[0];
      if (!event) return;
      if (!(await this.send(event))) {
        this.rewriteOutbox();
        return;
      }
      this.pending.shift();
      this.rewriteOutbox();
    }
  }

  async pollCommand(): Promise<Command | null> {
    try {
      const response = await this.fetchImpl(
        `${this.config.cloudUrl}/api/commands/pending?instance_id=${encodeURIComponent(this.config.instanceId)}`,
        {
          headers: this.authHeaders(),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      if (!response.ok) return null;
      const body = (await response.json()) as Command | null;
      return body && typeof body === "object" && "kind" in body ? body : null;
    } catch {
      return null;
    }
  }

  async ack(taskId: string, commandId: string): Promise<boolean> {
    try {
      const response = await this.fetchImpl(
        `${this.config.cloudUrl}/api/commands/${encodeURIComponent(taskId)}/ack`,
        {
          method: "POST",
          headers: this.authHeaders(true),
          body: JSON.stringify({
            command_id: commandId,
            instance_id: this.config.instanceId,
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
      return response.ok;
    } catch {
      return false;
    }
  }
}
