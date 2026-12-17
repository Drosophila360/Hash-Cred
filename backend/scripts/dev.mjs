import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverDeployment, getDeploymentPaths, registerDeployment } from "../src/registry/deploymentRegistry.js";
import { JsonRpcProvider } from "ethers";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const chainDir = path.join(repoRoot, "chain");
const rpcUrl = process.env.HASHCRED_LOCAL_RPC_URL || "http://127.0.0.1:8545";
const chainId = Number(process.env.HASHCRED_LOCAL_CHAIN_ID || 31337);
const localIssuerAddress = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const localAddress = new URL(rpcUrl);
if (!["127.0.0.1", "localhost", "::1"].includes(localAddress.hostname)) throw new Error("The dev orchestrator only starts or deploys to a loopback RPC URL");
if (process.env.HASHCRED_AUTO_DEPLOY_LOCAL !== "true") throw new Error("Local auto-deployment is disabled. Run make dev or set HASHCRED_AUTO_DEPLOY_LOCAL=true explicitly.");

const children = new Set();
let anvilProcess = null;
let shuttingDown = false;

function spawnLogged(command, args, options = {}) {
  const child = spawn(command, args, { stdio: "inherit", ...options });
  child.once("error", (error) => console.error(`Could not start ${command}: ${error.message}`));
  children.add(child);
  child.once("exit", () => children.delete(child));
  return child;
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", ...options });
    children.add(child);
    child.once("error", reject);
    child.once("exit", (code) => {
      children.delete(child);
      code === 0 ? resolve() : reject(new Error(`${command} exited with status ${code}`));
    });
  });
}

async function rpc(method, params = []) {
  const response = await fetch(rpcUrl, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(1500),
  });
  const body = await response.json();
  if (body.error) throw new Error(body.error.message || `${method} failed`);
  return body.result;
}

async function waitForRpc(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { return await rpc("eth_chainId"); } catch { await delay(250); }
  }
  throw new Error(`Anvil RPC did not become ready at ${rpcUrl}`);
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return response;
    } catch { /* Keep polling until the process is ready. */ }
    await delay(250);
  }
  throw new Error(`Service did not become ready at ${url}`);
}

async function ensureAnvil() {
  let rpcChainId;
  try { rpcChainId = Number(BigInt(await rpc("eth_chainId"))); }
  catch {
    const check = spawnSync("anvil", ["--version"], { stdio: "ignore" });
    if (check.error || check.status !== 0) throw new Error("Anvil is not installed or could not be started");
    console.log(`Starting Anvil on ${rpcUrl} (chain ${chainId})`);
    anvilProcess = spawnLogged("anvil", ["--quiet", "--host", localAddress.hostname, "--port", String(localAddress.port || 8545), "--chain-id", String(chainId)]);
    const actualChain = Number(BigInt(await waitForRpc()));
    if (actualChain !== chainId) throw new Error(`Started Anvil with chain ID ${actualChain}, expected ${chainId}`);
    return;
  }
  if (rpcChainId !== chainId) throw new Error(`Loopback RPC is running with chain ID ${rpcChainId}; expected ${chainId}`);
  const clientVersion = await rpc("web3_clientVersion");
  if (!String(clientVersion).toLowerCase().includes("anvil")) throw new Error("A loopback RPC is active but is not Anvil; refusing to deploy automatically");
  console.log(`Using existing Anvil at ${rpcUrl} (chain ${rpcChainId})`);
}

async function selectOrDeployRegistry() {
  const forgeCheck = spawnSync("forge", ["--version"], { stdio: "ignore" });
  if (forgeCheck.error || forgeCheck.status !== 0) throw new Error("Foundry Forge is not installed or could not be started");
  console.log("Compiling AnchorRegistry with Foundry");
  await run("forge", ["build"], { cwd: chainDir });
  const provider = new JsonRpcProvider(rpcUrl);
  let selection = await discoverDeployment({ provider, signerAddress: localIssuerAddress, configuredAddress: null });
  let deployedNow = false;
  if (!selection.deployment) {
    if (chainId !== Number(process.env.HASHCRED_LOCAL_CHAIN_ID || 31337)) throw new Error("Automatic deployment is restricted to the configured local development chain");
    console.log("No valid AnchorRegistry deployment found; deploying the existing Foundry script to local Anvil");
    await run("forge", [
      "script", "script/DeployAnchorRegistry.s.sol:DeployAnchorRegistry",
      "--rpc-url", rpcUrl, "--unlocked", "--sender", localIssuerAddress, "--broadcast", "-q",
    ], { cwd: chainDir });
    deployedNow = true;
    selection = await discoverDeployment({ provider, signerAddress: localIssuerAddress, configuredAddress: null });
  } else {
    console.log(`Reusing AnchorRegistry ${selection.deployment.contractAddress}: ${selection.deployment.selectionReason}`);
  }
  if (!selection.deployment || !selection.validation) throw new Error(`No successful, compatible AnchorRegistry deployment could be validated${selection.rejectedCandidates.length ? `: ${selection.rejectedCandidates.map((candidate) => `${candidate.address}: ${candidate.reason}`).join("; ")}` : " (no matching broadcast record found)"}`);
  if (deployedNow || selection.deployment.source !== "deployment manifest" || selection.deployment.networkName === "unknown") {
    const paths = getDeploymentPaths();
    const registered = await registerDeployment({ provider, deployment: selection.deployment, validation: selection.validation, paths, sourceCommit: process.env.GITHUB_SHA || "local-worktree" });
    console.log(`Registered validated deployment manifest: ${path.relative(repoRoot, registered.manifestPath)}`);
  }
  return selection.deployment;
}

