import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ethers } from "ethers";
import { CONTRACT_NAME, INTERFACE_VERSION, discoverDeployment, registerDeployment, validateDeployment } from "./src/registry/deploymentRegistry.js";

const addressA = "0x00000000000000000000000000000000000000a1";
const addressB = "0x00000000000000000000000000000000000000b2";
const txA = `0x${"a".repeat(64)}`;
const txB = `0x${"b".repeat(64)}`;
const abi = [
  "function admin() view returns (address)",
  "function authorizedIssuers(address) view returns (bool)",
  "function setIssuerAuthorization(address,bool)",
  "function publishRoot(bytes32,string)",
  "function revokeCredential(bytes32)",
  "function isRootAnchored(bytes32) view returns (bool)",
  "function getBatch(bytes32) view returns (address,string,uint64,bool)",
  "function isCredentialRevoked(bytes32) view returns (bool)",
  "event IssuerAuthorized(address,bool)",
  "event RootPublished(bytes32,address,string,uint64)",
  "event CredentialRevoked(bytes32,address,uint64)",
];
const iface = new ethers.Interface(abi);
const runtime = `0x${[...new Set(abi.filter((item) => item.startsWith("function ")).map((item) => iface.getFunction(item.slice(9).split(" ")[0].split("(")[0])?.selector.slice(2).replace(/^0+/, "")))].join("")}`;
const abiCoder = ethers.AbiCoder.defaultAbiCoder();
const temp = await mkdtemp(path.join(os.tmpdir(), "hashcred-deployments-"));
const artifactPath = path.join(temp, "AnchorRegistry.json");
const deploymentDir = path.join(temp, "deployments");
const broadcastDir = path.join(temp, "broadcast");
const paths = { repoRoot: temp, artifactPath, deploymentDir, broadcastDir };
await writeFile(artifactPath, JSON.stringify({ abi, bytecode: "0x00", deployedBytecode: runtime }));

const receipts = new Map([
  [txA, { hash: txA, status: 1, contractAddress: addressA, blockNumber: 5, from: addressB }],
  [txB, { hash: txB, status: 1, contractAddress: addressB, blockNumber: 9, from: addressB }],
]);
const provider = {
  getNetwork: async () => ({ chainId: 31337n, name: "anvil-local" }),
  getCode: async (address) => address.toLowerCase() === addressA.toLowerCase() || address.toLowerCase() === addressB.toLowerCase() ? runtime : "0x",
  getTransactionReceipt: async (hash) => receipts.get(hash) ?? null,
  call: async ({ data }) => {
    const fragment = iface.getFunction(data.slice(0, 10));
    const results = {
      admin: [addressB], authorizedIssuers: [true], isRootAnchored: [false],
      getBatch: [ethers.ZeroAddress, "", 0, false], isCredentialRevoked: [false],
    };
    return iface.encodeFunctionResult(fragment, results[fragment.name]);
  },
};

function deployment(address, hash, blockNumber) {
  return {
    contractName: CONTRACT_NAME, contractAddress: address, chainId: 31337, interfaceVersion: INTERFACE_VERSION,
    deploymentTransactionHash: hash, deploymentBlockNumber: blockNumber, deployerAddress: addressB,
    networkName: "anvil-local", deployedAt: new Date().toISOString(), source: "test", selectionReason: "test candidate",
  };
}

try {
  const goodManifest = deployment(addressA, txA, 5);
  await mkdir(deploymentDir, { recursive: true });
  await writeFile(path.join(deploymentDir, "31337.json"), JSON.stringify(goodManifest));
  const found = await discoverDeployment({ provider, paths, signerAddress: addressB, configuredAddress: undefined });
  assert.equal(found.deployment.contractAddress, addressA);
  assert.equal(found.validation.receipt.status, 1);

  await assert.rejects(() => validateDeployment({ provider, address: "invalid", chainId: 31337, artifactPath }), /Invalid AnchorRegistry contract address/);
  await assert.rejects(() => validateDeployment({ provider: { ...provider, getNetwork: async () => ({ chainId: 5n }) }, address: addressA, chainId: 31337, artifactPath }), /does not match RPC chain ID/);
  await assert.rejects(() => validateDeployment({ provider, address: "0x00000000000000000000000000000000000000c3", chainId: 31337, artifactPath }), /No contract bytecode/);

  receipts.set(txA, { ...receipts.get(txA), status: 0 });
  const failed = await discoverDeployment({ provider, paths, signerAddress: addressB, configuredAddress: undefined });
  assert.equal(failed.deployment, null);
  assert.match(failed.rejectedCandidates[0].reason, /failed/);
  receipts.set(txA, { ...receipts.get(txA), status: 1 });

  await rm(path.join(deploymentDir, "31337.json"));
  const runDir = path.join(broadcastDir, "31337");
  await mkdir(runDir, { recursive: true });
  const run = (address, hash, block) => ({
    chain: 31337,
    transactions: [{ hash, transactionType: "CREATE", contractName: CONTRACT_NAME, contractAddress: address, transaction: { from: addressB } }],
    receipts: [{ transactionHash: hash, status: "0x1", contractAddress: address, blockNumber: `0x${block.toString(16)}`, from: addressB }],
  });
  await writeFile(path.join(runDir, "run-1.json"), JSON.stringify(run(addressA, txA, 5)));
  await writeFile(path.join(runDir, "run-2.json"), JSON.stringify(run(addressB, txB, 9)));
  const latest = await discoverDeployment({ provider, paths, signerAddress: addressB, configuredAddress: undefined });
  assert.equal(latest.deployment.contractAddress, addressB, "choose the highest successful deployment block deterministically");
  assert.equal(latest.deployment.candidateCount, 2);

  receipts.delete(txB);
  const stale = await discoverDeployment({ provider, paths, signerAddress: addressB, configuredAddress: undefined });
  assert.equal(stale.deployment.contractAddress, addressA, "reject a deployment whose receipt disappeared after a chain reset");
  assert.ok(stale.rejectedCandidates.some((candidate) => candidate.address.toLowerCase() === addressB.toLowerCase()));

  const invalidArtifactPath = path.join(temp, "InvalidRegistry.json");
  await writeFile(invalidArtifactPath, JSON.stringify({ abi: abi.slice(0, -1), bytecode: "0x00", deployedBytecode: runtime }));
  await assert.rejects(() => validateDeployment({ provider, address: addressA, chainId: 31337, artifactPath: invalidArtifactPath }), /missing event CredentialRevoked/);

  const validReceipt = receipts.get(txA);
  receipts.set(txA, { ...validReceipt, status: 1 });
  const registration = await registerDeployment({ provider, deployment: deployment(addressA, txA, 5), validation: found.validation, paths, sourceCommit: "test-commit" });
  const saved = JSON.parse(await readFile(registration.manifestPath, "utf8"));
  assert.equal(saved.validation.status, "VALID");
  assert.equal(saved.chainId, 31337);
  assert.equal(saved.sourceCommit, "test-commit");
  assert.ok((await readFile(path.join(deploymentDir, "audit.jsonl"), "utf8")).includes('"action":"register"'));
  console.log("Deployment discovery, chain reset, interface validation, selection, and registration checks passed.");
} finally {
  await rm(temp, { recursive: true, force: true });
}
