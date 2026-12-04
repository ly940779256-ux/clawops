#!/usr/bin/env node
// Scripted OpenAI-compatible model endpoint for ClawOps fault drills.
//
// OpenClaw's real agent loop talks to this process through a normal
// `models.providers.<id>` entry (`api: "openai-completions"`). The loop, the
// tool runtime, the hooks and the sub-agent manager are all real OpenClaw
// code; only the model's replies are scripted. That is what makes the drill
// deterministic without faking plugin hooks.
//
// Scenarios:
//   skill-loop      call `fault_probe` N times in a row (default 5), then finish
//   subagent-stuck  spawn a sub-agent, then keep it busy with `fault_sleep`
//                   until it is older than the sidecar's 300s threshold
//   passthrough     one text reply, no tool calls (smoke test)

import http from "node:http";

function parseArgs(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) continue;
    const key = token
      .slice(2)
      .replace(/-([a-z0-9])/g, (_match, letter) => letter.toUpperCase());
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      out[key] = "true";
      continue;
    }
    out[key] = next;
    index += 1;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const port = Number(args.port ?? 18801);
const scenario = args.scenario ?? "skill-loop";
const modelId = args.model ?? "fault-script";
const failures = Math.max(1, Number(args.failures ?? 5));
const skill = args.skill ?? "daily-report";
const childMarker = args.childMarker ?? "[fault-driver:child]";
const childSleepSeconds = Math.max(1, Number(args.childSeconds ?? 25));
const verbose = args.verbose !== "false";

const state = {
  requests: 0,
  toolCalls: 0,
  childStartedAt: 0,
  startedAt: Date.now(),
};

function log(message) {
  if (!verbose) return;
  console.log(`[model-stub] ${message}`);
}

function messageText(message) {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === "string" ? part.text : ""))
      .join("\n");
  }
  return "";
}

function countToolCalls(messages, name) {
  let count = 0;
  for (const message of messages) {
    if (message?.role !== "assistant" || !Array.isArray(message.tool_calls)) {
      continue;
    }
    for (const call of message.tool_calls) {
      if (call?.function?.name === name) count += 1;
    }
  }
  return count;
}

function mentionsChild(messages) {
  return messages.some((message) => messageText(message).includes(childMarker));
}

function usage() {
  return {
    prompt_tokens: 640,
    completion_tokens: 48,
    total_tokens: 688,
    prompt_tokens_details: { cached_tokens: 0 },
    completion_tokens_details: { reasoning_tokens: 0 },
  };
}

function nextId() {
  state.requests += 1;
  return `chatcmpl-fault-${state.requests}`;
}

let seq = 0;
function nextToolCallId() {
  seq += 1;
  return `call_fault_${seq}`;
}

function toolCall(name, argsObject) {
  state.toolCalls += 1;
  return {
    id: nextToolCallId(),
    type: "function",
    function: { name, arguments: JSON.stringify(argsObject) },
  };
}

