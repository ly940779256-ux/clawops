import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
function option(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
}

const layoutDir = resolve(option("layout", ""));
const rawImage = option("image", "");
const image = rawImage.startsWith("http") ? rawImage : `https://${rawImage}`;
const statePath = resolve(option("state", `${layoutDir}.upload-state.json`));
const chunkSize = Number(option("chunk", String(4 * 1024 * 1024)));
const token = process.env.GHCR_TOKEN;
const username = process.env.GHCR_USER ?? "user";

if (!layoutDir || !image || !token) {
  console.error(
    "Usage: GHCR_TOKEN=... node tools/oci-chunked-push.mjs --layout <dir> --image ghcr.io/<owner>/<repo>:<tag> [--state file] [--chunk bytes]",
  );
  process.exit(2);
}

const match = image.match(/^(https?:\/\/[^/]+)\/(.+):([^:]+)$/);
if (!match) throw new Error(`Invalid image reference: ${image}`);
const [, registry, repository, tag] = match;
const basicAuth = `Basic ${Buffer.from(`${username}:${token}`).toString("base64")}`;
let auth = "";

async function authorizeRegistry() {
  const response = await fetch(
    `${registry}/token?service=ghcr.io&scope=repository:${repository}:pull,push`,
    { headers: { Authorization: basicAuth } },
  );
  if (!response.ok) {
    throw new Error(`Registry token request failed: ${response.status}`);
  }
  const body = await response.json();
  auth = `Bearer ${body.token}`;
}

await authorizeRegistry();
const state = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, "utf8"))
  : { blobs: {} };
state.blobs ??= {};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function saveState() {
  const temporary = `${statePath}.tmp`;
  writeFileSync(temporary, JSON.stringify(state, null, 2));
  renameSync(temporary, statePath);
}

async function request(url, options, accepted, attempts = 8) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...options,
        duplex: "half",
        headers: { Authorization: auth, ...options.headers },
        body: options.body?.(),
        signal: AbortSignal.timeout(120_000),
      });
      if (accepted.includes(response.status)) return response;
      const text = await response.text();
      const error = new Error(`${options.method} ${url} -> ${response.status} ${text.slice(0, 500)}`);
      error.status = response.status;
      throw error;
    } catch (error) {
      lastError = error;
      if (error.status === 401 || error.status === 403) throw error;
      if (error.status === 404 || error.status === 410) throw error;
      if (attempt === attempts) break;
      const delay = Math.min(30_000, 2_000 * 2 ** (attempt - 1));
      console.warn(`  retry ${attempt}/${attempts} in ${delay / 1000}s: ${error.message}`);
      await sleep(delay);
    }
  }
  throw lastError;
}

function uploadUrl(location, base) {
  return new URL(location, base).href;
}

async function blobExists(digest) {
  const response = await request(
    `${registry}/v2/${repository}/blobs/${digest}`,
    { method: "HEAD", body: () => undefined },
    [200, 404],
    5,
  );
  return response.status === 200;
}

async function startUpload() {
  const response = await request(
    `${registry}/v2/${repository}/blobs/uploads/`,
    { method: "POST", body: () => "", headers: { "content-length": "0" } },
    [202],
  );
  const location = response.headers.get("location");
  if (!location) throw new Error("Registry did not return an upload location");
  return uploadUrl(location, `${registry}/v2/${repository}/blobs/uploads/`);
}

async function uploadBlob(path, digest) {
  if (await blobExists(digest)) {
    console.log(`skip ${digest.slice(0, 20)} (already remote)`);
    return;
  }

  const size = statSync(path).size;
  let checkpoint = state.blobs[digest];
  if (!checkpoint || checkpoint.size !== size) {
    checkpoint = { uploaded: 0, size, location: null };
    state.blobs[digest] = checkpoint;
  }

  while (checkpoint.uploaded < size) {
    if (!checkpoint.location) {
      checkpoint.location = await startUpload();
      checkpoint.uploaded = 0;
      saveState();
    }

    const start = checkpoint.uploaded;
    const end = Math.min(size, start + chunkSize);
    const final = end === size;
    const url = new URL(checkpoint.location, registry);
    if (final) url.searchParams.set("digest", digest);

    try {
      const response = await request(
        url,
        {
          method: final ? "PUT" : "PATCH",
          headers: {
            "content-type": "application/octet-stream",
            "content-length": String(end - start),
            "content-range": `${start}-${end - 1}`,
          },
          body: () => createReadStream(path, { start, end: end - 1 }),
        },
        final ? [201] : [202, 204],
      );
      const nextLocation = response.headers.get("location");
      checkpoint.location = nextLocation
        ? uploadUrl(nextLocation, registry)
        : checkpoint.location;
      checkpoint.uploaded = end;
      saveState();
      console.log(`  ${digest.slice(0, 20)} ${checkpoint.uploaded}/${size}`);
    } catch (error) {
      if (error.status === 404 || error.status === 410 || error.status === 416) {
        console.warn(`  upload session is stale; restarting ${digest.slice(0, 20)}`);
        checkpoint.location = null;
        checkpoint.uploaded = 0;
        saveState();
        continue;
      }
      throw error;
    }
  }

  if (size === 0) {
    if (!checkpoint.location) checkpoint.location = await startUpload();
    const url = new URL(checkpoint.location, registry);
    url.searchParams.set("digest", digest);
    await request(url, {
      method: "PUT",
      headers: { "content-length": "0" },
      body: () => "",
    }, [201]);
  }

  delete state.blobs[digest];
  saveState();
  console.log(`done ${digest.slice(0, 20)}`);
}

const indexPath = resolve(layoutDir, "index.json");
const indexBytes = readFileSync(indexPath);
const index = JSON.parse(indexBytes.toString("utf8"));
const blobsDir = resolve(layoutDir, "blobs", "sha256");

for (const manifest of index.manifests ?? []) {
  const digest = manifest.digest.replace(/^sha256:/, "");
  const path = resolve(blobsDir, digest);
  if (existsSync(path)) await uploadBlob(path, `sha256:${digest}`);
}

const childFiles = new Set(
  (index.manifests ?? []).map((entry) => entry.digest.replace(/^sha256:/, "")),
);
for (const digest of readdirSync(blobsDir)) {
  if (!childFiles.has(digest)) {
    await uploadBlob(resolve(blobsDir, digest), `sha256:${digest}`);
  }
}

const manifestResponse = await request(
  `${registry}/v2/${repository}/manifests/${tag}`,
  {
    method: "PUT",
    headers: {
      "content-type": index.mediaType ?? "application/vnd.oci.image.index.v1+json",
    },
    body: () => indexBytes,
  },
  [200, 201],
);
console.log(`manifest status: ${manifestResponse.status}`);
console.log(`pushed ${image}`);
console.log(`digest: sha256:${createHash("sha256").update(indexBytes).digest("hex")}`);
