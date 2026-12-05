import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const output = resolve(process.argv[2] ?? resolve(root, "clawops-connector.tar.gz"));

if (!existsSync(resolve(root, "node_modules", "@clawops", "contract"))) {
  console.error("node_modules is missing or incomplete; run npm install first.");
  process.exit(1);
}
mkdirSync(dirname(output), { recursive: true });

const plugin = spawnSync(
  process.execPath,
  [resolve(root, "tools", "onboard", "build-plugin.mjs")],
  { cwd: root, stdio: "inherit" },
);
if (plugin.error || plugin.status !== 0) {
  console.error(plugin.error?.message ?? "plugin bundle failed");
  process.exit(plugin.status ?? 1);
}

const sidecar = spawnSync(
  process.execPath,
  [resolve(root, "tools", "onboard", "build-sidecar.mjs")],
  { cwd: root, stdio: "inherit" },
);
if (sidecar.error || sidecar.status !== 0) {
  console.error(sidecar.error?.message ?? "sidecar bundle failed");
  process.exit(sidecar.status ?? 1);
}

const result = spawnSync(
  "tar",
  [
    "--force-local",
    "--dereference",
    "--hard-dereference",
    "--exclude=node_modules/@clawops",
    "-czf",
    output,
    "apps/agent-plugin",
    "apps/sidecar",
    "packages/contract",
    "tools/onboard",
    "node_modules",
    "package.json",
    "package-lock.json",
    "tsconfig.base.json",
  ],
  { cwd: root, stdio: "inherit" },
);

if (result.error) {
  console.error(`failed to run tar: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status ?? 1);
console.log(`connector bundle: ${output}`);
