import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import express from "express";
import cors from "cors";
import { ethers } from "ethers";
import { canonicalize } from "./crypto/canonicalize.js";
import {
  hashCredential,
  buildMerkleTree,
  generateMerkleProof,
} from "./crypto/merkle.js";
import {
  generateIssuerKeyPair,
  signPayload,
} from "./crypto/signer.js";
import { AnchorStore } from "./registry/anchorStore.js";
import { verifyCredentialOnChain } from "./registry/verifyCredential.js";
import { discoverDeployment, getLatestDeploymentRecord } from "./registry/deploymentRegistry.js";

function loadOptionalEnvFile() {
  let contents;
  try {
    contents = readFileSync(new URL("../../.env", import.meta.url), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadOptionalEnvFile();

const app = express();
app.use(cors());
app.use(express.json());

let store = null;
const defaultIssuerId = "did:example:university-a";
const defaultKeys = generateIssuerKeyPair();
let readiness = { api: "READY", ed25519Signer: "READY", rpcStatus: "NOT_CONFIGURED", chainId: null, registryDiscoveryStatus: "NOT_CONFIGURED", registryValidationStatus: "NOT_CONFIGURED", issuerAuthorizationStatus: "NOT_CONFIGURED", transactionSubmissionStatus: "NOT_CONFIGURED", diagnostic: "RPC_URL is not configured", lastCheckedAt: null, deployment: null, lastDeployment: null };

async function refreshBlockchainInfrastructure() {
  const checkedAt = new Date().toISOString();
  store = null;
  try { readiness.lastDeployment = await getLatestDeploymentRecord(); } catch { readiness.lastDeployment = null; }
  const rpcUrl = process.env.RPC_URL?.trim();
  if (!rpcUrl) {
    readiness = { ...readiness, rpcStatus: "NOT_CONFIGURED", registryDiscoveryStatus: "NOT_CONFIGURED", registryValidationStatus: "NOT_CONFIGURED", issuerAuthorizationStatus: "NOT_CONFIGURED", transactionSubmissionStatus: "NOT_CONFIGURED", diagnostic: "Missing blockchain configuration: RPC_URL, ANCHOR_REGISTRY_ADDRESS or deployment manifest, ISSUER_PRIVATE_KEY", lastCheckedAt: checkedAt, deployment: null };
    return readiness;
  }
  try {
    const parsed = new URL(rpcUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Unsupported URL scheme");
  } catch {
    readiness = { ...readiness, rpcStatus: "INVALID", registryDiscoveryStatus: "NOT_CONFIGURED", registryValidationStatus: "NOT_CONFIGURED", issuerAuthorizationStatus: "NOT_CONFIGURED", transactionSubmissionStatus: "INVALID", diagnostic: "RPC_URL must be a valid HTTP(S) JSON-RPC URL", lastCheckedAt: checkedAt, deployment: null };
    return readiness;
  }
  let provider;
  let network;
  try {
    const request = new ethers.FetchRequest(rpcUrl);
    request.timeout = 2000;
    provider = new ethers.JsonRpcProvider(request);
    network = await provider.getNetwork();
  } catch {
    readiness = { ...readiness, rpcStatus: "UNAVAILABLE", chainId: null, registryDiscoveryStatus: "UNAVAILABLE", registryValidationStatus: "UNAVAILABLE", issuerAuthorizationStatus: "UNAVAILABLE", transactionSubmissionStatus: "UNAVAILABLE", diagnostic: "Configured blockchain RPC could not be reached", lastCheckedAt: checkedAt, deployment: null };
    return readiness;
  }
  try { readiness.lastDeployment = await getLatestDeploymentRecord({ chainId: Number(network.chainId) }) ?? readiness.lastDeployment; } catch { /* Keep the most recent readable deployment record. */ }
  let signer = null;
  let signerAddress = null;
  let keyStatus = process.env.ISSUER_PRIVATE_KEY ? "READY" : "NOT_CONFIGURED";
  if (process.env.ISSUER_PRIVATE_KEY) {
    try { signer = new ethers.Wallet(process.env.ISSUER_PRIVATE_KEY, provider); signerAddress = signer.address; }
    catch { keyStatus = "INVALID"; }
  } else if (process.env.HASHCRED_LOCAL_DEV === "true" && process.env.ISSUER_ADDRESS) {
    try {
      const localHost = ["127.0.0.1", "localhost", "::1"].includes(new URL(rpcUrl).hostname);
      const clientVersion = await provider.send("web3_clientVersion", []);
      if (localHost && String(clientVersion).toLowerCase().includes("anvil") && ethers.isAddress(process.env.ISSUER_ADDRESS)) {
        signer = await provider.getSigner(process.env.ISSUER_ADDRESS);
        signerAddress = await signer.getAddress();
        keyStatus = "READY";
      }
    } catch { keyStatus = "UNAVAILABLE"; }
  }
  let discovery;
  try {
    discovery = await discoverDeployment({ provider, signerAddress, configuredAddress: process.env.ANCHOR_REGISTRY_ADDRESS || undefined, deploymentTxHash: process.env.ANCHOR_REGISTRY_DEPLOYMENT_TX || undefined });
  } catch (error) {
    const invalid = /Invalid|missing|failed|does not match|artifact|bytecode|ABI|interface|is required with an explicit/i.test(error.message);
    readiness = { ...readiness, rpcStatus: "READY", chainId: Number(network.chainId), registryDiscoveryStatus: invalid ? "INVALID" : "UNAVAILABLE", registryValidationStatus: invalid ? "INVALID" : "UNAVAILABLE", issuerAuthorizationStatus: keyStatus, transactionSubmissionStatus: keyStatus, diagnostic: invalid ? error.message : "Registry discovery could not be completed", lastCheckedAt: checkedAt, deployment: null };
    return readiness;
  }
  if (!discovery.deployment) {
    const invalid = discovery.rejectedCandidates.length > 0;
    readiness = { ...readiness, rpcStatus: "READY", chainId: Number(network.chainId), registryDiscoveryStatus: invalid ? "INVALID" : "NOT_CONFIGURED", registryValidationStatus: invalid ? "INVALID" : "NOT_CONFIGURED", issuerAuthorizationStatus: keyStatus, transactionSubmissionStatus: keyStatus, diagnostic: invalid ? discovery.rejectedCandidates.map((candidate) => `${candidate.address}: ${candidate.reason}`).join("; ") : "No valid AnchorRegistry deployment was found for this chain", lastCheckedAt: checkedAt, deployment: null, rejectedCandidates: discovery.rejectedCandidates };
    return readiness;
  }
  const deployment = discovery.deployment;
  try {
    store = new AnchorStore({ rpcUrl, contractAddress: deployment.contractAddress, signerPrivateKey: process.env.ISSUER_PRIVATE_KEY || undefined, signerAddress, provider, signer, contractAbi: discovery.validation.artifact.abi });
    store.registerIssuer(defaultIssuerId, defaultKeys.publicKeyPem);
  } catch {
    readiness = { ...readiness, rpcStatus: "READY", chainId: Number(network.chainId), registryDiscoveryStatus: "READY", registryValidationStatus: "READY", issuerAuthorizationStatus: "INVALID", transactionSubmissionStatus: "INVALID", diagnostic: "Deployment is valid, but the configured transaction signer is invalid", lastCheckedAt: checkedAt, deployment };
    return readiness;
  }
  let authorization = keyStatus;
  if (signer) {
    try { authorization = await store.contract.authorizedIssuers(signerAddress) ? "READY" : "UNAUTHORIZED"; }
    catch { authorization = "UNAVAILABLE"; }
  }
  readiness = {
    api: "READY", ed25519Signer: "READY", rpcStatus: "READY", chainId: Number(network.chainId), networkName: deployment.networkName,
    registryDiscoveryStatus: "READY", registryValidationStatus: "READY", issuerAuthorizationStatus: authorization,
    transactionSubmissionStatus: authorization === "READY" ? "READY" : authorization,
    diagnostic: authorization === "READY" ? "Registry deployment and issuer are validated" : authorization === "UNAUTHORIZED" ? "Registry signer is not authorized" : "Registry is readable, but issuer transaction signing is unavailable",
    lastCheckedAt: checkedAt, deployment: { ...deployment, validationStatus: "READY", bytecodeValidated: true }, rejectedCandidates: discovery.rejectedCandidates,
  };
  return readiness;
}

async function checkBlockchainReadiness() {
  try { return await refreshBlockchainInfrastructure(); }
  catch {
    readiness = { ...readiness, rpcStatus: "UNAVAILABLE", transactionSubmissionStatus: "UNAVAILABLE", diagnostic: "Blockchain readiness could not be refreshed", lastCheckedAt: new Date().toISOString() };
    return readiness;
  }
}

function logBlockchainReadiness(current) {
  console.log("Blockchain infrastructure:");
  console.log(`  RPC: ${current.rpcStatus}${current.chainId ? ` (chain ${current.chainId})` : ""}`);
  console.log(`  Registry discovery: ${current.registryDiscoveryStatus}`);
  console.log(`  Registry validation: ${current.registryValidationStatus}`);
  console.log(`  Issuer authorization: ${current.issuerAuthorizationStatus}`);
  console.log(`  Transaction submission: ${current.transactionSubmissionStatus}`);
  if (current.diagnostic) console.log(`  Diagnostic: ${current.diagnostic}`);
}

function apiError(res, error) {
  const message = error?.message || "Blockchain operation failed";
  if (/not authorized|NotAuthorizedIssuer/i.test(message)) {
    return res.status(403).json({ error: "Configured EVM signer is not an authorized registry issuer", code: "ISSUER_UNAUTHORIZED" });
  }
  if (/Missing blockchain configuration|RPC_URL|ANCHOR_REGISTRY_ADDRESS|ISSUER_PRIVATE_KEY/i.test(message)) {
    return res.status(503).json({ error: message, code: "BLOCKCHAIN_UNAVAILABLE" });
  }
  if (/ECONNREFUSED|fetch failed|network|timeout|SERVER_ERROR|missing revert data/i.test(message)) {
    return res.status(503).json({ error: "Blockchain RPC is unavailable", code: "BLOCKCHAIN_UNAVAILABLE" });
  }
  if (/Anchor transaction was not successful|Revocation transaction was not successful/i.test(message)) {
    return res.status(502).json({ error: "Blockchain transaction was not confirmed successfully", code: "TRANSACTION_FAILED" });
  }
  return res.status(500).json({ error: "Blockchain operation failed", code: "BLOCKCHAIN_OPERATION_FAILED" });
}

function blockchainWriteUnavailable(res) {
  if (readiness.issuerAuthorizationStatus === "UNAUTHORIZED") {
    return res.status(403).json({ error: "Configured transaction signer is not authorized by AnchorRegistry", code: "ISSUER_UNAUTHORIZED" });
  }
  return res.status(503).json({ error: readiness.diagnostic || "Blockchain transaction submission is not ready", code: "BLOCKCHAIN_UNAVAILABLE" });
}

function healthPayload(current) {
  return {
    ok: true,
    defaultIssuerId,
    signerAddress: store?.signerAddress ?? null,
    contractAddress: store?.contract.target ?? null,
    readiness: {
      authentication: "not_configured",
      ...current,
      blockchainConfigured: Boolean(process.env.RPC_URL && (process.env.ANCHOR_REGISTRY_ADDRESS || current.deployment)),
      configurationError: current.rpcStatus === "NOT_CONFIGURED" ? "Blockchain infrastructure is not configured" : null,
      infrastructureError: current.rpcStatus === "NOT_CONFIGURED" ? "Blockchain infrastructure is not configured" : current.rpcStatus === "UNAVAILABLE" || current.registryValidationStatus === "UNAVAILABLE" ? current.diagnostic : null,
      ed25519Signer: Boolean(defaultKeys.privateKeyPem && defaultKeys.publicKeyPem),
      rpcReachable: current.rpcStatus === "READY",
      registryDeployed: current.registryValidationStatus === "READY",
      contractBytecodeStatus: current.registryValidationStatus,
      contractInterfaceStatus: current.registryValidationStatus,
      signerAuthorized: current.issuerAuthorizationStatus === "READY",
      transactionSubmissionReadiness: current.transactionSubmissionStatus,
    },
  };
}

app.get("/api/health", async (_req, res) => res.json(healthPayload(await checkBlockchainReadiness())));

app.post("/api/infrastructure/refresh", async (_req, res) => {
  const current = await checkBlockchainReadiness();
  return res.json(healthPayload(current));
});

app.post("/api/issue", async (req, res) => {
  try {
    const { issuerId = defaultIssuerId, batchId, credentials } = req.body ?? {};

    if (!Array.isArray(credentials) || credentials.length === 0) {
      return res.status(400).json({ error: "credentials must be a non-empty array" });
    }

    if (!store || readiness.transactionSubmissionStatus !== "READY") {
      return blockchainWriteUnavailable(res);
    }

    let issuerPublicKey = store.getIssuerPublicKey(issuerId);
    let issuerPrivateKey = null;

    if (issuerId === defaultIssuerId) {
      issuerPrivateKey = defaultKeys.privateKeyPem;
    } else {
      const generated = generateIssuerKeyPair();
      issuerPublicKey = generated.publicKeyPem;
      issuerPrivateKey = generated.privateKeyPem;
      store.registerIssuer(issuerId, issuerPublicKey);
    }

    if (!store.signer) return res.status(503).json({ error: "ISSUER_PRIVATE_KEY is required for transaction submission", code: "BLOCKCHAIN_UNAVAILABLE" });

    const leafHashes = credentials.map(hashCredential);
    const tree = buildMerkleTree(leafHashes);
    const resolvedBatchId = batchId ?? `batch-${crypto.randomUUID().slice(0, 8)}`;
    const issuedAt = new Date().toISOString();

    const rootAttestation = {
      batchId: resolvedBatchId,
      issuer: issuerId,
      evmIssuer: store.signerAddress,
      merkleRoot: tree.root,
      issuedAt,
    };

    const rootSignature = signPayload(canonicalize(rootAttestation), issuerPrivateKey);

    const txHash = await store.publishBatch({
      batchId: resolvedBatchId,
      issuerId,
      rootAttestation,
      rootSignature,
      issuedAt,
    });

    const issuedBundles = credentials.map((credential, index) => {
      const proofBundle = generateMerkleProof(tree, index);
      return {
        credential,
        credentialHash: leafHashes[index],
        merkleProof: proofBundle.proof,
        leafIndex: proofBundle.leafIndex,
        rootAttestation,
        rootSignature,
        issuerPublicKey,
        anchoring: store.lastTransaction,
      };
    });

    return res.status(201).json({
      batchId: resolvedBatchId,
      merkleRoot: tree.root,
      txHash,
      transaction: store.lastTransaction,
      rootAttestation,
      rootSignature,
      issuerPublicKey,
      bundles: issuedBundles,
    });
  } catch (err) {
    return apiError(res, err);
  }
});

app.post("/api/revoke", async (req, res) => {
  try {
    const { credentialHash, credential } = req.body ?? {};
    const targetHash = credentialHash ?? (credential ? hashCredential(credential) : null);

    if (!targetHash) {
      return res.status(400).json({ error: "Provide credentialHash or credential" });
    }

    if (!store || readiness.transactionSubmissionStatus !== "READY") {
      return blockchainWriteUnavailable(res);
    }

    const txHash = await store.revokeCredential(targetHash);
    return res.json({ revoked: true, credentialHash: targetHash, txHash, transaction: store.lastTransaction });
  } catch (err) {
    return apiError(res, err);
  }
});

app.post("/api/verify", async (req, res) => {
  try {
    const { credential, proof, rootAttestation, rootSignature, issuerPublicKey } = req.body ?? {};

    if (!credential || !Array.isArray(proof) || !rootAttestation || !rootSignature) {
      return res.status(400).json({
        error: "Request requires credential, proof, rootAttestation, and rootSignature",
      });
    }

    if (!store) {
      return res.status(503).json({
        error: "Blockchain infrastructure is not configured",
        code: "BLOCKCHAIN_UNAVAILABLE",
      });
    }

    const verificationKey = store.getIssuerPublicKey(rootAttestation.issuer) ?? issuerPublicKey;
    return res.json(await verifyCredentialOnChain({ credential, proof, rootAttestation, rootSignature, issuerPublicKey: verificationKey, store }));
  } catch (err) {
    return apiError(res, err);
  }
});

const PORT = process.env.PORT ?? 4000;
const server = app.listen(PORT, () => {
  console.log(`Credential verification API running on http://localhost:${PORT}`);
  void checkBlockchainReadiness().then(logBlockchainReadiness);
});
const shutdown = () => server.close(() => process.exit(0));
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
