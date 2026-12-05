import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const entry = resolve(root, "apps", "agent-plugin", "src", "index.ts");
const output = resolve(root, "apps", "agent-plugin", "dist", "index.js");

mkdirSync(dirname(output), { recursive: true });

try {
  const { build } = await import("esbuild");
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    outfile: output,
    logLevel: "info",
  });
} catch (error) {
  console.error(
    `plugin bundle failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}

console.log(`plugin bundle: ${output}`);
