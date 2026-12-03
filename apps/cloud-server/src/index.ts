import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { db } from "./db.ts";

const app = new Hono();
app.use("*", cors());

app.get("/health", (c) => {
  db.prepare("SELECT 1").get();
  return c.json({ ok: true, status: "live" });
});

const port = Number(process.env.PORT ?? 4100);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`ClawOps cloud server listening on http://127.0.0.1:${info.port}`);
});
