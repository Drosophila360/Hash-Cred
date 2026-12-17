import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.dirname(backendDir);

async function loadRootEnv() {
  try {
    const contents = await readFile(path.join(repoRoot, ".env"), "utf8");
    for (const rawLine of contents.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const index = line.indexOf("=");
      if (index < 1) continue;
      const key = line.slice(0, index).trim();
      let value = line.slice(index + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      if (!(key in process.env)) process.env[key] = value;
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function detectLocalAnvil() {
  const configuredUrl = process.env.RPC_URL?.trim();
  const candidateUrl = configuredUrl || process.env.HASHCRED_LOCAL_RPC_URL || "http://127.0.0.1:8545";
  let endpoint;
  try { endpoint = new URL(candidateUrl); } catch { return; }
  if (!["127.0.0.1", "localhost", "::1"].includes(endpoint.hostname)) return;

  try {
    const request = new ethers.FetchRequest(candidateUrl);
    request.timeout = 1200;
    const provider = new ethers.JsonRpcProvider(request);
    const [network, clientVersion] = await Promise.all([provider.getNetwork(), provider.send("web3_clientVersion", [])]);
    if (!String(clientVersion).toLowerCase().includes("anvil")) return;

    process.env.RPC_URL = candidateUrl;
    process.env.HASHCRED_LOCAL_DEV = "true";
    if (!process.env.ISSUER_PRIVATE_KEY) {
      const manifestPath = path.join(repoRoot, "chain", "deployments", `${network.chainId}.json`);
      try {
        const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
        if (Number(manifest.chainId) === Number(network.chainId) && ethers.isAddress(manifest.deployerAddress)) {
          process.env.ISSUER_ADDRESS = manifest.deployerAddress;
        }
      } catch { /* The API will report missing deployment or signer readiness. */ }
    }
    console.log(`Detected local Anvil RPC on chain ${network.chainId}; backend will validate its deployment manifest.`);
  } catch { /* Keep the API available with NOT_CONFIGURED or UNAVAILABLE blockchain statuses. */ }
}

await loadRootEnv();
await detectLocalAnvil();
await import("../src/server.js");
