import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { Wallet } from "ethers";

const PORT = 4199;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const CONFIGURED_PORT = 4200;
const CONFIGURED_BASE_URL = `http://127.0.0.1:${CONFIGURED_PORT}`;
const INVALID_CONFIG_PORT = 4201;
const INVALID_CONFIG_BASE_URL = `http://127.0.0.1:${INVALID_CONFIG_PORT}`;
const TEST_EVM_PRIVATE_KEY = Wallet.createRandom().privateKey;

function startApi(port, env) {
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: new URL(".", import.meta.url),
    env: {
      ...process.env,
      PORT: String(port),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  return { child, getStderr: () => stderr };
}

async function waitForApi(baseUrl, getStderr) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw new Error(`API did not start: ${getStderr()}`);
}

async function post(baseUrl, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { response, data: await response.json() };
}

const unconfigured = startApi(PORT, {
  ANCHOR_REGISTRY_ADDRESS: "",
  ISSUER_PRIVATE_KEY: "",
  RPC_URL: "",
});
const configuredUnreachable = startApi(CONFIGURED_PORT, {
  ANCHOR_REGISTRY_ADDRESS: "0x0000000000000000000000000000000000000001",
  ISSUER_PRIVATE_KEY: TEST_EVM_PRIVATE_KEY,
  RPC_URL: "http://127.0.0.1:45999",
});
const invalidRpc = startApi(INVALID_CONFIG_PORT, {
  ANCHOR_REGISTRY_ADDRESS: "0x0000000000000000000000000000000000000001",
  ISSUER_PRIVATE_KEY: TEST_EVM_PRIVATE_KEY,
  RPC_URL: "ftp://127.0.0.1:8545",
});

try {
  await waitForApi(BASE_URL, unconfigured.getStderr);
  await waitForApi(CONFIGURED_BASE_URL, configuredUnreachable.getStderr);
  await waitForApi(INVALID_CONFIG_BASE_URL, invalidRpc.getStderr);

  const healthResponse = await fetch(`${BASE_URL}/api/health`);
  const health = await healthResponse.json();
  assert.equal(health.ok, true);
  assert.equal(health.readiness.blockchainConfigured, false);
  assert.match(health.readiness.diagnostic, /RPC_URL.*ANCHOR_REGISTRY_ADDRESS.*ISSUER_PRIVATE_KEY/);
  assert.equal(health.readiness.rpcStatus, "NOT_CONFIGURED");
  assert.equal(health.readiness.ed25519Signer, true);
  assert.equal(health.readiness.rpcReachable, false);
  assert.equal(health.readiness.registryDeployed, false);
  assert.equal(health.readiness.signerAuthorized, false);
  assert.equal(health.readiness.infrastructureError, "Blockchain infrastructure is not configured");

  const issue = await post(BASE_URL, "/api/issue", {
    batchId: "test-batch",
    credentials: [{ id: "test-credential", issuer: "did:example:test" }],
  });
  assert.equal(issue.response.status, 503);
  assert.equal(issue.data.code, "BLOCKCHAIN_UNAVAILABLE");

  const verify = await post(BASE_URL, "/api/verify", {
    credential: { id: "test-credential", issuer: "did:example:test" },
    proof: [],
    rootAttestation: { merkleRoot: "0".repeat(64) },
    rootSignature: "test-signature",
  });
  assert.equal(verify.response.status, 503);
  assert.equal(verify.data.code, "BLOCKCHAIN_UNAVAILABLE");

  const revoke = await post(BASE_URL, "/api/revoke", {
    credentialHash: "0".repeat(64),
  });
  assert.equal(revoke.response.status, 503);
  assert.equal(revoke.data.code, "BLOCKCHAIN_UNAVAILABLE");

  const configuredHealthResponse = await fetch(`${CONFIGURED_BASE_URL}/api/health`);
  const configuredHealth = await configuredHealthResponse.json();
  assert.equal(configuredHealth.readiness.blockchainConfigured, true);
  assert.equal(configuredHealth.readiness.rpcReachable, false);
  assert.equal(configuredHealth.readiness.registryDeployed, false);
  assert.equal(configuredHealth.readiness.signerAuthorized, false);
  assert.equal(configuredHealth.readiness.rpcStatus, "UNAVAILABLE");

  const invalidHealthResponse = await fetch(`${INVALID_CONFIG_BASE_URL}/api/health`);
  const invalidHealth = await invalidHealthResponse.json();
  assert.equal(invalidHealth.readiness.rpcStatus, "INVALID");
  assert.equal(invalidHealth.readiness.transactionSubmissionStatus, "INVALID");

  console.log("API availability checks passed.");
} finally {
  unconfigured.child.kill("SIGTERM");
  configuredUnreachable.child.kill("SIGTERM");
  invalidRpc.child.kill("SIGTERM");
}