function decide(messages) {
  if (scenario === "passthrough") {
    return { text: "fault-driver passthrough complete" };
  }

  if (scenario === "skill-loop") {
    const seen = countToolCalls(messages, "fault_probe");
    if (seen < failures) {
      return {
        toolCall: toolCall("fault_probe", {
          skill,
          attempt: seen + 1,
          reason: "scripted skill-loop drill",
        }),
      };
    }
    return {
      text: `fault_probe failed ${seen} times; drill finished.`,
    };
  }

  if (scenario === "subagent-stuck") {
    if (mentionsChild(messages)) {
      if (state.childStartedAt === 0) {
        state.childStartedAt = Date.now();
        log(`child session started at ${new Date(state.childStartedAt).toISOString()}`);
      }
      const sleeps = countToolCalls(messages, "fault_sleep");
      const yields = countToolCalls(messages, "sessions_yield");
      if (sleeps === 0) {
        return {
          toolCall: toolCall("fault_sleep", {
            seconds: childSleepSeconds,
            attempt: 1,
          }),
        };
      }
      if (yields === 0) {
        // Ending the child turn is what emits llm_output (and therefore token
        // usage) while the sub-agent run stays registered as paused.
        return {
          toolCall: toolCall("sessions_yield", {
            waitFor: "message",
            acknowledgment: "fault-driver drill: sub-agent paused, waiting for a continuation",
          }),
        };
      }
      return { text: `child stayed busy for ${sleeps} sleeps; drill finished.` };
    }
    const spawns = countToolCalls(messages, "sessions_spawn");
    if (spawns === 0) {
      return {
        toolCall: toolCall("sessions_spawn", {
          task: `${childMarker} Stay busy: call fault_sleep once, then call sessions_yield with waitFor "message" and stay paused. Do not answer early.`,
          label: "fault-driver stuck subagent",
          runtime: "subagent",
          mode: "run",
          expectsCompletionMessage: false,
        }),
      };
    }
    return { text: "sub-agent spawned; parent turn can end." };
  }

  return { text: `unknown stub scenario: ${scenario}` };
}

function completionBody(decision) {
  const message = decision.toolCall
    ? { role: "assistant", content: null, tool_calls: [decision.toolCall] }
    : { role: "assistant", content: decision.text };
  return {
    id: nextId(),
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: modelId,
    choices: [
      {
        index: 0,
        message,
        finish_reason: decision.toolCall ? "tool_calls" : "stop",
      },
    ],
    usage: usage(),
  };
}

function writeSse(res, decision) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const id = nextId();
  const created = Math.floor(Date.now() / 1000);
  const chunk = (payload) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
  const base = { id, object: "chat.completion.chunk", created, model: modelId };

  chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] });
  if (decision.toolCall) {
    chunk({
      ...base,
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              { index: 0, id: decision.toolCall.id, type: "function", function: decision.toolCall.function },
            ],
          },
          finish_reason: null,
        },
      ],
    });
  } else {
    chunk({
      ...base,
      choices: [{ index: 0, delta: { content: decision.text }, finish_reason: null }],
    });
  }
  chunk({
    ...base,
    choices: [
      { index: 0, delta: {}, finish_reason: decision.toolCall ? "tool_calls" : "stop" },
    ],
  });
  chunk({ ...base, choices: [], usage: usage() });
  res.write("data: [DONE]\n\n");
  res.end();
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && (req.url === "/health" || req.url === "/v1/health")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ok: true,
        scenario,
        model: modelId,
        requests: state.requests,
        tool_calls: state.toolCalls,
        uptime_sec: Math.floor((Date.now() - state.startedAt) / 1000),
      }),
    );
    return;
  }

  if (req.method === "GET" && req.url === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: modelId, object: "model" }] }));
    return;
  }

  if (req.method !== "POST" || !req.url?.startsWith("/v1/chat/completions")) {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "not found", type: "invalid_request_error" } }));
    return;
  }

  let body = "";
  req.on("data", (part) => {
    body += part;
  });
  req.on("end", () => {
    let request;
    try {
      request = JSON.parse(body);
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "invalid JSON", type: "invalid_request_error" } }));
      return;
    }
    const messages = Array.isArray(request.messages) ? request.messages : [];
    const decision = decide(messages);
    const toolsSeen = messages
      .filter((message) => message.role === "tool")
      .map((message) => String(message.tool_call_id ?? ""))
      .length;
    log(
      `request #${state.requests + 1} scenario=${scenario} messages=${messages.length} toolResults=${toolsSeen} -> ${decision.toolCall ? `tool:${decision.toolCall.function.name}` : "text"}`,
    );
    if (request.stream === true) writeSse(res, decision);
    else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(completionBody(decision)));
    }
  });
});

server.listen(port, "127.0.0.1", () => {
  log(
    `listening on http://127.0.0.1:${port}/v1 scenario=${scenario} model=${modelId} failures=${failures} childSleep=${childSleepSeconds}s`,
  );
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });
}
