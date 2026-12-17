import { createHash } from "node:crypto";
import { readFile, readdir, mkdir, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { ethers } from "ethers";

export const CONTRACT_NAME = "AnchorRegistry";
export const INTERFACE_VERSION = "hashcred-anchor-registry-v1";
const REQUIRED_FUNCTIONS = [
  "admin()", "authorizedIssuers(address)", "setIssuerAuthorization(address,bool)",
  "publishRoot(bytes32,string)", "revokeCredential(bytes32)", "isRootAnchored(bytes32)",
  "getBatch(bytes32)", "isCredentialRevoked(bytes32)",
];
const REQUIRED_EVENTS = ["IssuerAuthorized(address,bool)", "RootPublished(bytes32,address,string,uint64)", "CredentialRevoked(bytes32,address,uint64)"];

const defaultPaths = () => {
  const repoRoot = path.resolve(import.meta.dirname, "../../..");
  return {
    repoRoot,
    artifactPath: path.join(repoRoot, "chain/out/AnchorRegistry.sol/AnchorRegistry.json"),
    deploymentDir: path.join(repoRoot, "chain/deployments"),
    broadcastDir: path.join(repoRoot, "chain/broadcast/DeployAnchorRegistry.s.sol"),
  };
};

export async function readRegistryArtifact(artifactPath = defaultPaths().artifactPath) {
  const raw = await readFile(artifactPath, "utf8");
  const artifact = JSON.parse(raw);
  if (!Array.isArray(artifact.abi) || !artifact.bytecode || !artifact.deployedBytecode) throw new Error("Foundry AnchorRegistry artifact is incomplete");
  return { artifact, artifactPath, artifactHash: createHash("sha256").update(raw).digest("hex") };
}

export async function validateDeployment({ provider, address, chainId, manifest = null, signerAddress = null, artifactPath }) {
  if (!ethers.isAddress(address) || address === ethers.ZeroAddress) throw new Error("Invalid AnchorRegistry contract address");
  const network = await provider.getNetwork();
  const actualChainId = Number(network.chainId);
  if (actualChainId !== Number(chainId)) throw new Error(`Deployment chain ID ${chainId} does not match RPC chain ID ${actualChainId}`);
  const { artifact, artifactHash } = await readRegistryArtifact(artifactPath);
  const interfaceAbi = new ethers.Interface(artifact.abi);
  const signatures = new Set(interfaceAbi.fragments.filter((fragment) => fragment.type === "function").map((fragment) => fragment.format("sighash")));
  for (const signature of REQUIRED_FUNCTIONS) if (!signatures.has(signature)) throw new Error(`Artifact ABI is missing ${signature}`);
  const eventSignatures = new Set(interfaceAbi.fragments.filter((fragment) => fragment.type === "event").map((fragment) => fragment.format("sighash")));
  for (const signature of REQUIRED_EVENTS) if (!eventSignatures.has(signature)) throw new Error(`Artifact ABI is missing event ${signature}`);
  const bytecode = await provider.getCode(address);
  if (!bytecode || bytecode === "0x") throw new Error("No contract bytecode at discovered address");
  for (const signature of REQUIRED_FUNCTIONS) {
    const selector = interfaceAbi.getFunction(signature).selector.slice(2).toLowerCase().replace(/^0+/, "");
    if (!bytecode.toLowerCase().includes(selector)) throw new Error(`Deployed bytecode is missing ${signature}`);
  }
  const contract = new ethers.Contract(address, artifact.abi, provider);
  await contract.admin();
  await contract.authorizedIssuers(signerAddress ?? ethers.ZeroAddress);
  await contract.isRootAnchored(ethers.ZeroHash);
  await contract.getBatch(ethers.ZeroHash);
  await contract.isCredentialRevoked(ethers.ZeroHash);
  let receipt = null;
  if (manifest?.deploymentTransactionHash) {
    receipt = await provider.getTransactionReceipt(manifest.deploymentTransactionHash);
    if (!receipt || Number(receipt.status) !== 1) throw new Error("Deployment transaction is unavailable or failed on the active chain");
    if (receipt.contractAddress?.toLowerCase() !== address.toLowerCase()) throw new Error("Deployment receipt address does not match the manifest");
    if (manifest.deploymentBlockNumber != null && Number(receipt.blockNumber) !== Number(manifest.deploymentBlockNumber)) throw new Error("Deployment block does not match the manifest");
    if (manifest.deployerAddress && receipt.from.toLowerCase() !== manifest.deployerAddress.toLowerCase()) throw new Error("Deployment receipt deployer does not match the manifest");
  }
  return { artifact, artifactHash, bytecode, receipt, chainId: actualChainId };
}

async function manifestCandidates({ provider, chainId, paths, signerAddress }) {
  const candidates = [];
  const rejected = [];
  const manifestPath = path.join(paths.deploymentDir, `${chainId}.json`);
  try {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (Number(manifest.chainId) === Number(chainId) && manifest.contractName === CONTRACT_NAME && manifest.interfaceVersion === INTERFACE_VERSION) {
      candidates.push({ address: manifest.contractAddress, manifest, source: "deployment manifest", path: manifestPath, order: Number(manifest.deploymentBlockNumber ?? 0) });
    }
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  let networks = [];
  try { networks = await readdir(paths.broadcastDir, { withFileTypes: true }); } catch (error) { if (error.code !== "ENOENT") throw error; }
  for (const entry of networks.filter((item) => item.isDirectory() && Number(item.name) === Number(chainId))) {
    const networkDir = path.join(paths.broadcastDir, entry.name);
    const files = (await readdir(networkDir)).filter((name) => /^run-(?:latest|\d+)\.json$/.test(name)).sort();
    for (const file of files) {
      let run;
      try { run = JSON.parse(await readFile(path.join(networkDir, file), "utf8")); } catch { continue; }
      if (Number(run.chain) !== Number(chainId)) continue;
      const transactions = run.transactions ?? [];
      const receipts = run.receipts ?? [];
      for (const tx of transactions) {
        if (tx.contractName !== CONTRACT_NAME || !tx.contractAddress || !/^CREATE/i.test(tx.transactionType ?? "")) continue;
        const receipt = receipts.find((item) => item.transactionHash?.toLowerCase() === tx.hash?.toLowerCase());
        if (!receipt) {
          rejected.push({ address: tx.contractAddress, source: `Foundry broadcast ${file}`, reason: "Deployment receipt is missing from the broadcast record" });
          continue;
        }
        if (Number(receipt.status) !== 1) {
          rejected.push({ address: tx.contractAddress, source: `Foundry broadcast ${file}`, reason: "Deployment transaction failed" });
          continue;
        }
        if (receipt.contractAddress?.toLowerCase() !== tx.contractAddress.toLowerCase()) {
          rejected.push({ address: tx.contractAddress, source: `Foundry broadcast ${file}`, reason: "Deployment receipt address does not match the broadcast record" });
          continue;
        }
        candidates.push({
          address: tx.contractAddress,
          source: `Foundry broadcast ${file}`,
          path: path.join(networkDir, file),
          order: Number(receipt.blockNumber ?? 0),
          manifest: {
            contractName: CONTRACT_NAME,
            contractAddress: tx.contractAddress,
            chainId: Number(chainId),
            deploymentTransactionHash: tx.hash,
            deploymentBlockNumber: Number(receipt.blockNumber),
            deployerAddress: tx.from,
          },
        });
      }
    }
  }
  const seen = new Set();
  const unique = candidates.filter((candidate) => {
    const key = `${candidate.address.toLowerCase()}:${candidate.manifest.deploymentTransactionHash ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  unique.sort((a, b) => b.order - a.order || a.address.toLowerCase().localeCompare(b.address.toLowerCase()));
  const validated = [];
  for (const candidate of unique) {
    try {
      const validation = await validateDeployment({ provider, address: candidate.address, chainId, manifest: candidate.manifest, signerAddress, artifactPath: paths.artifactPath });
      validated.push({ ...candidate, validation });
    } catch (error) {
      rejected.push({ address: candidate.address, source: candidate.source, reason: error.message });
    }
  }
  return { validated, rejected };
}

export async function discoverDeployment({ provider, signerAddress = null, paths = defaultPaths(), configuredAddress = process.env.ANCHOR_REGISTRY_ADDRESS, deploymentTxHash = process.env.ANCHOR_REGISTRY_DEPLOYMENT_TX } = {}) {
  const network = await provider.getNetwork();
  const chainId = Number(network.chainId);
  if (configuredAddress) {
    if (!deploymentTxHash) throw new Error("ANCHOR_REGISTRY_DEPLOYMENT_TX is required with an explicit address; use a deployment manifest for discovery");
    const receipt = await provider.getTransactionReceipt(deploymentTxHash);
    if (!receipt || Number(receipt.status) !== 1 || receipt.contractAddress?.toLowerCase() !== configuredAddress.toLowerCase()) throw new Error("Explicit registry address does not match a successful deployment transaction on the active chain");
    const manifest = { contractName: CONTRACT_NAME, contractAddress: configuredAddress, chainId, interfaceVersion: INTERFACE_VERSION, deploymentTransactionHash: deploymentTxHash, deploymentBlockNumber: Number(receipt.blockNumber), deployerAddress: receipt.from };
    const validation = await validateDeployment({ provider, address: configuredAddress, chainId, manifest, signerAddress, artifactPath: paths.artifactPath });
    return { deployment: { ...manifest, networkName: network.name, source: "explicit operator configuration", selectionReason: "operator address and successful receipt validated" }, validation, rejectedCandidates: [] };
  }
  const { validated, rejected } = await manifestCandidates({ provider, chainId, paths, signerAddress });
  if (!validated.length) {
    return { deployment: null, validation: null, rejectedCandidates: rejected, chainId, networkName: network.name };
  }
  const selected = validated[0];
  const manifest = selected.manifest;
  return {
    deployment: {
      ...manifest,
      contractName: CONTRACT_NAME,
      contractAddress: selected.address,
      chainId,
      networkName: manifest.networkName ?? network.name,
      source: selected.source,
      selectionReason: validated.length > 1 ? `highest successful deployment block among ${validated.length} validated candidates (contract address breaks block ties)` : `only validated deployment candidate from ${selected.source}`,
      candidateCount: validated.length,
      deploymentManifestPath: path.relative(paths.repoRoot, selected.path),
    },
    validation: selected.validation,
    rejectedCandidates: rejected,
  };
}

export async function registerDeployment({ provider, deployment, validation, paths = defaultPaths(), sourceCommit = "unknown" }) {
  const chainId = Number(deployment.chainId);
  const artifactPath = paths.artifactPath;
  const manifest = {
    schemaVersion: 1,
    contractName: CONTRACT_NAME,
    contractVersion: "1.0.0",
    contractAddress: deployment.contractAddress,
    chainId,
    networkName: !deployment.networkName || deployment.networkName === "unknown" ? (chainId === 31337 ? "anvil-local" : `chain-${chainId}`) : deployment.networkName,
    deploymentTransactionHash: deployment.deploymentTransactionHash ?? validation.receipt?.hash ?? null,
    deploymentBlockNumber: deployment.deploymentBlockNumber ?? validation.receipt?.blockNumber ?? null,
    deployerAddress: deployment.deployerAddress ?? validation.receipt?.from ?? null,
    artifactReference: path.relative(paths.repoRoot, artifactPath),
    artifactSha256: validation.artifactHash,
    interfaceVersion: INTERFACE_VERSION,
    deployedAt: deployment.deployedAt ?? new Date().toISOString(),
    sourceCommit,
    buildIdentifier: validation.artifactHash.slice(0, 16),
    validation: { status: "VALID", checkedAt: new Date().toISOString(), chainId, bytecodePresent: true, interfaceVersion: INTERFACE_VERSION },
    selection: { source: deployment.source ?? "deployment orchestration", reason: deployment.selectionReason ?? "validated deployment" },
  };
  if (!manifest.deploymentTransactionHash) throw new Error("Cannot register a deployment without a successful on-chain transaction receipt");
  const receipt = await provider.getTransactionReceipt(manifest.deploymentTransactionHash);
  if (!receipt || Number(receipt.status) !== 1 || receipt.contractAddress?.toLowerCase() !== manifest.contractAddress.toLowerCase()) throw new Error("Cannot register a deployment without a successful on-chain transaction receipt");
  const deploymentBlock = provider.getBlock ? await provider.getBlock(receipt.blockNumber) : null;
  if (deploymentBlock?.timestamp) manifest.deployedAt = new Date(Number(deploymentBlock.timestamp) * 1000).toISOString();
  await mkdir(paths.deploymentDir, { recursive: true });
  const manifestPath = path.join(paths.deploymentDir, `${chainId}.json`);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await appendFile(path.join(paths.deploymentDir, "audit.jsonl"), `${JSON.stringify({ action: "register", timestamp: new Date().toISOString(), chainId, address: manifest.contractAddress, txHash: manifest.deploymentTransactionHash, validationStatus: "VALID", source: manifest.selection.source })}\n`, { mode: 0o600 });
  return { manifest, manifestPath };
}

export function getDeploymentPaths() { return defaultPaths(); }

export async function getLatestDeploymentRecord({ paths = defaultPaths(), chainId = null } = {}) {
  let files;
  try { files = await readdir(paths.deploymentDir); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const records = [];
  for (const file of files.filter((name) => /^\d+\.json$/.test(name))) {
    try {
      const record = JSON.parse(await readFile(path.join(paths.deploymentDir, file), "utf8"));
      if (record.contractName === CONTRACT_NAME && (chainId == null || Number(record.chainId) === Number(chainId))) records.push(record);
    } catch { /* Ignore malformed manifests; discovery reports them separately. */ }
  }
  records.sort((a, b) => Date.parse(b.deployedAt || 0) - Date.parse(a.deployedAt || 0) || Number(b.chainId) - Number(a.chainId));
  return records[0] ?? null;
}