async function ensureBackend() {
  const healthUrl = "http://127.0.0.1:4000/api/health";
  let healthResponse;
  try {
    healthResponse = await fetch(healthUrl, { signal: AbortSignal.timeout(1000) });
    console.log("Reusing existing backend on port 4000");
  } catch {
    const child = spawnLogged("npm", ["run", "dev", "--prefix", "backend"], {
      cwd: repoRoot,
      env: { ...process.env, PORT: "4000", RPC_URL: rpcUrl, ANCHOR_REGISTRY_ADDRESS: "", ANCHOR_REGISTRY_DEPLOYMENT_TX: "", ISSUER_PRIVATE_KEY: "", ISSUER_ADDRESS: localIssuerAddress, HASHCRED_LOCAL_DEV: "true" },
    });
    child.once("exit", (code) => { if (!shuttingDown && code !== 0) console.error(`Backend exited with status ${code}`); });
    healthResponse = await waitForHttp(healthUrl);
  }
  if (!healthResponse.ok) throw new Error("An existing service is using port 4000 but is not a healthy HashCred backend");
  const refreshed = await fetch("http://127.0.0.1:4000/api/infrastructure/refresh", { method: "POST" });
  if (!refreshed.ok) throw new Error("Backend could not refresh blockchain discovery");
  const body = await refreshed.json();
  const state = body.readiness;
  if (Number(state.chainId) !== chainId || state.registryValidationStatus !== "READY" || state.issuerAuthorizationStatus !== "READY") {
    throw new Error(`Backend readiness failed: RPC=${state.rpcStatus}, chain=${state.chainId}, registry=${state.registryValidationStatus}, issuer=${state.issuerAuthorizationStatus}`);
  }
  console.log(`Backend ready: ${state.networkName} chain ${state.chainId}, registry ${body.contractAddress}`);
}

async function ensureFrontend() {
  const url = "http://127.0.0.1:5173";
  let existing = null;
  try {
    existing = await fetch(url, { signal: AbortSignal.timeout(1000) });
  } catch { /* Start the local Vite server below. */ }
  if (existing) {
    const page = existing.ok ? await existing.text() : "";
    if (!existing.ok || !page.includes("@vite/client")) throw new Error("Port 5173 is occupied by a service that is not the HashCred Vite frontend");
    console.log(`Reusing existing frontend at ${url}`);
    return;
  }
  spawnLogged("npm", ["run", "dev", "--prefix", "frontend", "--", "--host", "127.0.0.1", "--port", "5173", "--strictPort"], { cwd: repoRoot });
  await waitForHttp(url);
  console.log(`Frontend ready at ${url}`);
}

const infrastructureOnly = process.argv.includes("--infra-only");

async function shutdown(signal = "shutdown") {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Stopping HashCred development services (${signal})`);
  for (const child of [...children]) child.kill("SIGTERM");
  await Promise.race([Promise.all([...children].map((child) => new Promise((resolve) => child.once("exit", resolve)))), delay(5000)]);
  if (anvilProcess && !anvilProcess.killed) anvilProcess.kill("SIGTERM");
  process.exit(process.exitCode || 0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  const npmCheck = spawnSync("npm", ["--version"], { stdio: "ignore" });
  if (npmCheck.error || npmCheck.status !== 0) throw new Error("npm is not installed or could not be started");
  await ensureAnvil();
  const deployment = await selectOrDeployRegistry();
  if (infrastructureOnly) {
    console.log(`Local infrastructure is ready: ${deployment.contractAddress} on chain ${deployment.chainId}. This command keeps a newly started Anvil process alive.`);
  } else {
  await ensureBackend();
  await ensureFrontend();
  console.log("HashCred local stack is ready. Press Ctrl+C to stop services started by this command.");
  }
} catch (error) {
  console.error(`Dev orchestration failed: ${error.message}`);
  process.exitCode = 1;
  await shutdown("startup failure");
}
