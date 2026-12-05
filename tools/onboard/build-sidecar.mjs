import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const entry = resolve(root, "apps", "sidecar", "src", "index.ts");
const output = resolve(root, "apps", "sidecar", "standalone.mjs");
const contract = resolve(root, "packages", "contract", "src", "index.ts");

mkdirSync(dirname(output), { recursive: true });

try {
  const { build } = await import("esbuild");
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    alias: { "@clawops/contract": contract },
    external: ["@earendil-works/*", "hono", "@hono/*"],
    outfile: output,
    logLevel: "info",
  });
} catch (error) {
  console.error(
    `sidecar bundle failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}

console.log(`sidecar bundle: ${output}`);
